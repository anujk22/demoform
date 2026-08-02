from __future__ import annotations

import json
from pathlib import Path

import jsonschema

from app.config import Settings
from app.preflight import ProbeResult, probe_providers, probe_storage


def test_unconfigured_routes_are_blocked_without_network(monkeypatch) -> None:
    for name in (
        "OPENAI_API_KEY",
        "NVIDIA_API_KEY",
        "ELEVENLABS_API_KEY",
        "REPLICATE_API_TOKEN",
        "LUMA_API_KEY",
    ):
        monkeypatch.delenv(name, raising=False)
    report = probe_providers(Settings(_env_file=None))
    assert report.max_external_spend_usd == 0
    assert not report.all_required_capabilities_executable
    assert all(not route.executable for route in report.routes)

    schema_path = (
        Path(__file__).resolve().parents[2] / "shared/schema/provider-preflight.schema.json"
    )
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    jsonschema.Draft202012Validator(schema).validate(report.model_dump(mode="json"))


def test_storage_preflight_is_honest_without_credentials(monkeypatch) -> None:
    for name in ("B2_BUCKET", "B2_KEY_ID", "B2_APP_KEY"):
        monkeypatch.delenv(name, raising=False)
    report = probe_storage(Settings(_env_file=None))
    assert not report.configured
    assert report.auth_status == "not_configured"
    assert report.object_lock_enabled is None


def test_provider_preflight_uses_settings_credentials(monkeypatch) -> None:
    def authenticated_models(url: str, headers: dict[str, str]) -> ProbeResult:
        assert url == "https://api.openai.com/v1/models"
        assert headers["Authorization"] == "Bearer sk-from-dotenv"
        return ProbeResult(
            "authenticated",
            {
                "data": [
                    {"id": "gpt-4.1-mini"},
                    {"id": "gpt-4o-mini-tts"},
                    {"id": "gpt-image-1-mini"},
                ]
            },
            "Authentication succeeded.",
        )

    monkeypatch.setattr("app.preflight._get_json", authenticated_models)
    report = probe_providers(
        Settings(
            _env_file=None,
            openai_api_key="sk-from-dotenv",
            openai_free_credit_confirmed=True,
        )
    )
    openai = next(item for item in report.providers if item.provider == "openai")
    assert openai.configured
    assert openai.auth_status == "authenticated"
    assert openai.quota_status == "free_confirmed"
    assert next(route for route in report.routes if route.route_id == "analysis-openai").executable


def test_elevenlabs_route_requires_only_narrator_a(monkeypatch) -> None:
    def free_subscription(url: str, headers: dict[str, str]) -> ProbeResult:
        assert headers["xi-api-key"] == "elevenlabs-free-key"
        if url == "https://api.elevenlabs.io/v1/user/subscription":
            payload: object = {
                "tier": "free",
                "character_limit": 10_000,
                "character_count": 25,
            }
        elif url == "https://api.elevenlabs.io/v1/voices/voice-a":
            payload = {"voice_id": "voice-a", "category": "premade"}
        elif url == "https://api.elevenlabs.io/v1/models":
            payload = [{"model_id": "eleven_multilingual_v2"}]
        else:
            raise AssertionError(f"unexpected ElevenLabs preflight URL: {url}")
        return ProbeResult(
            "authenticated",
            payload,
            "Authentication succeeded.",
        )

    monkeypatch.setattr("app.preflight._get_json", free_subscription)
    report = probe_providers(
        Settings(
            _env_file=None,
            elevenlabs_api_key="elevenlabs-free-key",
            elevenlabs_voice_narrator_a="voice-a",
        )
    )

    route = next(item for item in report.routes if item.route_id == "tts-elevenlabs")
    assert route.executable
    assert route.spend_guard_decision == "allow_confirmed_free"


def test_elevenlabs_route_still_blocks_without_narrator_a(monkeypatch) -> None:
    monkeypatch.setattr(
        "app.preflight._get_json",
        lambda *_args, **_kwargs: ProbeResult(
            "authenticated",
            {"tier": "free", "character_limit": 10_000, "character_count": 25},
            "Authentication succeeded.",
        ),
    )
    report = probe_providers(
        Settings(_env_file=None, elevenlabs_api_key="elevenlabs-free-key")
    )

    route = next(item for item in report.routes if item.route_id == "tts-elevenlabs")
    assert not route.executable
    assert route.spend_guard_decision == "block_unconfigured"
    assert route.reason == "ELEVENLABS_VOICE_NARRATOR_A is required."


def test_elevenlabs_route_blocks_key_without_voice_read_permission(monkeypatch) -> None:
    def restricted_key(url: str, _headers: dict[str, str]) -> ProbeResult:
        if url.endswith("/user/subscription"):
            return ProbeResult(
                "authenticated",
                {"tier": "free", "character_limit": 10_000, "character_count": 0},
                "Authentication succeeded.",
            )
        if "/voices/" in url:
            return ProbeResult("failed", None, "missing permission voices_read")
        return ProbeResult(
            "authenticated",
            [{"model_id": "eleven_multilingual_v2"}],
            "Authentication succeeded.",
        )

    monkeypatch.setattr("app.preflight._get_json", restricted_key)
    report = probe_providers(
        Settings(
            _env_file=None,
            elevenlabs_api_key="restricted-key",
            elevenlabs_voice_narrator_a="voice-a",
        )
    )

    provider = next(item for item in report.providers if item.provider == "elevenlabs")
    route = next(item for item in report.routes if item.route_id == "tts-elevenlabs")
    assert provider.auth_status == "failed"
    assert provider.quota_status == "free_confirmed"
    assert not route.executable
    assert route.spend_guard_decision == "block_unavailable"


def test_elevenlabs_route_blocks_paid_library_voice_on_free_tier(monkeypatch) -> None:
    def professional_voice(url: str, _headers: dict[str, str]) -> ProbeResult:
        if url.endswith("/user/subscription"):
            payload: object = {
                "tier": "free",
                "character_limit": 10_000,
                "character_count": 0,
            }
        elif "/voices/" in url:
            payload = {"voice_id": "voice-a", "category": "professional"}
        else:
            payload = [{"model_id": "eleven_multilingual_v2"}]
        return ProbeResult("authenticated", payload, "Authentication succeeded.")

    monkeypatch.setattr("app.preflight._get_json", professional_voice)
    report = probe_providers(
        Settings(
            _env_file=None,
            elevenlabs_api_key="free-key",
            elevenlabs_voice_narrator_a="voice-a",
        )
    )

    provider = next(item for item in report.providers if item.provider == "elevenlabs")
    route = next(item for item in report.routes if item.route_id == "tts-elevenlabs")
    assert provider.auth_status == "failed"
    assert "professional/library voice" in provider.quota_detail
    assert not route.executable
