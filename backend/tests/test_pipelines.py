from __future__ import annotations

from pathlib import Path

from app.config import Settings
from app.jobs import JobDatabase
from app.models import AssetEvaluation, ProvenanceRef, RoutePreflight
from app.pipelines import DevelopmentFixtureProvider, LiveVisualAttempt, PipelineRunner
from app.storage import LocalObjectStore


def test_development_pipeline_reuses_global_cache_across_projects(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        app_env="development",
        demo_mode=True,
        sqlite_path=tmp_path / "jobs.db",
        local_storage_path=tmp_path / "objects",
    )
    storage = LocalObjectStore(settings.local_storage_path)
    jobs = JobDatabase(settings.sqlite_path)
    runner = PipelineRunner(settings, storage, jobs)
    first_project_id = "A" * 22
    first_scene_id = "s" + "B" * 21
    second_project_id = "C" * 22
    second_scene_id = "s" + "D" * 21

    first = runner.generate(
        job_id="job-1",
        project_id=first_project_id,
        scene_id=first_scene_id,
        track="audio",
        prompt="A short test narration.",
        version=1,
    )
    second = runner.generate(
        job_id="job-2",
        project_id=second_project_id,
        scene_id=second_scene_id,
        track="audio",
        prompt="A short test narration.",
        version=1,
    )

    assert first.version.provenance.pipeline_run_id
    assert storage.head(first.version.provenance.manifest_b2_key)
    assert second.cached_reuse
    assert second.version.b2_key != first.version.b2_key
    assert second.version.b2_key.startswith(f"projects/{second_project_id}/")
    assert second.version.provenance == first.version.provenance
    assert storage.head(second.version.b2_key)
    cache_keys = [item.key for item in storage.list("cache/global/")]
    assert len(cache_keys) == 1
    assert first_project_id not in cache_keys[0]
    assert second_project_id not in cache_keys[0]


def _route(provider: str, priority: int, capability: str = "image") -> RoutePreflight:
    return RoutePreflight(
        route_id=f"{capability}-{provider}",
        capability=capability,
        priority=priority,
        provider=provider,
        model=f"{provider}-model",
        executable=True,
        spend_guard_decision="allow_confirmed_free",
    )


def _attempt(route: RoutePreflight, score: int, number: int) -> LiveVisualAttempt:
    digest = f"{number:064x}"[-64:]
    provenance = ProvenanceRef(
        manifest_b2_key=f"projects/{'A' * 22}/provenance/run-{number}.json",
        manifest_sha256=digest,
        canonical_hash=digest,
        pipeline_run_id=f"run-{number}",
        step_id=f"step-{number}",
    )
    return LiveVisualAttempt(
        route=route,
        asset_bytes=f"image-{number}".encode(),
        media_type="image/png",
        duration_s=None,
        provenance=provenance,
        evaluation=AssetEvaluation(
            score=score,
            reasons=[f"score {score}"],
            evaluator_provenance=provenance,
        ),
        reported_cost_usd=0,
        run_id=f"run-{number}",
        rejected_b2_key=f"rejected/{'A' * 22}/{'s' + 'B' * 21}/run-{number}.png",
    )


def test_visual_retry_uses_fallback_and_accepts_passing_attempt(
    tmp_path: Path, monkeypatch
) -> None:
    settings = Settings(
        _env_file=None,
        app_env="production",
        sqlite_path=tmp_path / "jobs.db",
        local_storage_path=tmp_path / "objects",
    )
    storage = LocalObjectStore(settings.local_storage_path)
    jobs = JobDatabase(settings.sqlite_path)
    runner = PipelineRunner(settings, storage, jobs)
    primary = _route("replicate", 1)
    fallback = _route("nvidia", 2)
    scores = iter((40, 55, 88))
    seen: list[str] = []

    monkeypatch.setattr(runner, "_allowed_routes", lambda capability: [primary, fallback])

    def fake_attempt(**kwargs):
        route = kwargs["route"]
        number = kwargs["attempt_number"]
        seen.append(route.provider)
        storage.put_bytes(
            f"rejected/{'A' * 22}/{'s' + 'B' * 21}/run-{number}.png",
            f"image-{number}".encode(),
            content_type="image/png",
            immutable=True,
        )
        return _attempt(route, next(scores), number)

    monkeypatch.setattr(runner, "_run_live_visual_attempt", fake_attempt)
    result = runner._generate_live_visual_with_retries(
        job_id="job",
        project_id="A" * 22,
        scene_id="s" + "B" * 21,
        track="visual",
        prompt="test",
        version=1,
        capability="image",
        cache_object=f"cache/{'A' * 22}/x.json",
        prompt_hash="f" * 64,
    )

    assert seen == ["replicate", "replicate", "nvidia"]
    assert result.version.provider == "nvidia"
    assert result.version.status == "accepted"
    assert [item.status for item in result.versions] == [
        "rejected",
        "rejected",
        "accepted",
    ]
    assert [item.v for item in result.versions] == [1, 2, 3]
    assert len(storage.list("rejected/")) == 3


