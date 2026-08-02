from __future__ import annotations

from pathlib import Path

from app.config import RuntimeMode, Settings
from app.jobs import JobDatabase
from app.pipelines import PipelineRunner
from app.storage import LocalObjectStore


def _runner(tmp_path: Path, **overrides: object) -> PipelineRunner:
    settings = Settings(
        _env_file=None,
        sqlite_path=tmp_path / "jobs.db",
        local_storage_path=tmp_path / "objects",
        **overrides,
    )
    return PipelineRunner(
        settings,
        LocalObjectStore(settings.local_storage_path),
        JobDatabase(settings.sqlite_path),
    )


def test_runtime_mode_is_independent_of_app_env(tmp_path: Path) -> None:
    production_demo = _runner(
        tmp_path / "production-demo",
        app_env="production",
        runtime_mode=RuntimeMode.DEMO,
    )
    development_full = _runner(
        tmp_path / "development-full",
        app_env="development",
        runtime_mode=RuntimeMode.FULL,
    )

    assert production_demo.settings.fixture_fallback_enabled
    assert not production_demo.settings.external_provider_calls_enabled
    assert not development_full.settings.fixture_fallback_enabled
    assert development_full.settings.external_provider_calls_enabled


def test_legacy_demo_mode_remains_compatible_when_runtime_mode_is_unset() -> None:
    settings = Settings(_env_file=None, demo_mode=True)

    assert settings.effective_runtime_mode == RuntimeMode.DEMO
