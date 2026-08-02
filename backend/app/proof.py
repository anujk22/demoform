from __future__ import annotations

import hashlib
import json
import sys
import urllib.request
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict

from app.config import Settings, get_settings
from app.errors import ValidationError
from app.jobs import JobDatabase
from app.pipelines import GeneratedAsset, PipelineRunner
from app.preflight import probe_elevenlabs_subscription
from app.storage import B2ObjectStore, ObjectStore

PROOF_PROMPT = "Demoform verifies one live narration through Genblaze and Backblaze B2."


class Phase0ProofReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    scene_id: str
    attempt_id: str
    pipeline_run_id: str
    provider: str
    native_provider: str
    model: str
    reported_cost_usd: float
    audio_b2_key: str
    audio_sha256: str
    audio_size_bytes: int
    provenance_b2_key: str
    provenance_sha256: str
    provenance_size_bytes: int
    retention_mode: str
    retention_retain_until: datetime
    retention_verified: bool
    elevenlabs_characters_before: int
    elevenlabs_characters_after: int
    elevenlabs_characters_used: int
    playback_url_status: str
    playback_expires_in_seconds: int
    playback_sha256: str


def _require_live_configuration(settings: Settings) -> None:
    if settings.app_env == "development":
        raise ValidationError("APP_ENV must not be development for the real proof")
    if settings.demo_mode:
        raise ValidationError("DEMO_MODE must be false for the real proof")
    if settings.use_local_storage:
        raise ValidationError("USE_LOCAL_STORAGE must be false for the real proof")
    if not settings.elevenlabs_api_key:
        raise ValidationError("ELEVENLABS_API_KEY is required for the real proof")
    if not settings.elevenlabs_voice_narrator_a:
        raise ValidationError("ELEVENLABS_VOICE_NARRATOR_A is required for the real proof")
    if not settings.b2_bucket or not settings.b2_key_id or not settings.b2_app_key:
        raise ValidationError("B2_BUCKET, B2_KEY_ID and B2_APP_KEY are required for the real proof")


def _contains_fixture_marker(value: Any) -> bool:
    if isinstance(value, dict):
        for key, item in value.items():
            normalized = str(key).lower()
            if normalized == "development_fixture" and bool(item):
                return True
            if normalized in {"provider", "model"} and "fixture" in str(item).lower():
                return True
            if _contains_fixture_marker(item):
                return True
    elif isinstance(value, list):
        return any(_contains_fixture_marker(item) for item in value)
    return False


def _native_step(manifest: dict[str, Any], generated: GeneratedAsset) -> dict[str, Any]:
    if _contains_fixture_marker(manifest):
        raise ValidationError("native provenance contains a development fixture marker")
    run = manifest.get("run")
    if not isinstance(run, dict):
        raise ValidationError("native provenance is missing its run")
    if run.get("run_id") != generated.version.provenance.pipeline_run_id:
        raise ValidationError("native provenance run ID does not match the asset reference")
    if run.get("status") != "completed":
        raise ValidationError("native provenance run is not completed")
    steps = run.get("steps")
    if not isinstance(steps, list) or len(steps) != 1 or not isinstance(steps[0], dict):
        raise ValidationError("proof provenance must contain exactly one live provider step")
    step = steps[0]
    if step.get("provider") != "elevenlabs-tts":
        raise ValidationError("proof provenance provider is not ElevenLabs TTS")
    if step.get("model") != generated.version.model or step.get("modality") != "audio":
        raise ValidationError("proof provenance model or modality does not match the audio asset")
    if step.get("status") != "succeeded" or int(step.get("retries", 0)) != 0:
        raise ValidationError("proof provider step did not succeed exactly once")
    return step


def _download_presigned(url: str) -> bytes:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValidationError("B2 did not return an HTTP presigned playback URL")
    request = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(request, timeout=30) as response:
        return bytes(response.read())


