from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from dataclasses import asdict
from datetime import datetime
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator


REPOSITORY_DIRECTORY = Path(__file__).resolve().parent.parent
BACKEND_DIRECTORY = REPOSITORY_DIRECTORY / "backend"
SCHEMA_DIRECTORY = REPOSITORY_DIRECTORY / "shared" / "schema"
sys.path.insert(0, str(BACKEND_DIRECTORY))

from app.config import Settings  # noqa: E402
from app.jobs import JobDatabase  # noqa: E402
from app.models import ProjectManifest, Scene, Trim  # noqa: E402
from app.preflight import probe_providers  # noqa: E402


def _schema(name: str) -> dict[str, Any]:
    return json.loads((SCHEMA_DIRECTORY / name).read_text(encoding="utf-8"))


def _validate(name: str, value: Any) -> None:
    validator = Draft202012Validator(_schema(name))
    errors = sorted(validator.iter_errors(value), key=lambda item: list(item.absolute_path))
    if errors:
        details = "\n".join(
            f"{name} at {'/'.join(map(str, error.absolute_path)) or '<root>'}: {error.message}"
            for error in errors
        )
        raise AssertionError(details)


def _frozen_manifest() -> ProjectManifest:
    scenes = [
        Scene(
            scene_id="scontractintro",
            order=1,
            kind="intro",
            visual_source="generated",
            title="Intro",
            script="Meet the product.",
            target_duration_s=3,
        )
    ]
    for index in range(3):
        start = float(index * 4)
        scenes.append(
            Scene(
                scene_id=f"scontractfootage{index}",
                order=index + 2,
                kind="footage",
                visual_source="recording",
                title=f"Feature {index + 1}",
                script="Show one useful product behavior.",
                target_duration_s=4,
                recording_in_s=start,
                recording_out_s=start + 4,
                trim=Trim(in_s=start, out_s=start + 4),
            )
        )
    scenes.extend(
        [
            Scene(
                scene_id="scontractbroll",
                order=5,
                kind="broll",
                visual_source="generated",
                title="B-roll",
                script="Connect the product to its outcome.",
                target_duration_s=3,
            ),
            Scene(
                scene_id="scontractoutro",
                order=6,
                kind="outro",
                visual_source="generated",
                title="Outro",
                script="Finish with the product promise.",
                target_duration_s=3,
            ),
        ]
    )
    return ProjectManifest(
        project_id="contractProject0000001",
        prompt="Create a concise product demo.",
        source={
            "b2_key": "projects/contract/source/recording.mp4",
            "duration_s": 60,
            "width": 1920,
            "height": 1080,
            "fps": 30,
            "content_sha256": "0" * 64,
        },
        generation_frozen=True,
        scenes=scenes,
    )


def _json_job(value: Any) -> dict[str, Any]:
    payload = asdict(value)
    for key in ("lease_expires_at", "created_at", "updated_at"):
        item = payload[key]
        if isinstance(item, datetime):
            payload[key] = item.isoformat().replace("+00:00", "Z")
    return payload


def _persisted_records() -> tuple[dict[str, Any], dict[str, Any]]:
    with tempfile.TemporaryDirectory(prefix="demoform-contract-") as directory:
        jobs = JobDatabase(Path(directory) / "jobs.db")
        job = jobs.enqueue(
            project_id="contractProject0000001",
            kind="regenerate",
            payload={"track": "audio", "steering": "More direct"},
            scene_id="scontractfootage0",
        )
        attempt_id = jobs.record_provider_attempt(
            job_id=job.job_id,
            project_id=job.project_id,
            scene_id=job.scene_id,
            track="audio",
            provider="development_fixture",
            model="deterministic-local-v1",
            status="cache_hit",
            free_quota_confirmed=True,
            reported_cost_usd=0,
            cache_reuse=True,
            detail="Resolved deterministic cache key " + "0" * 64 + ".",
        )
        with jobs.connect() as connection:
            row = connection.execute(
                "SELECT * FROM provider_attempts WHERE attempt_id = ?", (attempt_id,)
            ).fetchone()
        if row is None:
            raise AssertionError("provider attempt was not persisted")
        attempt = dict(row)
        attempt["free_quota_confirmed"] = bool(attempt["free_quota_confirmed"])
        attempt["cache_reuse"] = bool(attempt["cache_reuse"])
        return _json_job(job), attempt


def _validate_environment_contract() -> None:
    names = {
        line.split("=", 1)[0]
        for line in (REPOSITORY_DIRECTORY / ".env.example").read_text(encoding="utf-8").splitlines()
        if line and not line.startswith("#") and "=" in line
    }
    deployment_only = {"CADDY_SITE_ADDRESS", "VITE_API_BASE_URL"}
    unknown = sorted(
        name for name in names - deployment_only if name.lower() not in Settings.model_fields
    )
    if unknown:
        raise AssertionError(f".env.example contains unknown runtime keys: {unknown}")

    stale = {
        "B2_APPLICATION_KEY",
        "DATABASE_URL",
        "WORKER_CONCURRENCY",
        "JOB_LEASE_SECONDS",
        "SESSION_GENERATION_CAP",
        "SEEDED_PROJECT_ID",
        "DEMOFORM_ENV",
        "LUMAAI_API_KEY",
    }
    present_stale = sorted(names & stale)
    if present_stale:
        raise AssertionError(f".env.example contains stale aliases: {present_stale}")
def main() -> None:
    _validate_environment_contract()
    draft = ProjectManifest(project_id="contractProject0000001")
    _validate("manifest.schema.json", draft.model_dump(mode="json"))
    _validate("manifest.schema.json", _frozen_manifest().model_dump(mode="json"))

    fixture_json = subprocess.run(
        ["node", str(REPOSITORY_DIRECTORY / "shared" / "export_frontend_fixture.mjs")],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    _validate("manifest.schema.json", json.loads(fixture_json))

    job, provider_attempt = _persisted_records()
    _validate("job.schema.json", job)
    _validate("provider-attempt.schema.json", provider_attempt)

    provider_keys = (
        "OPENAI_API_KEY",
        "NVIDIA_API_KEY",
        "ELEVENLABS_API_KEY",
        "REPLICATE_API_TOKEN",
        "LUMA_API_KEY",
    )
    original_environment = {key: os.environ.pop(key, None) for key in provider_keys}
    try:
        preflight = probe_providers(Settings()).model_dump(mode="json")
        _validate("provider-preflight.schema.json", preflight)
    finally:
        for key, value in original_environment.items():
            if value is not None:
                os.environ[key] = value

    print("valid: Pydantic draft manifest")
    print("valid: environment contract")
    print("valid: Pydantic frozen manifest")
    print("valid: frontend development fixture")
    print("valid: persisted worker job")
    print("valid: persisted provider attempt")
    print("valid: provider preflight report")


if __name__ == "__main__":
    main()