def test_visual_retry_accepts_best_low_confidence_after_provider_error(
    tmp_path: Path, monkeypatch
) -> None:
    settings = Settings(
        _env_file=None,
        app_env="production",
        sqlite_path=tmp_path / "jobs.db",
        local_storage_path=tmp_path / "objects",
    )
    storage = LocalObjectStore(settings.local_storage_path)
    jobs = JobDatabase(settings.sqlite_path)
    runner = PipelineRunner(settings, storage, jobs)
    primary = _route("replicate", 1)
    fallback = _route("nvidia", 2)

    monkeypatch.setattr(runner, "_allowed_routes", lambda capability: [primary, fallback])

    def fake_attempt(**kwargs):
        number = kwargs["attempt_number"]
        if number == 1:
            raise RuntimeError("provider unavailable")
        return _attempt(kwargs["route"], 45 if number == 2 else 61, number)

    monkeypatch.setattr(runner, "_run_live_visual_attempt", fake_attempt)
    result = runner._generate_live_visual_with_retries(
        job_id="job",
        project_id="A" * 22,
        scene_id="s" + "B" * 21,
        track="visual",
        prompt="test",
        version=1,
        capability="image",
        cache_object=f"cache/{'A' * 22}/x.json",
        prompt_hash="f" * 64,
    )

    assert result.version.provider == "nvidia"
    assert result.version.eval and result.version.eval.score == 61
    assert result.version.status == "accepted_low_confidence"
    assert [item.v for item in result.versions] == [1, 2]
    assert [item.status for item in result.versions] == [
        "rejected",
        "accepted_low_confidence",
    ]
    with jobs.connect() as connection:
        statuses = [
            row[0]
            for row in connection.execute(
                "SELECT status FROM provider_attempts ORDER BY created_at, rowid"
            ).fetchall()
        ]
    assert statuses == ["provider_error", "eval_rejected", "eval_rejected"]


def test_tts_provider_errors_retry_then_use_fallback(tmp_path: Path, monkeypatch) -> None:
    settings = Settings(
        _env_file=None,
        app_env="production",
        sqlite_path=tmp_path / "jobs.db",
        local_storage_path=tmp_path / "objects",
        elevenlabs_voice_narrator_a="free-voice-id",
    )
    storage = LocalObjectStore(settings.local_storage_path)
    jobs = JobDatabase(settings.sqlite_path)
    runner = PipelineRunner(settings, storage, jobs)
    primary = _route("elevenlabs", 1, "tts")
    fallback = _route("nvidia", 2, "tts")
    provider_calls: list[str] = []

    monkeypatch.setattr(runner, "_allowed_routes", lambda capability: [primary, fallback])

    def fake_provider(route: RoutePreflight):
        provider_calls.append(route.provider)
        if route.provider == "elevenlabs":
            raise RuntimeError("free-tier provider unavailable")
        return DevelopmentFixtureProvider(settings.ffmpeg_bin, runner._media_process_slots)

    monkeypatch.setattr(runner, "_provider", fake_provider)
    result = runner._generate_live_tts_with_fallback(
        job_id="job",
        project_id="A" * 22,
        scene_id="s" + "B" * 21,
        prompt="Short narration.",
        version=4,
        voice="narrator_a",
        cache_object=f"cache/{'A' * 22}/tts.json",
        prompt_hash="f" * 64,
    )

    assert provider_calls == ["elevenlabs", "elevenlabs", "nvidia"]
    assert result.version.v == 4
    assert result.version.provider == "nvidia"
    assert result.version.status == "accepted"
    with jobs.connect() as connection:
        statuses = [
            row[0]
            for row in connection.execute(
                "SELECT status FROM provider_attempts ORDER BY created_at, rowid"
            ).fetchall()
        ]
    assert statuses == ["provider_error", "provider_error", "succeeded"]


def test_real_tts_proof_uses_one_elevenlabs_attempt_without_cache(
    tmp_path: Path, monkeypatch
) -> None:
    settings = Settings(
        _env_file=None,
        app_env="production",
        sqlite_path=tmp_path / "jobs.db",
        local_storage_path=tmp_path / "objects",
    )
    runner = PipelineRunner(
        settings,
        LocalObjectStore(settings.local_storage_path),
        JobDatabase(settings.sqlite_path),
    )
    elevenlabs = _route("elevenlabs", 1, "tts")
    nvidia = _route("nvidia", 2, "tts")
    calls: list[dict[str, object]] = []
    sentinel = object()

    monkeypatch.setattr(runner, "_allowed_routes", lambda _capability: [elevenlabs, nvidia])
    monkeypatch.setattr(
        runner,
        "_run_live_tts_attempt",
        lambda **kwargs: calls.append(kwargs) or sentinel,
    )

    result = runner.generate_elevenlabs_tts_proof(
        job_id="proof-job",
        project_id="A" * 22,
        scene_id="s" + "B" * 21,
        prompt="Proof narration.",
    )

    assert result is sentinel
    assert len(calls) == 1
    assert calls[0]["route"] == elevenlabs
    assert calls[0]["cache_object"] is None
    assert calls[0]["version"] == 1
    assert calls[0]["voice"] == "narrator_a"


def test_user_upload_ingest_runs_native_pipeline(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        sqlite_path=tmp_path / "jobs.db",
        local_storage_path=tmp_path / "objects",
    )
    storage = LocalObjectStore(settings.local_storage_path)
    runner = PipelineRunner(settings, storage, JobDatabase(settings.sqlite_path))
    clip = Path(__file__).resolve().parents[2] / "sample" / "dev-fixture.mp4"
    project_id = "A" * 22
    scene_id = "s" + "B" * 21

    version = runner.ingest_user_upload(
        project_id=project_id,
        scene_id=scene_id,
        path=clip,
        b2_key=f"projects/{project_id}/scenes/{scene_id}/user/u1.mp4",
        duration_s=30,
    )

    assert version.provider == "user_upload"
    assert version.provenance.canonical_hash
    assert storage.head(version.provenance.manifest_b2_key)
