from __future__ import annotations

import json
from pathlib import Path

from jsonschema import Draft202012Validator


SCHEMA_DIRECTORY = Path(__file__).parent / "schema"


def main() -> None:
    schema_paths = sorted(SCHEMA_DIRECTORY.glob("*.schema.json"))
    if not schema_paths:
        raise SystemExit("no shared schemas found")

    for path in schema_paths:
        schema = json.loads(path.read_text(encoding="utf-8"))
        Draft202012Validator.check_schema(schema)
        print(f"valid: {path}")


if __name__ == "__main__":
    main()
