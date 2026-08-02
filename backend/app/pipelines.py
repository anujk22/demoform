from __future__ import annotations

import hashlib
import json
import math
import subprocess
import tempfile
import threading
import urllib.request
import wave
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Generic, Literal, TypeVar

from genblaze_core import (
    Asset,
    KeyStrategy,
    Modality,
    ObjectLockConfig,
    ObjectStorageSink,
    Pipeline,
    PipelineError,
    SyncProvider,
)
from PIL import Image, ImageDraw
from pydantic import BaseModel
from pydantic import ValidationError as PydanticValidationError

from app.config import Settings
from app.errors import ConflictError, ProviderUnavailableError, SpendGuardError
from app.jobs import JobDatabase
from app.media import media_process_slots, sha256_file
from app.models import (
    AssetCost,
    AssetEvaluation,
    AssetStatus,
    AssetVersion,
    EvaluationOutput,
    ProvenanceRef,
    RoutePreflight,
)
from app.preflight import probe_providers
from app.storage import B2ObjectStore, ObjectStore

Track = Literal["audio", "visual", "background"]
StructuredT = TypeVar("StructuredT", bound=BaseModel)


@dataclass(frozen=True)
class GeneratedAsset:
    versions: tuple[AssetVersion, ...]
    attempt_id: str
    cached_reuse: bool

    @property
    def version(self) -> AssetVersion:
        return next(item for item in self.versions if item.status != AssetStatus.REJECTED)


@dataclass(frozen=True)
class StructuredResult(Generic[StructuredT]):
    value: StructuredT
    provenance: ProvenanceRef
    provider: str
    model: str


@dataclass(frozen=True)
class LiveVisualAttempt:
    route: RoutePreflight
    asset_bytes: bytes
    media_type: str
    duration_s: float | None
    provenance: ProvenanceRef
    evaluation: AssetEvaluation
    reported_cost_usd: float
    run_id: str
    rejected_b2_key: str


class OpenAIChatStepProvider(SyncProvider):  # type: ignore[misc]
    name = "openai-chat"

    def __init__(self, response_model: type[BaseModel], api_key: str) -> None:
        super().__init__()
        self.response_model = response_model
        self.api_key = api_key

    def generate(self, step: Any, config: Any = None) -> Any:
        del config
        from genblaze_openai import chat

        content: list[dict[str, Any]] = [{"type": "text", "text": str(step.prompt)}]
        for item in step.inputs:
            if str(item.media_type).startswith("image/"):
                content.append({"type": "image_url", "image_url": {"url": item.url}})
        response = chat(
            step.model,
            messages=[{"role": "user", "content": content}],
            temperature=0,
            response_format=self.response_model,
            api_key=self.api_key,
            retry_on_rate_limit=False,
        )
        text = response.text or ""
        digest = hashlib.sha256(text.encode()).hexdigest()
        step.assets = [
            Asset(
                url=f"text:{digest}",
                media_type="application/json",
                sha256=digest,
                size_bytes=len(text.encode()),
                metadata={
                    "text": text,
                    "tokens_in": response.tokens_in,
                    "tokens_out": response.tokens_out,
                },
            )
        ]
        step.cost_usd = response.cost_usd
        return step


class DevelopmentFixtureProvider(SyncProvider):  # type: ignore[misc]
    """Cost-free deterministic media provider for local development only.

    Its native Genblaze manifest names this provider explicitly. It must never
    be used to build the final seeded judge workspace.
    """

    name = "demoform-development-fixture"

    def __init__(
        self, ffmpeg_bin: Path, process_slots: threading.BoundedSemaphore
    ) -> None:
        super().__init__()
        self.ffmpeg_bin = str(ffmpeg_bin)
        self.process_slots = process_slots

    def generate(self, step: Any, config: Any = None) -> Any:
        del config
        modality = str(step.modality.value if hasattr(step.modality, "value") else step.modality)
        root = Path(tempfile.mkdtemp(prefix="demoform-genblaze-fixture-"))
        prompt = str(step.prompt or "Demoform development fixture")
        if modality == "image":
            path = root / "asset.png"
            digest = hashlib.sha256(prompt.encode()).hexdigest()
            image = Image.new("RGB", (1920, 1080), f"#{digest[:6]}")
            draw = ImageDraw.Draw(image)
            draw.rectangle((110, 110, 1810, 970), outline="#f4f4f5", width=4)
            draw.text((150, 150), "DEVELOPMENT FIXTURE", fill="#f4f4f5")
            draw.text((150, 220), prompt[:180], fill="#f4f4f5")
            image.save(path)
            media_type = "image/png"
            duration = None
        elif modality == "audio":
            path = root / "asset.wav"
            duration = min(20.0, max(3.0, len(prompt.split()) / 2.4))
            rate = 24_000
            frames = bytearray()
            for index in range(int(duration * rate)):
                envelope = min(
                    1.0, index / (rate * 0.05), (duration * rate - index) / (rate * 0.05)
                )
                value = int(2200 * envelope * math.sin(2 * math.pi * 220 * index / rate))
                frames.extend(value.to_bytes(2, "little", signed=True))
            with wave.open(str(path), "wb") as handle:
                handle.setnchannels(1)
                handle.setsampwidth(2)
                handle.setframerate(rate)
                handle.writeframes(bytes(frames))
            media_type = "audio/wav"
        elif modality == "text":
            path = root / "asset.json"
            path.write_text(str(step.metadata.get("fixture_response", prompt)), encoding="utf-8")
            media_type = "application/json"
            duration = None
        elif modality == "video":
            path = root / "asset.mp4"
            with self.process_slots:
                result = subprocess.run(
                    [
                        self.ffmpeg_bin,
                        "-y",
                        "-f",
                        "lavfi",
                        "-i",
                        "testsrc2=size=1920x1080:rate=30",
                        "-t",
                        "6",
                        "-c:v",
                        "libx264",
                        "-pix_fmt",
                        "yuv420p",
                        str(path),
                    ],
                    capture_output=True,
                    text=True,
                    check=False,
                )
            if result.returncode != 0:
                raise ProviderUnavailableError(
                    f"fixture video render failed: {result.stderr[-1000:]}"
                )
            media_type = "video/mp4"
            duration = 6.0
        else:
            raise ProviderUnavailableError(f"unsupported development fixture modality: {modality}")
        digest = sha256_file(path)
        step.assets.append(
            Asset(
                url=path.as_uri(),
                media_type=media_type,
                sha256=digest,
                size_bytes=path.stat().st_size,
                duration=duration,
                width=1920 if modality == "image" else None,
                height=1080 if modality == "image" else None,
                metadata={"development_fixture": True},
            )
        )
        return step


