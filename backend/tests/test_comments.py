from __future__ import annotations

from pathlib import Path

from app.config import RuntimeMode, Settings
from app.jobs import JobDatabase
from app.manifests import ManifestRepository
from app.media import MediaEngine
from app.models import (
    AssetCost,
    AssetStatus,
    AssetVersion,
    BackgroundTrack,
    NarrationDiff,
    ProjectManifest,
    ProvenanceRef,
    Scene,
    SceneKind,
    Trim,
    VersionedTrack,
    VisualSource,
)
from app.pipelines import GeneratedAsset, PipelineRunner
from app.service import DemoformService, secure_id
from app.storage import LocalObjectStore


def _version(v: int, key: str, provider: str = "test-provider") -> AssetVersion:
    digest = f"{v:064x}"[-64:]
    return AssetVersion(
        v=v,
        b2_key=key,
        content_sha256=digest,
        provenance=ProvenanceRef(
            manifest_b2_key=f"projects/{'A' * 22}/provenance/run-{v}.json",
            manifest_sha256=digest,
            canonical_hash=digest,
            pipeline_run_id=f"run-{v}",
            step_id=f"step-{v}",
        ),
        provider=provider,
        model="test-model",
        status=AssetStatus.ACCEPTED,
        duration_s=5,
        cost=AssetCost(amount_usd=0, source="free_quota"),
    )


def test_visual_comment_on_recording_regenerates_background_and_resolves(
    tmp_path: Path, monkeypatch
) -> None:
    settings = Settings(
        _env_file=None,
        app_env="development",
        runtime_mode=RuntimeMode.DEMO,
        sqlite_path=tmp_path / "jobs.db",
        local_storage_path=tmp_path / "objects",
    )
    storage = LocalObjectStore(settings.local_storage_path)
    jobs = JobDatabase(settings.sqlite_path)
    manifests = ManifestRepository(storage, jobs)
    pipelines = PipelineRunner(settings, storage, jobs)
    service = DemoformService(
        settings,
        storage,
        jobs,
        manifests,
        MediaEngine(settings),
        pipelines,
    )
    project_id = "A" * 22
    scene_id = secure_id(prefix="s")
    scene = Scene(
        scene_id=scene_id,
        order=1,
        kind=SceneKind.FOOTAGE,
        title="Dashboard",
        visual_source=VisualSource.RECORDING,
        script="This is the dashboard.",
        generated_prompt="A dark premium background",
        target_duration_s=5,
        recording_in_s=0,
        recording_out_s=5,
        trim=Trim(in_s=0, out_s=5),
        audio=VersionedTrack(active_version=1, versions=[_version(1, "audio.mp3")]),
        background=BackgroundTrack(enabled=True),
    )
    manifests.create(ProjectManifest(project_id=project_id, title="Test", scenes=[scene]))
    jobs.index_project(project_id, "Test", 0)

    monkeypatch.setattr(pipelines, "_allowed_route", lambda capability: None)
    generated = GeneratedAsset(
        versions=(_version(1, "background.png", "nvidia"),),
        attempt_id="attempt",
        cached_reuse=False,
    )
    monkeypatch.setattr(pipelines, "generate", lambda **kwargs: generated)
    monkeypatch.setattr(service, "_write_thumbnail", lambda *args: None)
    monkeypatch.setattr(
        service, "render_segment", lambda project_id, scene_id: manifests.get(project_id)
    )
    monkeypatch.setattr(service, "export_project", lambda project_id: manifests.get(project_id))

    _, comment = service.create_comment(scene_id, 1, "Make the visual background more blue.")
    queued = service.apply_comment(comment.comment_id)
    leased = jobs.lease_next("test-worker", 30)
    assert leased is not None and leased.job_id == queued.job_id
    updated = service.regenerate(leased)
    changed = service._scene(updated, scene_id)

    assert changed.visual.versions == []
    assert changed.background is not None
    assert changed.background.active_version == 1
    assert changed.background.active().provider == "nvidia"
    resolved = service.resolve_comment(
        project_id,
        scene_id,
        comment.comment_id,
        changed.background.active_version,
        queued.job_id,
        "visual",
    )
    resolution = service._scene(resolved, scene_id).comments[0].resolved_by
    assert resolution is not None
    assert resolution.track == "visual"
    assert resolution.new_version == 1

    smoothed, smoothing_jobs = service.apply_narration_diff(
        project_id,
        [
            NarrationDiff(
                scene_id=scene_id,
                before="This is the dashboard.",
                after="Now the dashboard leads into the next moment.",
            )
        ],
    )
    assert service._scene(smoothed, scene_id).script == (
        "Now the dashboard leads into the next moment."
    )
    assert len(smoothing_jobs) == 1
