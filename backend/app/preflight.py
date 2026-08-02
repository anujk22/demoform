from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import SecretStr

from app.config import Settings, get_settings
from app.models import (
    PreflightReport,
    ProviderModelStatus,
    ProviderPreflight,
    RoutePreflight,
    StoragePreflight,
)

AuthStatus = Literal["not_configured", "not_checked", "authenticated", "failed"]


@dataclass(frozen=True)
class ProbeResult:
    auth_status: AuthStatus
    payload: Any
    detail: str


def _secret_value(value: SecretStr | None) -> str | None:
    return value.get_secret_value() if value is not None else None


def _get_json(url: str, headers: dict[str, str]) -> ProbeResult:
    request = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            return ProbeResult(
                "authenticated",
                json.loads(response.read().decode("utf-8")),
                "Authentication succeeded.",
            )
    except urllib.error.HTTPError as exc:
        body = exc.read(500).decode("utf-8", errors="replace")
        return ProbeResult("failed", None, f"HTTP {exc.code}: {body}")
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        return ProbeResult("failed", None, str(exc))


def _ids(payload: Any) -> list[str]:
    if not isinstance(payload, dict):
        return []
    values = payload.get("data") or payload.get("models") or payload.get("results") or []
    if isinstance(values, dict):
        values = values.get("models", [])
    return [
        str(item.get("id") or item.get("name") or item.get("owner"))
        for item in values
        if isinstance(item, dict) and (item.get("id") or item.get("name") or item.get("owner"))
    ]


def _model(
    model: str,
    capabilities: list[Literal["chat", "vision_chat", "tts", "image", "video"]],
    models: list[str],
    authenticated: bool,
    *,
    try_for_free: bool | None = None,
) -> ProviderModelStatus:
    available = authenticated and any(model in item or item in model for item in models)
    return ProviderModelStatus(
        model=model,
        capabilities=capabilities,
        availability_status="available"
        if available
        else "unavailable"
        if authenticated
        else "not_checked",
        live_checked=authenticated,
        try_for_free=try_for_free,
    )


def probe_providers(settings: Settings) -> PreflightReport:
    providers = [
        _openai(settings),
        _nvidia(settings),
        _elevenlabs(settings),
        _replicate(settings),
        _luma(settings),
    ]
    routes = _routes(settings, providers)
    required = {"analysis", "evaluation", "comment_routing", "tts", "image", "video"}
    executable = {route.capability for route in routes if route.executable}
    return PreflightReport(
        max_external_spend_usd=settings.max_external_spend_usd,
        providers=providers,
        routes=routes,
        all_required_capabilities_executable=required <= executable,
    )


def _openai(settings: Settings) -> ProviderPreflight:
    key = _secret_value(settings.openai_api_key)
    probe = (
        _get_json("https://api.openai.com/v1/models", {"Authorization": f"Bearer {key}"})
        if key
        else ProbeResult("not_configured", None, "OPENAI_API_KEY is not configured.")
    )
    models = _ids(probe.payload)
    free = settings.openai_free_credit_confirmed
    authenticated = probe.auth_status == "authenticated"
    return ProviderPreflight(
        provider="openai",
        configured=bool(key),
        auth_status=probe.auth_status,
        quota_status="free_confirmed" if free else "not_exposed",
        quota_detail=(
            "Free/test credit manually confirmed."
            if free
            else "OpenAI has no reliable public credit endpoint; manual confirmation is required."
        ),
        models=[
            _model(settings.openai_chat_model, ["chat", "vision_chat"], models, authenticated),
            _model(settings.openai_tts_model, ["tts"], models, authenticated),
            _model(settings.openai_image_model, ["image"], models, authenticated),
        ],
        could_trigger_paid_usage=True,
    )


def _nvidia(settings: Settings) -> ProviderPreflight:
    key = _secret_value(settings.nvidia_api_key)
    probe = (
        _get_json("https://integrate.api.nvidia.com/v1/models", {"Authorization": f"Bearer {key}"})
        if key
        else ProbeResult("not_configured", None, "NVIDIA_API_KEY is not configured.")
    )
    models = _ids(probe.payload)
    free = settings.nvidia_free_quota_confirmed
    authenticated = probe.auth_status == "authenticated"
    media_models: list[ProviderModelStatus] = []
    nvidia_routes: list[
        tuple[
            str,
            Literal["tts", "image", "video"],
            Literal["audio", "image", "video"],
        ]
    ] = [
        (settings.nvidia_tts_model, "tts", "audio"),
        (settings.nvidia_image_model, "image", "image"),
        (settings.nvidia_video_model, "video", "video"),
    ]
    for model, capability, provider_name in nvidia_routes:
        media_models.append(_nvidia_media_model(model, capability, provider_name, authenticated))
    return ProviderPreflight(
        provider="nvidia",
        configured=bool(key),
        auth_status=probe.auth_status,
        quota_status="free_confirmed" if free else "not_exposed",
        quota_detail=(
            "Free developer quota manually confirmed."
            if free
            else "Authentication is not free-quota proof; manual confirmation is required."
        ),
        models=[
            _model(settings.nvidia_chat_model, ["chat", "vision_chat"], models, authenticated),
            *media_models,
        ],
        could_trigger_paid_usage=not free,
    )