class UserUploadProvider(SyncProvider):  # type: ignore[misc]
    name = "demoform-user-upload"

    def __init__(self, path: Path) -> None:
        super().__init__()
        self.path = path

    def generate(self, step: Any, config: Any = None) -> Any:
        del config
        digest = sha256_file(self.path)
        step.assets.append(
            Asset(
                url=self.path.as_uri(),
                media_type="video/mp4",
                sha256=digest,
                size_bytes=self.path.stat().st_size,
                metadata={"user_supplied": True},
            )
        )
        return step


class PipelineRunner:
    def __init__(self, settings: Settings, storage: ObjectStore, jobs: JobDatabase) -> None:
        self.settings = settings
        self.storage = storage
        self.jobs = jobs
        self._media_process_slots = media_process_slots(settings.ffmpeg_concurrency)

    @staticmethod
    def _cache_prefix(
        capability: str, prompt: str, parameters: dict[str, Any]
    ) -> str:
        request_hash = hashlib.sha256(
            json.dumps(
                {"capability": capability, "prompt": prompt, "parameters": parameters},
                sort_keys=True,
                separators=(",", ":"),
            ).encode()
        ).hexdigest()
        return f"cache/global/{request_hash}/"

    @staticmethod
    def _cache_object_key(
        prefix: str,
        *,
        capability: str,
        provider: str,
        model: str | None,
        prompt: str,
        parameters: dict[str, Any],
    ) -> str:
        digest = hashlib.sha256(
            json.dumps(
                {
                    "capability": capability,
                    "provider": provider,
                    "model": model,
                    "prompt": prompt,
                    "parameters": parameters,
                },
                sort_keys=True,
                separators=(",", ":"),
            ).encode()
        ).hexdigest()
        return f"{prefix}{digest}.json"

    @staticmethod
    def _provenance_ref(result: Any, key: str, data: bytes) -> ProvenanceRef:
        return ProvenanceRef(
            manifest_b2_key=key,
            manifest_sha256=hashlib.sha256(data).hexdigest(),
            canonical_hash=result.manifest.canonical_hash,
            native_manifest_uri=result.manifest.manifest_uri,
            pipeline_run_id=result.run.run_id,
            step_id=result.run.steps[-1].step_id,
            parent_run_id=result.run.parent_run_id,
        )

    def _failed_pipeline_provenance(self, exc: Exception, project_id: str) -> ProvenanceRef | None:
        if not isinstance(exc, PipelineError) or exc.result is None:
            return None
        result = exc.result
        data = result.manifest.model_dump_json(indent=2).encode()
        key = f"projects/{project_id}/provenance/{result.run.run_id}.json"
        self.storage.put_bytes(
            key,
            data,
            content_type="application/json",
            immutable=True,
            retention_days=self.settings.b2_provenance_retention_days,
        )
        return self._provenance_ref(result, key, data)

    def _sink(self, project_id: str) -> ObjectStorageSink | None:
        if self.settings.use_local_storage:
            return None
        from genblaze_s3 import S3StorageBackend

        backend = S3StorageBackend.for_backblaze(
            self.settings.b2_bucket,
            region=self.settings.b2_region,
            key_id=self.settings.b2_key_id,
            app_key=self.settings.b2_app_key,
            auto_lifecycle=False,
            preflight=True,
        )
        return ObjectStorageSink(
            backend,
            prefix=f"projects/{project_id}/provenance",
            key_strategy=KeyStrategy.HIERARCHICAL,
            manifest_lock=ObjectLockConfig(
                retain_until=datetime.now(UTC) + timedelta(days=30), mode="GOVERNANCE"
            ),
        )

    def _allowed_route(self, capability: str) -> RoutePreflight | None:
        candidates = self._allowed_routes(capability)
        return candidates[0] if candidates else None

    def _allowed_routes(self, capability: str) -> list[RoutePreflight]:
        if not self.settings.external_provider_calls_enabled:
            return []
        report = probe_providers(self.settings)
        return sorted(
            (
                route
                for route in report.routes
                if route.capability == capability and route.executable
            ),
            key=lambda route: route.priority,
        )

    def structured_json(
        self,
        *,
        job_id: str,
        project_id: str,
        scene_id: str | None,
        capability: Literal["analysis", "evaluation", "comment_routing"],
        prompt: str,
        response_model: type[StructuredT],
        image_keys: list[str] | None = None,
    ) -> StructuredResult[StructuredT]:
        route = self._allowed_route(capability)
        if route is None:
            raise SpendGuardError(
                f"no {capability} route has confirmed free quota under MAX_EXTERNAL_SPEND_USD=0"
            )
        if route.provider == "openai":
            if self.settings.openai_api_key is None:
                raise ProviderUnavailableError("OPENAI_API_KEY is not configured")
            provider: Any = OpenAIChatStepProvider(
                response_model, self.settings.openai_api_key.get_secret_value()
            )
            params = None
        elif route.provider == "nvidia":
            from genblaze_nvidia import NvidiaChatProvider

            provider = NvidiaChatProvider(
                api_key=(
                    self.settings.nvidia_api_key.get_secret_value()
                    if self.settings.nvidia_api_key
                    else None
                )
            )
            params = {"temperature": 0, "response_format": response_model}
        else:
            raise ProviderUnavailableError(f"unsupported structured route: {route.route_id}")
        external_inputs = []
        for key in image_keys or []:
            data, info = self.storage.get_bytes(key)
            external_inputs.append(
                Asset(
                    url=self.storage.presign_get(key, self.settings.b2_presigned_url_ttl_seconds),
                    media_type=info.content_type,
                    sha256=hashlib.sha256(data).hexdigest(),
                    size_bytes=len(data),
                )
            )
        current_prompt = prompt
        last_error: Exception | None = None
        for parse_attempt in range(2):
            result = (
                Pipeline(
                    f"demoform-{capability}",
                    tenant_id=project_id,
                    project_id=project_id,
                    preflight=True,
                )
                .step(
                    provider,
                    model=route.model,
                    prompt=current_prompt,
                    modality=Modality.TEXT,
                    external_inputs=external_inputs,
                    params=params,
                    metadata={"scene_id": scene_id, "capability": capability},
                )
                .run(raise_on_failure=True, progress=False, max_retries=0, timeout=120)
            )
            text = str(result.run.steps[-1].assets[0].metadata.get("text", ""))
            data = result.manifest.model_dump_json(indent=2).encode()
            provenance_key = f"projects/{project_id}/provenance/{result.run.run_id}.json"
            self.storage.put_bytes(
                provenance_key,
                data,
                content_type="application/json",
                immutable=True,
                retention_days=self.settings.b2_provenance_retention_days,
            )
            reported_cost = float(result.run.steps[-1].cost_usd or 0)
            self.jobs.record_provider_attempt(
                job_id=job_id,
                project_id=project_id,
                scene_id=scene_id,
                track=capability,
                provider=route.provider,
                model=route.model,
                status="succeeded" if parse_attempt == 0 else "parse_retry_succeeded",
                free_quota_confirmed=True,
                reported_cost_usd=reported_cost,
            )
            try:
                parsed = response_model.model_validate_json(text)
            except PydanticValidationError as exc:
                last_error = exc
                current_prompt = (
                    f"{prompt}\n\nYour prior response failed schema validation: {exc}. "
                    "Return corrected JSON only."
                )
                continue
            return StructuredResult(
                value=parsed,
                provenance=self._provenance_ref(result, provenance_key, data),
                provider=route.provider,
                model=route.model,
            )
        raise ProviderUnavailableError(
            f"{capability} returned invalid structured JSON: {last_error}"
        )

    def _provider(self, route: RoutePreflight) -> Any:
        if route.provider == "elevenlabs":
            from genblaze_elevenlabs import ElevenLabsTTSProvider

            if self.settings.elevenlabs_api_key is None:
                raise ProviderUnavailableError("ELEVENLABS_API_KEY is not configured")
            return ElevenLabsTTSProvider(
                api_key=self.settings.elevenlabs_api_key.get_secret_value()
            )
        if route.provider == "replicate":
            from genblaze_replicate import ReplicateProvider

            if self.settings.replicate_api_token is None:
                raise ProviderUnavailableError("REPLICATE_API_TOKEN is not configured")
            return ReplicateProvider(api_token=self.settings.replicate_api_token.get_secret_value())
        if route.provider == "luma":
            from genblaze_luma import LumaProvider

            if self.settings.luma_api_key is None:
                raise ProviderUnavailableError("LUMA_API_KEY is not configured")
            return LumaProvider(auth_token=self.settings.luma_api_key.get_secret_value())
        if route.provider == "nvidia":
            from genblaze_nvidia import (
                NvidiaAudioProvider,
                NvidiaImageProvider,
                NvidiaVideoProvider,
            )

            if self.settings.nvidia_api_key is None:
                raise ProviderUnavailableError("NVIDIA_API_KEY is not configured")
            provider_type = {
                "tts": NvidiaAudioProvider,
                "image": NvidiaImageProvider,
                "video": NvidiaVideoProvider,
            }[route.capability]
            return provider_type(api_key=self.settings.nvidia_api_key.get_secret_value())
        if route.provider == "openai":
            from genblaze_openai import DalleProvider, OpenAITTSProvider

            if self.settings.openai_api_key is None:
                raise ProviderUnavailableError("OPENAI_API_KEY is not configured")
            api_key = self.settings.openai_api_key.get_secret_value()
            return (
                OpenAITTSProvider(api_key=api_key)
                if route.capability == "tts"
                else DalleProvider(api_key=api_key)
            )
        raise ProviderUnavailableError(f"unsupported provider route: {route.route_id}")

    def generate(
        self,
        *,
        job_id: str,
        project_id: str,
        scene_id: str,
        track: Track,
        prompt: str,
        version: int,
        voice: str | None = None,
        development_fixture_allowed: bool = True,
        capability_override: Literal["tts", "image", "video"] | None = None,
    ) -> GeneratedAsset:
        capability = capability_override or ("tts" if track == "audio" else "image")
        prompt_hash = hashlib.sha256(prompt.encode("utf-8")).hexdigest()
        logical_parameters = {"voice": voice} if voice else {}
        cache_prefix = self._cache_prefix(capability, prompt, logical_parameters)
        cache_candidates = (
            self.storage.list(cache_prefix)
            if self.settings.effective_runtime_mode == "demo"
            else []
        )
        if cache_candidates:
            cached_items: list[tuple[str, AssetVersion]] = []
            for item in cache_candidates:
                payload, _ = self.storage.get_bytes(item.key)
                cached_items.append((item.key, AssetVersion.model_validate_json(payload)))
            cache_object, cached = sorted(
                cached_items,
                key=lambda item: item[1].provider == DevelopmentFixtureProvider.name,
            )[0]
            cached_bytes, cached_info = self.storage.get_bytes(cached.b2_key)
            extension = Path(cached.b2_key).suffix
            target_key = (
                f"projects/{project_id}/scenes/{scene_id}/{track}/"
                f"v{version}-{cached.content_sha256[:24]}{extension}"
            )
            self.storage.put_bytes(
                target_key,
                cached_bytes,
                content_type=cached_info.content_type,
                immutable=True,
            )
            reused = cached.model_copy(
                update={"v": version, "b2_key": target_key, "created_at": datetime.now(UTC)}
            )
            attempt_id = self.jobs.record_provider_attempt(
                job_id=job_id,
                project_id=project_id,
                scene_id=scene_id,
                track=track,
                provider=cached.provider,
                model=cached.model,
                status="cache_hit",
                free_quota_confirmed=True,
                reported_cost_usd=0,
                cache_reuse=True,
                detail=f"Resolved deterministic cache object {cache_object}.",
            )
            return GeneratedAsset((reused,), attempt_id, True)

        route = self._allowed_route(capability)
        if route is None:
            if not development_fixture_allowed or not self.settings.fixture_fallback_enabled:
                raise SpendGuardError(
                    f"no {capability} route has confirmed free quota under MAX_EXTERNAL_SPEND_USD=0"
                )
            provider: Any = DevelopmentFixtureProvider(
                self.settings.ffmpeg_bin, self._media_process_slots
            )
            model = "deterministic-local-v1"
            provider_name = provider.name
            free = True
        else:
            if capability == "tts":
                return self._generate_live_tts_with_fallback(
                    job_id=job_id,
                    project_id=project_id,
                    scene_id=scene_id,
                    prompt=prompt,
                    version=version,
                    voice=voice or "narrator_a",
                    cache_object=cache_prefix,
                    prompt_hash=prompt_hash,
                )
            if capability in {"image", "video"}:
                visual_capability: Literal["image", "video"] = (
                    "image" if capability == "image" else "video"
                )
                return self._generate_live_visual_with_retries(
                    job_id=job_id,
                    project_id=project_id,
                    scene_id=scene_id,
                    track=track,
                    prompt=prompt,
                    version=version,
                    capability=visual_capability,
                    cache_object=cache_prefix,
                    prompt_hash=prompt_hash,
                )
            provider = self._provider(route)
            model = route.model
            provider_name = route.provider
            free = True
        pipeline = Pipeline(
            f"demoform-{track}", tenant_id=project_id, project_id=project_id, preflight=True
        ).step(
            provider,
            model=model,
            prompt=prompt,
            modality={"tts": Modality.AUDIO, "image": Modality.IMAGE, "video": Modality.VIDEO}[
                capability
            ],
            metadata={"scene_id": scene_id, "track": track, "voice": voice},
            params={"voice": voice} if voice else None,
        )
        result = pipeline.run(
            sink=self._sink(project_id),
            raise_on_failure=True,
            progress=False,
            timeout=600,
            max_retries=0,
        )
        asset = result.run.steps[-1].assets[0]
        asset_bytes = self._asset_bytes(asset.url)
        extension = self._extension(asset.media_type)
        asset_id = hashlib.sha256(asset_bytes).hexdigest()[:24]
        accepted_key = (
            f"projects/{project_id}/scenes/{scene_id}/{track}/v{version}-{asset_id}{extension}"
        )
        self.storage.put_bytes(
            accepted_key,
            asset_bytes,
            content_type=asset.media_type,
            immutable=True,
        )
        provenance_bytes = result.manifest.model_dump_json(indent=2).encode("utf-8")
        provenance_key = f"projects/{project_id}/provenance/{result.run.run_id}.json"
        self.storage.put_bytes(
            provenance_key,
            provenance_bytes,
            content_type="application/json",
            immutable=True,
            retention_days=30,
        )
        provenance = self._provenance_ref(result, provenance_key, provenance_bytes)
        if capability == "tts":
            evaluator = None
        elif isinstance(provider, DevelopmentFixtureProvider):
            evaluator = self._development_evaluation(
                project_id=project_id,
                scene_id=scene_id,
                prompt=prompt,
                asset_key=accepted_key,
            )
        else:
            evaluator = self._live_evaluation(
                job_id=job_id,
                project_id=project_id,
                scene_id=scene_id,
                prompt=prompt,
                asset_key=accepted_key,
                media_type=asset.media_type,
            )
        reported_cost = float(result.run.steps[-1].cost_usd or 0)
        version_model = AssetVersion(
            v=version,
            b2_key=accepted_key,
            content_sha256=hashlib.sha256(asset_bytes).hexdigest(),
            provenance=provenance,
            provider=provider_name,
            model=model,
            prompt_hash=prompt_hash,
            status=(
                AssetStatus.ACCEPTED
                if evaluator is None or evaluator.score >= 70
                else AssetStatus.ACCEPTED_LOW_CONFIDENCE
            ),
            duration_s=asset.duration,
            voice=voice,
            eval=evaluator,
            cost=AssetCost(amount_usd=reported_cost, source="free_quota" if free else "unknown"),
        )
        attempt_id = self.jobs.record_provider_attempt(
            job_id=job_id,
            project_id=project_id,
            scene_id=scene_id,
            track=track,
            provider=provider_name,
            model=model,
            status="succeeded",
            free_quota_confirmed=free,
            reported_cost_usd=reported_cost,
        )
        cache_object = self._cache_object_key(
            cache_prefix,
            capability=capability,
            provider=provider_name,
            model=model,
            prompt=prompt,
            parameters=logical_parameters,
        )
        if self.storage.head(cache_object) is None:
            try:
                self.storage.put_bytes(
                    cache_object,
                    version_model.model_dump_json(indent=2).encode(),
                    content_type="application/json",
                    immutable=True,
                )
            except ConflictError:
                pass
        return GeneratedAsset((version_model,), attempt_id, False)

    def _generate_live_tts_with_fallback(
        self,
        *,
        job_id: str,
        project_id: str,
        scene_id: str,
        prompt: str,
        version: int,
        voice: str,
        cache_object: str,
        prompt_hash: str,
    ) -> GeneratedAsset:
        routes = self._allowed_routes("tts")
        if not routes:
            raise SpendGuardError("no confirmed-free TTS route")
        sequence = [routes[0], routes[0]]
        if len(routes) > 1:
            sequence.append(routes[1])
        last_error: Exception | None = None
        for route in sequence:
            try:
                return self._run_live_tts_attempt(
                    route=route,
                    job_id=job_id,
                    project_id=project_id,
                    scene_id=scene_id,
                    prompt=prompt,
                    version=version,
                    voice=voice,
                    cache_object=cache_object,
                    prompt_hash=prompt_hash,
                )
            except Exception as exc:
                last_error = exc
                failed = self._failed_pipeline_provenance(exc, project_id)
                self.jobs.record_provider_attempt(
                    job_id=job_id,
                    project_id=project_id,
                    scene_id=scene_id,
                    track="audio",
                    provider=route.provider,
                    model=route.model,
                    status="provider_error",
                    free_quota_confirmed=True,
                    detail=(f"{exc}; provenance={failed.manifest_b2_key}" if failed else str(exc)),
                )
        raise ProviderUnavailableError(f"all TTS routes failed: {last_error}")

    def generate_elevenlabs_tts_proof(
        self,
        *,
        job_id: str,
        project_id: str,
        scene_id: str,
        prompt: str,
    ) -> GeneratedAsset:
        route = next(
            (item for item in self._allowed_routes("tts") if item.provider == "elevenlabs"),
            None,
        )
        if route is None:
            raise SpendGuardError("ElevenLabs TTS is not confirmed free and executable")
        return self._run_live_tts_attempt(
            route=route,
            job_id=job_id,
            project_id=project_id,
            scene_id=scene_id,
            prompt=prompt,
            version=1,
            voice="narrator_a",
            cache_object=None,
            prompt_hash=hashlib.sha256(prompt.encode("utf-8")).hexdigest(),
        )

    def _run_live_tts_attempt(
        self,
        *,
        route: RoutePreflight,
        job_id: str,
        project_id: str,
        scene_id: str,
        prompt: str,
        version: int,
        voice: str,
        cache_object: str | None,
        prompt_hash: str,
    ) -> GeneratedAsset:
        params = self._tts_params(route, voice)
        result = (
            Pipeline(
                "demoform-audio",
                tenant_id=project_id,
                project_id=project_id,
                preflight=True,
            )
            .step(
                self._provider(route),
                model=route.model,
                prompt=prompt,
                modality=Modality.AUDIO,
                params=params,
                metadata={"scene_id": scene_id, "track": "audio", "voice": voice},
            )
            .run(
                sink=self._sink(project_id),
                raise_on_failure=True,
                progress=False,
                timeout=300,
                max_retries=0,
            )
        )
        asset = result.run.steps[-1].assets[0]
        data = self._asset_bytes(asset.url)
        digest = hashlib.sha256(data).hexdigest()
        key = (
            f"projects/{project_id}/scenes/{scene_id}/audio/"
            f"v{version}-{digest[:24]}{self._extension(asset.media_type)}"
        )
        self.storage.put_bytes(key, data, content_type=asset.media_type, immutable=True)
        provenance_data = result.manifest.model_dump_json(indent=2).encode()
        provenance_key = f"projects/{project_id}/provenance/{result.run.run_id}.json"
        self.storage.put_bytes(
            provenance_key,
            provenance_data,
            content_type="application/json",
            immutable=True,
            retention_days=self.settings.b2_provenance_retention_days,
        )
        cost = float(result.run.steps[-1].cost_usd or 0)
        attempt_id = self.jobs.record_provider_attempt(
            job_id=job_id,
            project_id=project_id,
            scene_id=scene_id,
            track="audio",
            provider=route.provider,
            model=route.model,
            status="succeeded",
            free_quota_confirmed=True,
            reported_cost_usd=cost,
        )
        version_model = AssetVersion(
            v=version,
            b2_key=key,
            content_sha256=digest,
            provenance=self._provenance_ref(result, provenance_key, provenance_data),
            provider=route.provider,
            model=route.model,
            prompt_hash=prompt_hash,
            status=AssetStatus.ACCEPTED,
            duration_s=asset.duration,
            voice=voice,
            cost=AssetCost(amount_usd=cost, source="free_quota"),
        )
        if cache_object is not None:
            cache_object = self._cache_object_key(
                cache_object,
                capability="tts",
                provider=route.provider,
                model=route.model,
                prompt=prompt,
                parameters=params,
            )
        if cache_object is not None and self.storage.head(cache_object) is None:
            try:
                self.storage.put_bytes(
                    cache_object,
                    version_model.model_dump_json(indent=2).encode(),
                    content_type="application/json",
                    immutable=True,
                )
            except ConflictError:
                pass
        return GeneratedAsset((version_model,), attempt_id, False)

    def _tts_params(self, route: RoutePreflight, voice: str) -> dict[str, Any]:
        if route.provider == "elevenlabs":
            voice_id = getattr(self.settings, f"elevenlabs_voice_{voice}", None)
            if not voice_id:
                raise ProviderUnavailableError(
                    f"ELEVENLABS_VOICE_{voice.upper()} is required for the selected preset"
                )
            return {"voice_id": voice_id}
        if route.provider == "openai":
            mapping = {
                "narrator_a": "alloy",
                "narrator_b": "coral",
                "narrator_c": "nova",
                "narrator_d": "sage",
                "narrator_e": "verse",
            }
            return {"voice": mapping.get(voice, "alloy")}
        return {"voice": voice}

    def _generate_live_visual_with_retries(
        self,
        *,
        job_id: str,
        project_id: str,
        scene_id: str,
        track: Track,
        prompt: str,
        version: int,
        capability: Literal["image", "video"],
        cache_object: str,
        prompt_hash: str,
    ) -> GeneratedAsset:
        routes = self._allowed_routes(capability)
        if not routes:
            raise SpendGuardError(f"no confirmed-free {capability} route")
        sequence = [routes[0], routes[0]]
        if len(routes) > 1:
            sequence.append(routes[1])
        attempts: list[LiveVisualAttempt] = []
        ledger_ids: dict[str, str] = {}
        feedback: list[str] = []
        last_error: Exception | None = None
        for number, route in enumerate(sequence, 1):
            steered = prompt
            if feedback:
                steered += "\nPrior evaluation feedback: " + "; ".join(feedback)
            try:
                attempt = self._run_live_visual_attempt(
                    job_id=job_id,
                    project_id=project_id,
                    scene_id=scene_id,
                    track=track,
                    prompt=steered,
                    capability=capability,
                    route=route,
                    attempt_number=number,
                )
                attempts.append(attempt)
                feedback = attempt.evaluation.reasons
                status = "succeeded" if attempt.evaluation.score >= 70 else "eval_rejected"
                ledger_ids[attempt.run_id] = self.jobs.record_provider_attempt(
                    job_id=job_id,
                    project_id=project_id,
                    scene_id=scene_id,
                    track=track,
                    provider=route.provider,
                    model=route.model,
                    status=status,
                    free_quota_confirmed=True,
                    reported_cost_usd=attempt.reported_cost_usd,
                    detail="; ".join(attempt.evaluation.reasons),
                )
                if attempt.evaluation.score >= 70:
                    return self._accept_live_visual(
                        attempt=attempt,
                        attempts=attempts,
                        project_id=project_id,
                        scene_id=scene_id,
                        track=track,
                        version=version,
                        capability=capability,
                        prompt=prompt,
                        prompt_hash=prompt_hash,
                        cache_object=cache_object,
                        low_confidence=False,
                        attempt_id=ledger_ids[attempt.run_id],
                    )
            except Exception as exc:
                last_error = exc
                failed = self._failed_pipeline_provenance(exc, project_id)
                self.jobs.record_provider_attempt(
                    job_id=job_id,
                    project_id=project_id,
                    scene_id=scene_id,
                    track=track,
                    provider=route.provider,
                    model=route.model,
                    status="provider_error",
                    free_quota_confirmed=True,
                    detail=(f"{exc}; provenance={failed.manifest_b2_key}" if failed else str(exc)),
                )
        if not attempts:
            raise ProviderUnavailableError(f"all generation attempts failed: {last_error}")
        best = max(attempts, key=lambda item: item.evaluation.score)
        return self._accept_live_visual(
            attempt=best,
            attempts=attempts,
            project_id=project_id,
            scene_id=scene_id,
            track=track,
            version=version,
            capability=capability,
            prompt=prompt,
            prompt_hash=prompt_hash,
            cache_object=cache_object,
            low_confidence=True,
            attempt_id=ledger_ids[best.run_id],
        )

    def _run_live_visual_attempt(
        self,
        *,
        job_id: str,
        project_id: str,
        scene_id: str,
        track: Track,
        prompt: str,
        capability: Literal["image", "video"],
        route: RoutePreflight,
        attempt_number: int,
    ) -> LiveVisualAttempt:
        result = (
            Pipeline(
                f"demoform-{track}-attempt-{attempt_number}",
                tenant_id=project_id,
                project_id=project_id,
                preflight=True,
            )
            .step(
                self._provider(route),
                model=route.model,
                prompt=prompt,
                modality=Modality.IMAGE if capability == "image" else Modality.VIDEO,
                metadata={"scene_id": scene_id, "track": track, "attempt": attempt_number},
            )
            .run(
                sink=self._sink(project_id),
                raise_on_failure=True,
                progress=False,
                timeout=600,
                max_retries=0,
            )
        )
        asset = result.run.steps[-1].assets[0]
        asset_bytes = self._asset_bytes(asset.url)
        extension = self._extension(asset.media_type)
        # NOTE(prd): rejected/ is bucket-rooted because B2 Lifecycle Rules are
        # prefix-only and a single safe rule must cover every project's failures.
        rejected_key = f"rejected/{project_id}/{scene_id}/{result.run.run_id}{extension}"
        self.storage.put_bytes(
            rejected_key,
            asset_bytes,
            content_type=asset.media_type,
            immutable=True,
        )
        provenance_bytes = result.manifest.model_dump_json(indent=2).encode()
        provenance_key = f"projects/{project_id}/provenance/{result.run.run_id}.json"
        self.storage.put_bytes(
            provenance_key,
            provenance_bytes,
            content_type="application/json",
            immutable=True,
            retention_days=self.settings.b2_provenance_retention_days,
        )
        evaluation = self._live_evaluation(
            job_id=job_id,
            project_id=project_id,
            scene_id=scene_id,
            prompt=prompt,
            asset_key=rejected_key,
            media_type=asset.media_type,
        )
        return LiveVisualAttempt(
            route=route,
            asset_bytes=asset_bytes,
            media_type=asset.media_type,
            duration_s=asset.duration,
            provenance=self._provenance_ref(result, provenance_key, provenance_bytes),
            evaluation=evaluation,
            reported_cost_usd=float(result.run.steps[-1].cost_usd or 0),
            run_id=result.run.run_id,
            rejected_b2_key=rejected_key,
        )

    def _accept_live_visual(
        self,
        *,
        attempt: LiveVisualAttempt,
        attempts: list[LiveVisualAttempt],
        project_id: str,
        scene_id: str,
        track: Track,
        version: int,
        capability: Literal["image", "video"],
        prompt: str,
        prompt_hash: str,
        cache_object: str,
        low_confidence: bool,
        attempt_id: str,
    ) -> GeneratedAsset:
        digest = hashlib.sha256(attempt.asset_bytes).hexdigest()
        extension = self._extension(attempt.media_type)
        selected_index = attempts.index(attempt)
        selected_version = version + selected_index
        key = (
            f"projects/{project_id}/scenes/{scene_id}/{track}/"
            f"v{selected_version}-{digest[:24]}{extension}"
        )
        self.storage.put_bytes(
            key,
            attempt.asset_bytes,
            content_type=attempt.media_type,
            immutable=True,
        )
        versions: list[AssetVersion] = []
        for offset, generated_attempt in enumerate(attempts):
            if generated_attempt is attempt:
                continue
            versions.append(
                AssetVersion(
                    v=version + offset,
                    b2_key=generated_attempt.rejected_b2_key,
                    content_sha256=hashlib.sha256(generated_attempt.asset_bytes).hexdigest(),
                    provenance=generated_attempt.provenance,
                    provider=generated_attempt.route.provider,
                    model=generated_attempt.route.model,
                    prompt_hash=prompt_hash,
                    status=AssetStatus.REJECTED,
                    duration_s=generated_attempt.duration_s,
                    eval=generated_attempt.evaluation,
                    cost=AssetCost(
                        amount_usd=generated_attempt.reported_cost_usd,
                        source="free_quota",
                    ),
                )
            )
        version_model = AssetVersion(
            v=selected_version,
            b2_key=key,
            content_sha256=digest,
            provenance=attempt.provenance,
            provider=attempt.route.provider,
            model=attempt.route.model,
            prompt_hash=prompt_hash,
            status=(
                AssetStatus.ACCEPTED_LOW_CONFIDENCE if low_confidence else AssetStatus.ACCEPTED
            ),
            duration_s=attempt.duration_s,
            eval=attempt.evaluation,
            cost=AssetCost(
                amount_usd=attempt.reported_cost_usd,
                source="free_quota",
            ),
        )
        cache_object = self._cache_object_key(
            cache_object,
            capability=capability,
            provider=attempt.route.provider,
            model=attempt.route.model,
            prompt=prompt,
            parameters={},
        )
        if self.storage.head(cache_object) is None:
            try:
                self.storage.put_bytes(
                    cache_object,
                    version_model.model_dump_json(indent=2).encode(),
                    content_type="application/json",
                    immutable=True,
                )
            except ConflictError:
                pass
        versions.append(version_model)
        versions.sort(key=lambda item: item.v)
        return GeneratedAsset(tuple(versions), attempt_id, False)

    def _live_evaluation(
        self,
        *,
        job_id: str,
        project_id: str,
        scene_id: str,
        prompt: str,
        asset_key: str,
        media_type: str,
    ) -> AssetEvaluation:
        signed = self.storage.presign_get(asset_key, self.settings.b2_presigned_url_ttl_seconds)
        image_keys = self._evaluation_image_keys(
            project_id=project_id,
            scene_id=scene_id,
            asset_key=asset_key,
            media_type=media_type,
        )
        result = self.structured_json(
            job_id=job_id,
            project_id=project_id,
            scene_id=scene_id,
            capability="evaluation",
            prompt=(
                "Score this generated scene asset from 0-100 against the scene intent. "
                "Return JSON with integer score and concrete reasons. Temperature is zero.\n"
                f"Intent: {prompt}\nAsset URL: {signed}"
            ),
            response_model=EvaluationOutput,
            image_keys=image_keys,
        )
        return AssetEvaluation(
            score=result.value.score,
            reasons=result.value.reasons,
            evaluator_provenance=result.provenance,
        )

    def _evaluation_image_keys(
        self,
        *,
        project_id: str,
        scene_id: str,
        asset_key: str,
        media_type: str,
    ) -> list[str] | None:
        if media_type.startswith("image/"):
            return [asset_key]
        if not media_type.startswith("video/"):
            return None
        video, _ = self.storage.get_bytes(asset_key)
        video_sha = hashlib.sha256(video).hexdigest()
        keys: list[str] = []
        with tempfile.TemporaryDirectory(prefix="demoform-eval-frames-") as raw_dir:
            root = Path(raw_dir)
            source = root / "asset.mp4"
            source.write_bytes(video)
            pattern = root / "frame_%02d.jpg"
            with self._media_process_slots:
                completed = subprocess.run(
                    [
                        str(self.settings.ffmpeg_bin),
                        "-hide_banner",
                        "-loglevel",
                        "error",
                        "-i",
                        str(source),
                        "-vf",
                        "fps=1/2,scale=1280:-2",
                        "-frames:v",
                        "3",
                        str(pattern),
                    ],
                    capture_output=True,
                    text=True,
                    check=False,
                )
            if completed.returncode != 0:
                raise ProviderUnavailableError(
                    f"failed to extract b-roll evaluation frames: {completed.stderr.strip()}"
                )
            for index, frame in enumerate(sorted(root.glob("frame_*.jpg")), 1):
                key = f"projects/{project_id}/eval_frames/{scene_id}/{video_sha}-{index}.jpg"
                if self.storage.head(key) is None:
                    try:
                        self.storage.put_bytes(
                            key,
                            frame.read_bytes(),
                            content_type="image/jpeg",
                            immutable=True,
                        )
                    except ConflictError:
                        pass
                keys.append(key)
        if not keys:
            raise ProviderUnavailableError("b-roll evaluation produced no representative frames")
        return keys

    def development_text_provenance(
        self, *, project_id: str, scene_id: str, purpose: str, payload: dict[str, Any]
    ) -> ProvenanceRef:
        if not self.settings.fixture_fallback_enabled:
            raise SpendGuardError(f"no confirmed-free live {purpose} route is configured")
        encoded = json.dumps(payload, sort_keys=True)
        result = (
            Pipeline(
                f"demoform-development-{purpose}",
                tenant_id=project_id,
                project_id=project_id,
                preflight=False,
            )
            .step(
                DevelopmentFixtureProvider(
                    self.settings.ffmpeg_bin, self._media_process_slots
                ),
                model="deterministic-local-v1",
                prompt=encoded,
                modality=Modality.TEXT,
                metadata={
                    "scene_id": scene_id,
                    "development_fixture": True,
                    "fixture_response": encoded,
                },
            )
            .run(raise_on_failure=True, progress=False, max_retries=0)
        )
        data = result.manifest.model_dump_json(indent=2).encode()
        key = f"projects/{project_id}/provenance/{result.run.run_id}.json"
        self.storage.put_bytes(
            key,
            data,
            content_type="application/json",
            immutable=True,
            retention_days=30,
        )
        return self._provenance_ref(result, key, data)

    def ingest_user_upload(
        self,
        *,
        project_id: str,
        scene_id: str,
        path: Path,
        b2_key: str,
        duration_s: float,
    ) -> AssetVersion:
        result = (
            Pipeline(
                "demoform-user-upload-ingest",
                tenant_id=project_id,
                project_id=project_id,
                preflight=False,
            )
            .step(
                UserUploadProvider(path),
                model="user-supplied-media-v1",
                prompt="User supplied clip; no media generation performed.",
                modality=Modality.VIDEO,
                metadata={"scene_id": scene_id, "user_supplied": True},
            )
            .run(raise_on_failure=True, progress=False, max_retries=0)
        )
        data = result.manifest.model_dump_json(indent=2).encode()
        provenance_key = f"projects/{project_id}/provenance/{result.run.run_id}.json"
        self.storage.put_bytes(
            provenance_key,
            data,
            content_type="application/json",
            immutable=True,
            retention_days=30,
        )
        digest = sha256_file(path)
        return AssetVersion(
            v=1,
            b2_key=b2_key,
            content_sha256=digest,
            provenance=self._provenance_ref(result, provenance_key, data),
            provider="user_upload",
            model="user-supplied-media-v1",
            status=AssetStatus.ACCEPTED,
            duration_s=duration_s,
            cost=AssetCost(amount_usd=0, source="unknown"),
        )

    def _development_evaluation(
        self, *, project_id: str, scene_id: str, prompt: str, asset_key: str
    ) -> AssetEvaluation:
        score_payload = json.dumps(
            {
                "score": 85,
                "reasons": ["Deterministic development fixture validation only."],
                "asset": asset_key,
                "intent": prompt,
            },
            sort_keys=True,
        )
        result = (
            Pipeline(
                "demoform-development-eval",
                tenant_id=project_id,
                project_id=project_id,
                preflight=False,
            )
            .step(
                DevelopmentFixtureProvider(
                    self.settings.ffmpeg_bin, self._media_process_slots
                ),
                model="deterministic-local-evaluator-v1",
                prompt=score_payload,
                modality=Modality.TEXT,
                metadata={"scene_id": scene_id, "development_fixture": True},
            )
            .run(raise_on_failure=True, progress=False, max_retries=0)
        )
        data = result.manifest.model_dump_json(indent=2).encode()
        key = f"projects/{project_id}/provenance/{result.run.run_id}.json"
        self.storage.put_bytes(
            key,
            data,
            content_type="application/json",
            immutable=True,
            retention_days=30,
        )
        return AssetEvaluation(
            score=85,
            reasons=["Deterministic development fixture validation only."],
            evaluator_provenance=self._provenance_ref(result, key, data),
        )

    def _asset_bytes(self, url: str) -> bytes:
        if url.startswith("file://"):
            return Path(urllib.request.url2pathname(url[7:])).read_bytes()
        if isinstance(self.storage, B2ObjectStore):
            from genblaze_s3 import S3StorageBackend

            backend = S3StorageBackend.for_backblaze(
                self.settings.b2_bucket,
                region=self.settings.b2_region,
                key_id=self.settings.b2_key_id,
                app_key=self.settings.b2_app_key,
                auto_lifecycle=False,
                preflight=True,
            )
            try:
                key = backend.key_from_url(url)
                if key is None:
                    raise ProviderUnavailableError(
                        "Genblaze sink returned an asset URL outside the configured B2 backend"
                    )
                return bytes(backend.get(key))
            finally:
                backend.close()
        with urllib.request.urlopen(url, timeout=120) as response:
            return bytes(response.read())

    @staticmethod
    def _extension(media_type: str) -> str:
        return {
            "image/png": ".png",
            "image/jpeg": ".jpg",
            "audio/mpeg": ".mp3",
            "audio/wav": ".wav",
            "video/mp4": ".mp4",
        }.get(media_type, ".bin")
