from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.errors import ValidationError
from app.models import AssetStatus, CreateProjectRequest, DemoSeed, ProjectManifest, SceneKind
from app.preflight import probe_providers, probe_storage
from app.runtime import get_service
from app.service import DemoformService
from app.worker import work_once


def _sample_probe(service: DemoformService, path: Path) -> None:
    if not path.is_file():
        raise ValidationError(f"final seed recording is missing: {path}")
    probe = service.media.probe(path)
    if (probe["width"], probe["height"]) != (1920, 1080):
        raise ValidationError("final seed recording must be exactly 1920x1080")
    marker = subprocess.run(
        [
            str(service.settings.ffprobe_bin),
            "-v",
            "error",
            "-show_entries",
            "format_tags=comment",
            "-of",
            "default=nw=1:nk=1",
            str(path),
        ],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    if marker == "DEMOFORM_DEVELOPMENT_FIXTURE_DO_NOT_SEED":
        raise ValidationError("the deterministic development fixture cannot seed the judge project")
    fixture = path.parent / "dev-fixture.mp4"
    if (
        fixture.is_file()
        and hashlib.sha256(fixture.read_bytes()).digest()
        == hashlib.sha256(path.read_bytes()).digest()
    ):
        raise ValidationError("the final seed recording matches the development fixture")


def _preflight(service: DemoformService) -> None:
    settings = service.settings
    if settings.use_local_storage:
        raise ValidationError("final seed requires B2; set USE_LOCAL_STORAGE=false")
    if settings.app_env == "development":
        raise ValidationError("final seed requires APP_ENV=production to disable fixture providers")
    storage = probe_storage(settings)
    if storage.auth_status != "authenticated":
        raise ValidationError(f"B2 preflight failed: {storage.detail}")
    if not storage.object_lock_enabled:
        raise ValidationError("B2 Object Lock must be enabled before building the seed")
    if not storage.rejected_lifecycle_rule_present:
        raise ValidationError("B2 rejected/ lifecycle rule must exist before building the seed")
    providers = probe_providers(settings)
    blocked = sorted(
        {
            route.capability
            for route in providers.routes
            if not any(
                candidate.capability == route.capability and candidate.executable
                for candidate in providers.routes
            )
        }
    )
    if blocked:
        raise ValidationError(
            "confirmed-free provider routes are missing for: " + ", ".join(blocked)
        )


def _run_job(job_id: str) -> None:
    service = get_service()
    while True:
        job = service.jobs.get(job_id)
        if job.state == "succeeded":
            return
        if job.state == "failed":
            raise ValidationError(f"seed job {job_id} failed: {job.error}")
        if not work_once("seed-builder"):
            raise ValidationError(f"seed job {job_id} could not be leased")


def _tracks(manifest: ProjectManifest) -> Iterable[tuple[str, str, Any]]:
    for scene in manifest.scenes:
        yield scene.scene_id, "audio", scene.audio
        yield scene.scene_id, "visual", scene.visual
        if scene.background is not None:
            yield scene.scene_id, "background", scene.background


def _validate_native_provenance(service: DemoformService, manifest: ProjectManifest) -> None:
    for _scene_id, _track_name, track in _tracks(manifest):
        for version in track.versions:
            if version.provider == "demoform-development-fixture":
                raise ValidationError("development fixture provenance is forbidden in final seed")
            data, _ = service.storage.get_bytes(version.provenance.manifest_b2_key)
            if hashlib.sha256(data).hexdigest() != version.provenance.manifest_sha256:
                raise ValidationError("stored provenance JSON hash does not match its reference")
            payload = json.loads(data)
            if payload.get("canonical_hash") != version.provenance.canonical_hash:
                raise ValidationError("native Genblaze canonical hash does not match its reference")
            if "development_fixture" in data.decode("utf-8"):
                raise ValidationError("development fixture metadata is forbidden in final seed")
            if version.eval is not None:
                evaluation = version.eval.evaluator_provenance
                eval_data, _ = service.storage.get_bytes(evaluation.manifest_b2_key)
                if hashlib.sha256(eval_data).hexdigest() != evaluation.manifest_sha256:
                    raise ValidationError("evaluation provenance JSON hash mismatch")
                eval_payload = json.loads(eval_data)
                if eval_payload.get("canonical_hash") != evaluation.canonical_hash:
                    raise ValidationError("evaluation canonical hash mismatch")


def _fallback_attempt_id(service: DemoformService, manifest: ProjectManifest) -> str:
    ledger = service.jobs.provider_attempts(manifest.project_id)
    for scene_id, track_name, track in _tracks(manifest):
        active = track.active()
        rejected = [item for item in track.versions if item.status == AssetStatus.REJECTED]
        if active is None or not rejected:
            continue
        if active.provider in {item.provider for item in rejected}:
            continue
        match = next(
            (
                row
                for row in reversed(ledger)
                if row["scene_id"] == scene_id
                and row["track"] == track_name
                and row["provider"] == active.provider
                and row["status"] == "succeeded"
                and not row["cache_reuse"]
            ),
            None,
        )
        if match is not None:
            return str(match["attempt_id"])
    raise ValidationError(
        "seed lacks a real persisted cross-provider fallback; no fallback evidence was fabricated"
    )


def _validate_complete_seed(service: DemoformService, manifest: ProjectManifest) -> str:
    if manifest.source is None or manifest.source.development_fixture:
        raise ValidationError("seed source must be the final real recording")
    expected = {SceneKind.INTRO, SceneKind.FOOTAGE, SceneKind.BROLL, SceneKind.OUTRO}
    if {scene.kind for scene in manifest.scenes if not scene.deleted} != expected:
        raise ValidationError("seed must include intro, footage, b-roll, and outro")
    if not manifest.final_renders:
        raise ValidationError("seed has no final render")
    for scene in (item for item in manifest.scenes if not item.deleted):
        if scene.audio.active() is None or scene.segment_render is None:
            raise ValidationError(f"seed scene {scene.scene_id} is incomplete")
        if scene.kind in {SceneKind.INTRO, SceneKind.BROLL, SceneKind.OUTRO}:
            if scene.visual.active() is None:
                raise ValidationError(f"generated seed scene {scene.scene_id} has no visual")
        if scene.background and scene.background.enabled and scene.background.active() is None:
            raise ValidationError(f"seed scene {scene.scene_id} has no active background")
    _validate_native_provenance(service, manifest)
    return _fallback_attempt_id(service, manifest)


def build_seed() -> ProjectManifest:
    service = get_service()
    _preflight(service)
    source = service.settings.seed_source_path.resolve()
    _sample_probe(service, source)
    project = service.create_project(
        CreateProjectRequest(
            title="Demoform Seed Project",
            prompt=(
                "Create a polished 90-second startup product demo. Keep the real product footage "
                "central, use a concise energetic narration, and make generated visuals premium."
            ),
            footage_notes="Use the clearest product interactions and preserve chronological flow.",
        )
    )
    service.upload_source_path(project.project_id, source.name, source)
    service.analyze(project.project_id)
    initial_job = service.freeze_and_generate(project.project_id)
    _run_job(initial_job.job_id)
    generated = service.manifests.get(project.project_id)
    fallback_attempt_id = _validate_complete_seed(service, generated)

    footage = next(
        scene for scene in generated.scenes if scene.kind == SceneKind.FOOTAGE and not scene.deleted
    )
    active_audio = footage.audio.active()
    comment_duration = active_audio.duration_s if active_audio else None
    _, comment = service.create_comment(
        footage.scene_id,
        min(1.0, comment_duration or footage.target_duration_s),
        "Make the voiceover a little more energetic.",
    )
    comment_job = service.apply_comment(comment.comment_id)
    _run_job(comment_job.job_id)
    resolved = service.manifests.get(project.project_id)
    resolved_comment = next(
        item
        for scene in resolved.scenes
        for item in scene.comments
        if item.comment_id == comment.comment_id
    )
    if resolved_comment.status != "resolved" or resolved_comment.resolved_by is None:
        raise ValidationError("seed comment did not resolve through real regeneration")

    def mark_seed(current: ProjectManifest) -> ProjectManifest:
        current.demo_seed = DemoSeed(
            seed_version=1,
            built_at=datetime.now(UTC),
            source_is_final_sample=True,
            fallback_attempt_id=fallback_attempt_id,
            resolved_comment_id=comment.comment_id,
        )
        return current

    final = service.manifests.mutate(project.project_id, mark_seed)
    _validate_complete_seed(service, final)
    return final


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the real B2-backed judge seed workspace")
    parser.parse_args()
    manifest = build_seed()
    print(f"DEMO_SEED_PROJECT_ID={manifest.project_id}")


if __name__ == "__main__":
    main()
