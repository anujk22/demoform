from __future__ import annotations

import math
import shutil
import subprocess
import tempfile
import wave
from pathlib import Path


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    output = root / "assets" / "music.mp3"
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg is None:
        raise SystemExit("FFmpeg is required to build the bundled music asset.")
    sample_rate = 44_100
    duration_s = 48
    chords = ((130.81, 164.81, 196.00), (110.00, 146.83, 174.61), (98.00, 130.81, 164.81))
    with tempfile.TemporaryDirectory(prefix="demoform-music-") as raw_dir:
        wav_path = Path(raw_dir) / "music.wav"
        with wave.open(str(wav_path), "wb") as handle:
            handle.setnchannels(2)
            handle.setsampwidth(2)
            handle.setframerate(sample_rate)
            frames = bytearray()
            for index in range(duration_s * sample_rate):
                t_s = index / sample_rate
                chord = chords[int(t_s // 8) % len(chords)]
                fade = min(1.0, t_s / 2, (duration_s - t_s) / 2)
                value = sum(math.sin(2 * math.pi * frequency * t_s) for frequency in chord)
                sample = int(1700 * fade * value / len(chord))
                frames.extend(sample.to_bytes(2, "little", signed=True) * 2)
            handle.writeframes(bytes(frames))
        result = subprocess.run(
            [ffmpeg, "-y", "-i", str(wav_path), "-c:a", "libmp3lame", "-b:a", "128k", str(output)],
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode != 0:
            raise SystemExit(result.stderr[-2000:])


if __name__ == "__main__":
    main()