def verify_phase0_proof(
    storage: ObjectStore,
    generated: GeneratedAsset,
    *,
    elevenlabs_characters_before: int,
    elevenlabs_characters_after: int,
    retention_days: int,
    playback_bytes: bytes | None = None,
) -> Phase0ProofReport:
    if generated.cached_reuse:
        raise ValidationError("cached reuse is forbidden in the real proof")
    version = generated.version
    if version.provider != "elevenlabs" or version.voice != "narrator_a":
        raise ValidationError("proof result is not a live ElevenLabs narrator A asset")

    audio, audio_info = storage.get_bytes(version.b2_key)
    audio_sha256 = hashlib.sha256(audio).hexdigest()
    if not audio or audio_sha256 != version.content_sha256:
        raise ValidationError("B2 audio readback failed its SHA-256 integrity check")
    if not audio_info.content_type.startswith("audio/"):
        raise ValidationError("B2 audio object has a non-audio content type")

    provenance_ref = version.provenance
    provenance, provenance_info = storage.get_bytes(provenance_ref.manifest_b2_key)
    provenance_sha256 = hashlib.sha256(provenance).hexdigest()
    if provenance_sha256 != provenance_ref.manifest_sha256:
        raise ValidationError("B2 provenance readback failed its SHA-256 integrity check")
    try:
        manifest = json.loads(provenance)
    except (TypeError, ValueError) as exc:
        raise ValidationError("B2 provenance object is not valid JSON") from exc
    if not isinstance(manifest, dict):
        raise ValidationError("B2 provenance object is not a JSON object")
    if manifest.get("canonical_hash") != provenance_ref.canonical_hash:
        raise ValidationError("native provenance canonical hash does not match its reference")
    step = _native_step(manifest, generated)
    assets = step.get("assets")
    if not isinstance(assets, list) or len(assets) != 1 or not isinstance(assets[0], dict):
        raise ValidationError("native provenance must reference exactly one audio asset")
    if assets[0].get("sha256") != audio_sha256:
        raise ValidationError("native provenance audio hash does not match B2 readback")

    retention = storage.get_retention(provenance_ref.manifest_b2_key)
    if retention is None or retention.mode != "GOVERNANCE":
        raise ValidationError("B2 provenance object does not have governance retention")
    minimum_retain_until = datetime.now(UTC) + timedelta(days=retention_days, minutes=-5)
    if retention.retain_until < minimum_retain_until:
        raise ValidationError("B2 provenance retention expires earlier than required")

    playback_expires_in_seconds = 900
    playback_url = storage.presign_get(
        version.b2_key,
        expires_in=playback_expires_in_seconds,
    )
    downloaded = playback_bytes if playback_bytes is not None else _download_presigned(playback_url)
    playback_sha256 = hashlib.sha256(downloaded).hexdigest()
    if playback_sha256 != audio_sha256:
        raise ValidationError("presigned playback readback failed its SHA-256 integrity check")

    return Phase0ProofReport(
        project_id=str(manifest["run"]["project_id"]),
        scene_id=str(step.get("metadata", {}).get("scene_id", "")),
        attempt_id=generated.attempt_id,
        pipeline_run_id=provenance_ref.pipeline_run_id,
        provider=version.provider,
        native_provider=str(step["provider"]),
        model=version.model,
        reported_cost_usd=version.cost.amount_usd,
        audio_b2_key=version.b2_key,
        audio_sha256=audio_sha256,
        audio_size_bytes=audio_info.size,
        provenance_b2_key=provenance_ref.manifest_b2_key,
        provenance_sha256=provenance_sha256,
        provenance_size_bytes=provenance_info.size,
        retention_mode=retention.mode,
        retention_retain_until=retention.retain_until,
        retention_verified=True,
        elevenlabs_characters_before=elevenlabs_characters_before,
        elevenlabs_characters_after=elevenlabs_characters_after,
        elevenlabs_characters_used=max(
            0,
            elevenlabs_characters_before - elevenlabs_characters_after,
        ),
        playback_url_status="verified_without_printing_bearer_url",
        playback_expires_in_seconds=playback_expires_in_seconds,
        playback_sha256=playback_sha256,
    )


def run_phase0_tts_proof(settings: Settings) -> Phase0ProofReport:
    _require_live_configuration(settings)
    before_probe, characters_before, free_before = probe_elevenlabs_subscription(settings)
    if before_probe.auth_status != "authenticated" or not free_before:
        raise ValidationError("ElevenLabs free quota is not authenticated and confirmed")
    storage = B2ObjectStore(settings)
    jobs = JobDatabase(settings.sqlite_path)
    runner = PipelineRunner(settings, storage, jobs)
    project_id = uuid.uuid4().hex[:22]
    scene_id = f"s{uuid.uuid4().hex[:21]}"
    generated = runner.generate_elevenlabs_tts_proof(
        job_id=f"phase0-proof-{uuid.uuid4().hex}",
        project_id=project_id,
        scene_id=scene_id,
        prompt=PROOF_PROMPT,
    )
    after_probe, characters_after, free_after = probe_elevenlabs_subscription(settings)
    if after_probe.auth_status != "authenticated" or not free_after:
        raise ValidationError("ElevenLabs free quota could not be confirmed after generation")
    return verify_phase0_proof(
        storage,
        generated,
        elevenlabs_characters_before=characters_before,
        elevenlabs_characters_after=characters_after,
        retention_days=settings.b2_provenance_retention_days,
    )


def main() -> None:
    try:
        report = run_phase0_tts_proof(get_settings())
    except Exception as exc:
        print(f"Real TTS proof failed: {exc}", file=sys.stderr)
        raise SystemExit(2) from exc
    print(report.model_dump_json(indent=2))


if __name__ == "__main__":
    main()