def _nvidia_media_model(
    model: str,
    capability: Literal["tts", "image", "video"],
    provider_name: Literal["audio", "image", "video"],
    authenticated: bool,
) -> ProviderModelStatus:
    if not authenticated:
        return ProviderModelStatus(
            model=model,
            capabilities=[capability],
            availability_status="not_checked",
            live_checked=False,
        )
    try:
        from genblaze_nvidia import NvidiaAudioProvider, NvidiaImageProvider, NvidiaVideoProvider

        provider = {
            "audio": NvidiaAudioProvider,
            "image": NvidiaImageProvider,
            "video": NvidiaVideoProvider,
        }[provider_name]()
        result = provider.validate_model(model, refresh=True)
        outcome = result.outcome.value
        if outcome in {"ok_authoritative", "ok_provisional"}:
            status = "available"
        elif outcome == "not_found":
            status = "unavailable"
        else:
            status = "unknown"
        return ProviderModelStatus(
            model=model,
            capabilities=[capability],
            availability_status=status,
            live_checked=outcome != "unknown_permissive",
        )
    except Exception:
        return ProviderModelStatus(
            model=model,
            capabilities=[capability],
            availability_status="unknown",
            live_checked=False,
        )


def probe_elevenlabs_subscription(settings: Settings) -> tuple[ProbeResult, int, bool]:
    key = _secret_value(settings.elevenlabs_api_key)
    probe = (
        _get_json("https://api.elevenlabs.io/v1/user/subscription", {"xi-api-key": key})
        if key
        else ProbeResult("not_configured", None, "ELEVENLABS_API_KEY is not configured.")
    )
    subscription = probe.payload if isinstance(probe.payload, dict) else {}
    remaining = max(
        0,
        int(subscription.get("character_limit", 0)) - int(subscription.get("character_count", 0)),
    )
    free = (
        probe.auth_status == "authenticated"
        and remaining > 0
        and str(subscription.get("tier", "")).lower() == "free"
    )
    return probe, remaining, free


def _elevenlabs(settings: Settings) -> ProviderPreflight:
    key = _secret_value(settings.elevenlabs_api_key)
    probe, remaining, free = probe_elevenlabs_subscription(settings)
    subscription = probe.payload if isinstance(probe.payload, dict) else {}
    voice_probe = (
        _get_json(
            f"https://api.elevenlabs.io/v1/voices/{settings.elevenlabs_voice_narrator_a}",
            {"xi-api-key": key},
        )
        if key and settings.elevenlabs_voice_narrator_a
        else ProbeResult("not_configured", None, "ELEVENLABS_VOICE_NARRATOR_A is not configured.")
    )
    models_probe = (
        _get_json("https://api.elevenlabs.io/v1/models", {"xi-api-key": key})
        if key
        else ProbeResult("not_configured", None, "ELEVENLABS_API_KEY is not configured.")
    )
    models = (
        [
            str(item.get("model_id"))
            for item in models_probe.payload
            if isinstance(item, dict) and item.get("model_id")
        ]
        if isinstance(models_probe.payload, list)
        else []
    )
    voice = voice_probe.payload if isinstance(voice_probe.payload, dict) else {}
    free_tier_voice_allowed = not (
        str(subscription.get("tier", "")).lower() == "free"
        and str(voice.get("category", "")).lower() == "professional"
    )
    required_access = (
        probe.auth_status == "authenticated"
        and voice_probe.auth_status == "authenticated"
        and models_probe.auth_status == "authenticated"
        and free_tier_voice_allowed
    )
    access_detail = (
        "Configured professional/library voice is unavailable to free-tier API users."
        if not free_tier_voice_allowed
        else next(
            (
                item.detail
                for item in (voice_probe, models_probe)
                if item.auth_status not in {"authenticated", "not_configured"}
            ),
            None,
        )
    )
    return ProviderPreflight(
        provider="elevenlabs",
        configured=bool(key),
        auth_status="authenticated" if required_access else "failed" if key else "not_configured",
        quota_status="free_confirmed" if free else "exhausted" if subscription else "not_exposed",
        quota_detail=(
            f"Free-tier characters remaining: {remaining}."
            + (f" Required access check failed: {access_detail}" if access_detail else "")
            if subscription
            else probe.detail
        ),
        models=[
            ProviderModelStatus(
                model=settings.elevenlabs_tts_model,
                capabilities=["tts"],
                availability_status=(
                    "available"
                    if required_access and settings.elevenlabs_tts_model in models
                    else "unavailable"
                    if models_probe.auth_status == "authenticated"
                    else "not_checked"
                ),
                live_checked=models_probe.auth_status == "authenticated",
            )
        ],
        could_trigger_paid_usage=not free,
    )


