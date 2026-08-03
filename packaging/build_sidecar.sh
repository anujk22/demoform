#!/bin/sh
set -eu

repository_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

npm --prefix "$repository_root/frontend" run build
uv run --project "$repository_root/backend" --with pyinstaller \
  pyinstaller \
  --noconfirm \
  --clean \
  --distpath "$repository_root/packaging/dist" \
  --workpath "$repository_root/packaging/build" \
  "$repository_root/packaging/demoform-sidecar.spec"
