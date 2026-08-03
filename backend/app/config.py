from __future__ import annotations

from enum import StrEnum
from functools import lru_cache
from pathlib import Path

from pydantic import SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]


class RuntimeMode(StrEnum):
    DEMO = "demo"
    B2_ONLY = "b2_only"
    SINGLE_PROVIDER = "single_provider"
    FULL = "full"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(REPOSITORY_ROOT / ".env", REPOSITORY_ROOT / "backend/.env"),
        env_file_encoding="utf-8",
        env_ignore_empty=True,
        extra="ignore",
    )

    app_env: str = "development"
    runtime_mode: RuntimeMode | None = None
    packaged_mode: bool = False
    api_host: str = "127.0.0.1"
    api_port: int = 0
    cors_origins: str = "http://localhost:5173,http://localhost:3000"

    sqlite_path: Path = Path("backend/data/demoform.db")
    local_storage_path: Path = Path("backend/data/objects")
    temp_root: Path = Path("backend/data/tmp")
    log_root: Path = Path("backend/data/logs")
    bootstrap_root: Path = Path("backend/data/bootstrap")
    frontend_dist_path: Path = REPOSITORY_ROOT / "frontend/dist"
    launch_id: str | None = None
    launch_token: SecretStr | None = None
    use_local_storage: bool = True

    b2_bucket: str | None = None
    b2_region: str = "us-west-004"
    b2_key_id: str | None = None
    b2_app_key: str | None = None
    b2_endpoint_url: str | None = None
    public_base_url: str = "http://localhost:5173"
    b2_provenance_retention_days: int = 30
    b2_rejected_hide_after_days: int = 7
    b2_rejected_delete_after_hiding_days: int = 1
    b2_presigned_url_ttl_seconds: int = 86400
    seed_source_path: Path = Path("sample/recording.mp4")

    openai_api_key: SecretStr | None = None
    nvidia_api_key: SecretStr | None = None
    elevenlabs_api_key: SecretStr | None = None
    replicate_api_token: SecretStr | None = None
    luma_api_key: SecretStr | None = None

    demo_mode: bool = False
    demo_seed_project_id: str | None = None
    max_external_spend_usd: float = 0.0
    generation_cap_per_session: int = 10
    worker_lease_seconds: int = 90
    worker_poll_seconds: float = 1.0
    generation_concurrency: int = 3
    ffmpeg_concurrency: int = 1
    ffmpeg_bin: Path = Path("/usr/bin/ffmpeg")
    ffprobe_bin: Path = Path("/usr/bin/ffprobe")
    music_path: Path = Path("backend/assets/music.mp3")

    openai_free_credit_confirmed: bool = False
    nvidia_free_quota_confirmed: bool = False
    replicate_free_model_confirmed: bool = False
    luma_free_credit_confirmed: bool = False
    openai_chat_model: str = "gpt-4.1-mini"
    openai_tts_model: str = "gpt-4o-mini-tts"
    openai_image_model: str = "gpt-image-1-mini"
    nvidia_chat_model: str = "meta/llama-3.1-70b-instruct"
    nvidia_tts_model: str = "nvidia/magpie-tts-multilingual"
    nvidia_image_model: str = "black-forest-labs/flux.1-dev"
    nvidia_video_model: str = "nvidia/cosmos-1.0-7b-diffusion-text2world"
    elevenlabs_tts_model: str = "eleven_multilingual_v2"
    elevenlabs_voice_narrator_a: str | None = None
    elevenlabs_voice_narrator_b: str | None = None
    elevenlabs_voice_narrator_c: str | None = None
    elevenlabs_voice_narrator_d: str | None = None
    elevenlabs_voice_narrator_e: str | None = None
    replicate_image_model: str = "black-forest-labs/flux-schnell"
    replicate_video_model: str | None = None
    luma_video_model: str = "ray-2"

    @field_validator("max_external_spend_usd")
    @classmethod
    def validate_spend_cap(cls, value: float) -> float:
        if value != 0:
            raise ValueError("Demoform requires MAX_EXTERNAL_SPEND_USD=0")
        return value

    @field_validator("ffmpeg_concurrency")
    @classmethod
    def validate_ffmpeg_concurrency(cls, value: int) -> int:
        if value < 1:
            raise ValueError("FFMPEG_CONCURRENCY must be at least 1")
        return value

    @field_validator("ffmpeg_bin", "ffprobe_bin")
    @classmethod
    def validate_media_binary_path(cls, value: Path) -> Path:
        if not value.is_absolute():
            raise ValueError("media binary paths must be absolute")
        return value

    @model_validator(mode="after")
    def validate_packaged_runtime(self) -> Settings:
        if not self.packaged_mode:
            return self
        paths = {
            "SQLITE_PATH": self.sqlite_path,
            "LOCAL_STORAGE_PATH": self.local_storage_path,
            "TEMP_ROOT": self.temp_root,
            "LOG_ROOT": self.log_root,
            "BOOTSTRAP_ROOT": self.bootstrap_root,
            "FRONTEND_DIST_PATH": self.frontend_dist_path,
            "MUSIC_PATH": self.music_path,
        }
        relative = [name for name, path in paths.items() if not path.is_absolute()]
        if relative:
            raise ValueError("packaged paths must be absolute: " + ", ".join(relative))
        if self.api_host != "127.0.0.1":
            raise ValueError("packaged API must bind 127.0.0.1")
        if self.api_port != 0:
            raise ValueError("packaged API must request an ephemeral port")
        if not self.launch_id or self.launch_token is None:
            raise ValueError("packaged runtime requires LAUNCH_ID and LAUNCH_TOKEN")
        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]

    @property
    def effective_runtime_mode(self) -> RuntimeMode:
        if self.runtime_mode is not None:
            return self.runtime_mode
        return RuntimeMode.DEMO if self.demo_mode else RuntimeMode.FULL

    @property
    def fixture_fallback_enabled(self) -> bool:
        return self.effective_runtime_mode in {
            RuntimeMode.DEMO,
            RuntimeMode.B2_ONLY,
            RuntimeMode.SINGLE_PROVIDER,
        }

    @property
    def external_provider_calls_enabled(self) -> bool:
        return self.effective_runtime_mode not in {RuntimeMode.DEMO, RuntimeMode.B2_ONLY}

    def ensure_local_directories(self) -> None:
        self.sqlite_path.parent.mkdir(parents=True, exist_ok=True)
        self.local_storage_path.mkdir(parents=True, exist_ok=True)
        self.temp_root.mkdir(parents=True, exist_ok=True)
        self.log_root.mkdir(parents=True, exist_ok=True)
        self.bootstrap_root.mkdir(parents=True, exist_ok=True)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    settings = Settings()
    settings.ensure_local_directories()
    return settings
