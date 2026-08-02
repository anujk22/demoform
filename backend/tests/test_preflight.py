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
