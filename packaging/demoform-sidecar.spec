from pathlib import Path
from shutil import which

from PyInstaller.utils.hooks import collect_all


repository_root = Path(SPEC).resolve().parents[1]
datas = [
    (str(repository_root / "backend/assets"), "backend/assets"),
    (str(repository_root / "frontend/dist"), "frontend/dist"),
]
binaries = []
hiddenimports = []

for executable_name in ("ffmpeg", "ffprobe"):
    executable_path = which(executable_name)
    if executable_path is None:
        raise SystemExit(f"{executable_name} is required to build the desktop sidecar")
    binaries.append((executable_path, "bin"))

for package in (
    "genblaze_core",
    "genblaze_s3",
    "genblaze_openai",
    "genblaze_nvidia",
    "genblaze_replicate",
    "genblaze_elevenlabs",
    "genblaze_luma",
):
    package_datas, package_binaries, package_imports = collect_all(package)
    datas += package_datas
    binaries += package_binaries
    hiddenimports += package_imports

analysis = Analysis(
    [str(repository_root / "backend/app/cli.py")],
    pathex=[str(repository_root / "backend")],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    excludes=["pytest", "mypy", "ruff"],
    noarchive=False,
)
pyz = PYZ(analysis.pure)
executable = EXE(
    pyz,
    analysis.scripts,
    [],
    exclude_binaries=True,
    name="demoform-sidecar",
    console=True,
)
distribution = COLLECT(
    executable,
    analysis.binaries,
    analysis.datas,
    strip=False,
    upx=False,
    name="demoform-sidecar",
)
