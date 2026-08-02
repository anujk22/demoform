from __future__ import annotations

from pathlib import Path

from app.config import Settings
from app.jobs import JobDatabase
from app.manifests import ManifestRepository
from app.media import MediaEngine
from app.models import ProjectManifest, Scene, SceneKind, SourceMedia, Trim, VisualSource
from app.pipelines import PipelineRunner
from app.runtime import reconcile_from_storage
from app.service import DemoformService
from app.storage import LocalObjectStore


def test_sqlite_loss_requeues_incomplete_frozen_graph_from_storage(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        sqlite_path=tmp_path / "rebuilt.db",
        local_storage_path=tmp_path / "objects",
    )
    storage = LocalObjectStore(settings.local_storage_path)
    initial_jobs = JobDatabase(tmp_path / "initial.db")
    initial = ManifestRepository(storage, initial_jobs)
    project_id = "A" * 22
    scene_kinds = [
        SceneKind.INTRO,
        SceneKind.FOOTAGE,
        SceneKind.FOOTAGE,
        SceneKind.BROLL,
        SceneKind.FOOTAGE,
        SceneKind.OUTRO,
    ]
    scenes = []
    footage_index = 0
    for order, kind in enumerate(scene_kinds, 1):
        is_footage = kind == SceneKind.FOOTAGE
        start = float(footage_index * 5) if is_footage else None
        if is_footage:
            footage_index += 1
        scenes.append(
            Scene(
                scene_id=f"s{order:021d}",
                order=order,
                kind=kind,
                title=kind.value,
                visual_source=(VisualSource.RECORDING if is_footage else VisualSource.GENERATED),
                script=f"Scene {order} narration.",
                target_duration_s=5,
                recording_in_s=start,
                recording_out_s=start + 5 if start is not None else None,
                trim=Trim(in_s=start, out_s=start + 5) if start is not None else None,
            )
        )
    initial.create(
        ProjectManifest(
            project_id=project_id,
            title="Recover me",
            prompt="Build a demo.",
            source=SourceMedia(
                b2_key=f"projects/{project_id}/source/recording.mp4",
                duration_s=30,
                width=1920,
                height=1080,
                fps=30,
                content_sha256="f" * 64,
            ),
            scenes=scenes,
            generation_frozen=True,
        )
    )

    rebuilt_jobs = JobDatabase(settings.sqlite_path)
    repository = ManifestRepository(storage, rebuilt_jobs)
    service = DemoformService(
        settings,
        storage,
        rebuilt_jobs,
        repository,
        MediaEngine(settings),
        PipelineRunner(settings, storage, rebuilt_jobs),
    )
    reconcile_from_storage(service)
    reconcile_from_storage(service)

    recovered = rebuilt_jobs.list_project(project_id)
    assert len(recovered) == 1
    assert recovered[0].kind == "generate_project"
    assert recovered[0].payload == {"recovered_from_b2": True}