def _replicate(settings: Settings) -> ProviderPreflight:
    key = _secret_value(settings.replicate_api_token)
    requested = [settings.replicate_image_model]
    if settings.replicate_video_model:
        requested.append(settings.replicate_video_model)
    if key:
        probes = [
            _get_json(
                f"https://api.replicate.com/v1/models/{model}",
                {"Authorization": f"Bearer {key}"},
            )
            for model in requested
        ]
        auth: AuthStatus = (
            "authenticated"
            if any(item.auth_status == "authenticated" for item in probes)
            else "failed"
        )
        available = [
            model
            for model, result in zip(requested, probes, strict=True)
            if result.auth_status == "authenticated"
        ]
    else:
        auth = "not_configured"
        available = []
    free = settings.replicate_free_model_confirmed
    statuses = [
        _model(
            settings.replicate_image_model,
            ["image"],
            available,
            auth == "authenticated",
            try_for_free=True if free else None,
        )
    ]
    if settings.replicate_video_model:
        statuses.append(
            _model(
                settings.replicate_video_model,
                ["video"],
                available,
                auth == "authenticated",
                try_for_free=True if free else None,
            )
        )
    return ProviderPreflight(
        provider="replicate",
        configured=bool(key),
        auth_status=auth,
        quota_status="free_confirmed" if free else "not_exposed",
        quota_detail=(
            "Try-for-Free route manually confirmed."
            if free
            else "Try-for-Free is not reliably API-exposed; live model lookup is insufficient."
        ),
        models=statuses,
        could_trigger_paid_usage=not free,
    )


def _luma(settings: Settings) -> ProviderPreflight:
    key = _secret_value(settings.luma_api_key)
    probe = (
        _get_json(
            "https://api.lumalabs.ai/dream-machine/v1/generations?limit=1",
            {"Authorization": f"Bearer {key}"},
        )
        if key
        else ProbeResult("not_configured", None, "LUMA_API_KEY is not configured.")
    )
    free = settings.luma_free_credit_confirmed
    return ProviderPreflight(
        provider="luma",
        configured=bool(key),
        auth_status=probe.auth_status,
        quota_status="free_confirmed" if free else "not_exposed",
        quota_detail=(
            "Free API credit manually confirmed."
            if free
            else "Free credit requires manual account confirmation."
        ),
        models=[
            ProviderModelStatus(
                model=settings.luma_video_model,
                capabilities=["video"],
                availability_status="unknown"
                if probe.auth_status == "authenticated"
                else "not_checked",
                live_checked=False,
            )
        ],
        could_trigger_paid_usage=not free,
    )


