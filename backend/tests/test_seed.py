from __future__ import annotations

import shutil
from pathlib import Path

import pytest

from app.config import Settings
from app.errors import ValidationError
from app.jobs import JobDatabase
from app.manifests import ManifestRepository
from app.media import MediaEngine
from app.pipelines import PipelineRunner
from app.seed import _preflight, _sample_probe
from app.service import DemoformService
from app.storage import LocalObjectStore


def _service(tmp_path: Path) -> DemoformService:
    ffmpeg = shutil.which("ffmpeg")
    ffprobe = shutil.which("ffprobe")
    if ffmpeg is None or ffprobe is None:
        pytest.skip("FFmpeg is not installed in the test environment")
    settings = Settings(
        _env_file=None,
        app_env="development",
        use_local_storage=True,
        sqlite_path=tmp_path / "jobs.db",
        local_storage_path=tmp_path / "objects",
        ffmpeg_bin=Path(ffmpeg),
        ffprobe_bin=Path(ffprobe),
    )
    storage = LocalObjectStore(settings.local_storage_path)
    jobs = JobDatabase(settings.sqlite_path)
    return DemoformService(
        settings,
        storage,
        jobs,
        ManifestRepository(storage, jobs),
        MediaEngine(settings),
        PipelineRunner(settings, storage, jobs),
    )


def test_seed_preflight_rejects_local_development_runtime(tmp_path: Path) -> None:
    with pytest.raises(ValidationError, match="requires B2"):
        _preflight(_service(tmp_path))


def test_seed_rejects_marked_development_fixture(tmp_path: Path) -> None:
    service = _service(tmp_path)
    fixture = Path(__file__).resolve().parents[2] / "sample" / "dev-fixture.mp4"
    with pytest.raises(ValidationError, match="development fixture"):
        _sample_probe(service, fixture)
