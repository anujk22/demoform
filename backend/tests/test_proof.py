from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from app.config import Settings
from app.errors import ValidationError
from app.models import AssetCost, AssetStatus, AssetVersion, ProvenanceRef
from app.pipelines import GeneratedAsset
from app.proof import _require_live_configuration, verify_phase0_proof
from app.storage import LocalObjectStore


class ProofObjectStore(LocalObjectStore):
    def presign_get(self, key: str, expires_in: int = 86400) -> str:
        assert self.head(key) is not None
        assert expires_in == 900
        return f"https://b2.example.test/{key}?X-Amz-Signature=test"


def _generated_proof(storage: LocalObjectStore, *, fixture: bool = False) -> GeneratedAsset:
    project_id = "A" * 22
    scene_id = "s" + "B" * 21
    audio = b"ID3-real-elevenlabs-audio"
    audio_sha256 = hashlib.sha256(audio).hexdigest()
    audio_key = f"projects/{project_id}/scenes/{scene_id}/audio/v1-proof.mp3"
    storage.put_bytes(audio_key, audio, content_type="audio/mpeg", immutable=True)
    provider = "demoform-development-fixture" if fixture else "elevenlabs-tts"
    canonical_hash = "c" * 64
    manifest = {
        "schema_version": "1.5",
        "run": {
            "run_id": "run-real-elevenlabs",
            "project_id": project_id,
            "name": "demoform-audio",
            "status": "completed",
            "steps": [
                {
                    "step_id": "step-real-elevenlabs",
                    "provider": provider,
                    "model": "eleven_multilingual_v2",
                    "modality": "audio",
                    "status": "succeeded",
                    "retries": 0,
                    "assets": [
                        {
                            "sha256": audio_sha256,
                            "metadata": {"development_fixture": fixture},
                        }
                    ],
                    "metadata": {"scene_id": scene_id},
                }
            ],
        },
        "canonical_hash": canonical_hash,
    }
    provenance = json.dumps(manifest, sort_keys=True).encode()
    provenance_key = f"projects/{project_id}/provenance/run-real-elevenlabs.json"
    storage.put_bytes(
        provenance_key,
        provenance,
        content_type="application/json",
        immutable=True,
        retention_days=30,
    )
    return GeneratedAsset(
        versions=(
            AssetVersion(
                v=1,
                b2_key=audio_key,
                content_sha256=audio_sha256,
                provenance=ProvenanceRef(
                    manifest_b2_key=provenance_key,
                    manifest_sha256=hashlib.sha256(provenance).hexdigest(),
                    canonical_hash=canonical_hash,
                    pipeline_run_id="run-real-elevenlabs",
                    step_id="step-real-elevenlabs",
                ),
                provider="elevenlabs",
                model="eleven_multilingual_v2",
                status=AssetStatus.ACCEPTED,
                voice="narrator_a",
                cost=AssetCost(amount_usd=0, source="free_quota"),
            ),
        ),
        attempt_id="attempt-real-elevenlabs",
        cached_reuse=False,
    )


def test_live_configuration_rejects_fixture_and_local_paths(tmp_path: Path) -> None:
    base = {
        "_env_file": None,
        "app_env": "production",
        "demo_mode": False,
        "use_local_storage": False,
        "sqlite_path": tmp_path / "jobs.db",
        "b2_bucket": "real-bucket",
        "b2_key_id": "real-key-id",
        "b2_app_key": "real-app-key",
        "elevenlabs_api_key": "real-elevenlabs-key",
        "elevenlabs_voice_narrator_a": "real-voice-id",
    }
    _require_live_configuration(Settings(**base))

    for override in (
        {"app_env": "development"},
        {"demo_mode": True},
        {"use_local_storage": True},
    ):
        with pytest.raises(ValidationError):
            _require_live_configuration(Settings(**(base | override)))


def test_proof_verifies_b2_and_presigned_readback_integrity(tmp_path: Path) -> None:
    storage = ProofObjectStore(tmp_path / "objects")
    generated = _generated_proof(storage)

    audio, _ = storage.get_bytes(generated.version.b2_key)
    report = verify_phase0_proof(
        storage,
        generated,
        elevenlabs_characters_before=10_000,
        elevenlabs_characters_after=9_930,
        retention_days=30,
        playback_bytes=audio,
    )

    assert report.provider == "elevenlabs"
    assert report.native_provider == "elevenlabs-tts"
    assert report.pipeline_run_id == "run-real-elevenlabs"
    assert report.audio_sha256 == report.playback_sha256
    assert report.retention_verified
    assert report.retention_mode == "GOVERNANCE"
    assert report.elevenlabs_characters_used == 70
    assert report.playback_url_status == "verified_without_printing_bearer_url"


def test_proof_rejects_fixture_provenance(tmp_path: Path) -> None:
    storage = ProofObjectStore(tmp_path / "objects")
    generated = _generated_proof(storage, fixture=True)
    audio, _ = storage.get_bytes(generated.version.b2_key)

    with pytest.raises(ValidationError, match="fixture"):
        verify_phase0_proof(
            storage,
            generated,
            elevenlabs_characters_before=10_000,
            elevenlabs_characters_after=9_930,
            retention_days=30,
            playback_bytes=audio,
        )


def test_proof_rejects_cached_reuse(tmp_path: Path) -> None:
    storage = ProofObjectStore(tmp_path / "objects")
    generated = _generated_proof(storage)
    cached = GeneratedAsset(generated.versions, generated.attempt_id, True)

    with pytest.raises(ValidationError, match="cached reuse"):
        verify_phase0_proof(
            storage,
            cached,
            elevenlabs_characters_before=10_000,
            elevenlabs_characters_after=9_930,
            retention_days=30,
            playback_bytes=b"unused",
        )