def _routes(settings: Settings, providers: list[ProviderPreflight]) -> list[RoutePreflight]:
    lookup = {item.provider: item for item in providers}
    definitions: list[tuple[str, Any, int, Any, str]] = [
        ("analysis-openai", "analysis", 1, "openai", settings.openai_chat_model),
        ("analysis-nvidia", "analysis", 2, "nvidia", settings.nvidia_chat_model),
        ("evaluation-openai", "evaluation", 1, "openai", settings.openai_chat_model),
        ("evaluation-nvidia", "evaluation", 2, "nvidia", settings.nvidia_chat_model),
        ("comment-openai", "comment_routing", 1, "openai", settings.openai_chat_model),
        ("comment-nvidia", "comment_routing", 2, "nvidia", settings.nvidia_chat_model),
        ("tts-elevenlabs", "tts", 1, "elevenlabs", settings.elevenlabs_tts_model),
        ("tts-openai", "tts", 2, "openai", settings.openai_tts_model),
        ("tts-nvidia", "tts", 3, "nvidia", settings.nvidia_tts_model),
        ("image-replicate", "image", 1, "replicate", settings.replicate_image_model),
        ("image-nvidia", "image", 2, "nvidia", settings.nvidia_image_model),
        ("image-openai", "image", 3, "openai", settings.openai_image_model),
        ("video-nvidia", "video", 2, "nvidia", settings.nvidia_video_model),
        ("video-luma", "video", 3, "luma", settings.luma_video_model),
    ]
    if settings.replicate_video_model:
        definitions.insert(
            12,
            ("video-replicate", "video", 1, "replicate", settings.replicate_video_model),
        )
    result = []
    for route_id, capability, priority, provider_name, model in definitions:
        provider = lookup[provider_name]
        model_info = next((item for item in provider.models if item.model == model), None)
        eleven_voices_ready = bool(settings.elevenlabs_voice_narrator_a)
        if provider_name == "elevenlabs" and not eleven_voices_ready:
            decision = "block_unconfigured"
            reason = "ELEVENLABS_VOICE_NARRATOR_A is required."
        elif not provider.configured:
            decision = "block_unconfigured"
            reason = "Credential is not configured."
        elif (
            provider.auth_status != "authenticated"
            or model_info is None
            or model_info.availability_status == "unavailable"
        ):
            decision = "block_unavailable"
            reason = "Authentication failed or the model was not found."
        elif provider.quota_status != "free_confirmed":
            decision = "block_unknown_quota"
            reason = "Free quota is unconfirmed; MAX_EXTERNAL_SPEND_USD=0 blocks this route."
        else:
            decision = "allow_confirmed_free"
            reason = None
        result.append(
            RoutePreflight(
                route_id=route_id,
                capability=capability,
                priority=priority,
                provider=provider_name,
                model=model,
                executable=decision == "allow_confirmed_free",
                spend_guard_decision=decision,
                reason=reason,
            )
        )
    return result


def probe_storage(settings: Settings) -> StoragePreflight:
    configured = bool(settings.b2_bucket and settings.b2_key_id and settings.b2_app_key)
    if not configured:
        return StoragePreflight(
            configured=False,
            auth_status="not_configured",
            bucket=settings.b2_bucket,
            object_lock_enabled=None,
            rejected_lifecycle_rule_present=None,
            detail="B2_BUCKET, B2_KEY_ID and B2_APP_KEY are required for a real storage test.",
        )
    try:
        from app.storage import B2ObjectStore

        store = B2ObjectStore(settings)
        lock = store.client.get_object_lock_configuration(Bucket=store.bucket)
        lifecycle = store.client.get_bucket_lifecycle_configuration(Bucket=store.bucket)
        rules = lifecycle.get("Rules", [])
        rejected = any(
            rule.get("Filter", {}).get("Prefix") == "rejected/" or rule.get("Prefix") == "rejected/"
            for rule in rules
        )
        enabled = lock.get("ObjectLockConfiguration", {}).get("ObjectLockEnabled") == "Enabled"
        return StoragePreflight(
            configured=True,
            auth_status="authenticated",
            bucket=store.bucket,
            object_lock_enabled=enabled,
            rejected_lifecycle_rule_present=rejected,
            detail="B2 authentication and configuration read succeeded.",
        )
    except Exception as exc:
        return StoragePreflight(
            configured=True,
            auth_status="failed",
            bucket=settings.b2_bucket,
            object_lock_enabled=None,
            rejected_lifecycle_rule_present=None,
            detail=str(exc),
        )


def _human(report: PreflightReport) -> str:
    lines = [f"Spend cap: ${report.max_external_spend_usd:.2f}"]
    lines.extend(
        f"{item.provider}: configured={item.configured} auth={item.auth_status} quota={item.quota_status}"
        for item in report.providers
    )
    lines.extend(
        f"{item.route_id}: {'EXECUTABLE' if item.executable else 'BLOCKED'} ({item.spend_guard_decision})"
        for item in report.routes
    )
    lines.append(
        f"All required capabilities executable: {report.all_required_capabilities_executable}"
    )
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description="Cost-safe Demoform preflight")
    parser.add_argument("command", choices=("providers", "storage"))
    parser.add_argument("--json", action="store_true", dest="as_json")
    args = parser.parse_args()
    try:
        report = (
            probe_providers(get_settings())
            if args.command == "providers"
            else probe_storage(get_settings())
        )
        if args.as_json:
            print(report.model_dump_json(indent=2))
        elif isinstance(report, PreflightReport):
            print(_human(report))
        else:
            print(
                f"B2: configured={report.configured} auth={report.auth_status} "
                f"object_lock={report.object_lock_enabled} "
                f"rejected_lifecycle={report.rejected_lifecycle_rule_present}\n{report.detail}"
            )
    except Exception as exc:
        print(f"Preflight command failed: {exc}", file=sys.stderr)
        raise SystemExit(2) from exc


if __name__ == "__main__":
    main()
