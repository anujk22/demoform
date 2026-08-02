from __future__ import annotations

from functools import lru_cache

from app.config import get_settings
from app.jobs import JobDatabase
from app.manifests import ManifestRepository
from app.media import MediaEngine
from app.pipelines import PipelineRunner
from app.service import DemoformService
from app.storage import build_object_store


def reconcile_from_storage(service: DemoformService) -> None:
    """Rebuild the disposable SQLite index and resume durable incomplete graphs."""
    for manifest in service.manifests.recover_projects():
        service.jobs.index_project(manifest.project_id, manifest.title, manifest.revision)
        active_scenes = [scene for scene in manifest.scenes if not scene.deleted]
        incomplete = not manifest.final_renders or any(
            scene.segment_render is None for scene in active_scenes
        )
        if manifest.generation_frozen and incomplete:
            service.jobs.enqueue_unique_active(
                project_id=manifest.project_id,
                kind="generate_project",
                payload={"recovered_from_b2": True},
            )


@lru_cache(maxsize=1)
def get_service() -> DemoformService:
    settings = get_settings()
    storage = build_object_store(settings)
    jobs = JobDatabase(settings.sqlite_path)
    manifests = ManifestRepository(storage, jobs)
    media = MediaEngine(settings)
    pipelines = PipelineRunner(settings, storage, jobs)
    service = DemoformService(settings, storage, jobs, manifests, media, pipelines)
    reconcile_from_storage(service)
    return service
