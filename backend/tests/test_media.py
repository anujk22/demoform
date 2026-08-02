from __future__ import annotations

import shutil
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.config import Settings
from app.media import MediaEngine


def test_media_binary_paths_must_be_absolute() -> None:
    with pytest.raises(ValidationError, match="media binary paths must be absolute"):
        Settings(_env_file=None, ffmpeg_bin="ffmpeg")


def test_ffmpeg_samples_frames_without_opencv(tmp_path: Path) -> None:
    ffmpeg = shutil.which("ffmpeg")
    ffprobe = shutil.which("ffprobe")
    if ffmpeg is None or ffprobe is None:
        pytest.skip("FFmpeg is not installed in the test environment")
    settings = Settings(
        _env_file=None,
        ffmpeg_bin=Path(ffmpeg),
        ffprobe_bin=Path(ffprobe),
        ffmpeg_concurrency=1,
    )
    media = MediaEngine(settings)
    source = Path(__file__).resolve().parents[2] / "sample" / "dev-fixture.mp4"

    frames = media.sample_frames(source, tmp_path / "frames")

    assert frames
    assert frames[0][0] == 0
    assert all(path.suffix == ".jpg" and path.is_file() for _, path in frames)
