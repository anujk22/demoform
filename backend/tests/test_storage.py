from __future__ import annotations

import base64
import hashlib

from app.config import Settings
from app.storage import B2ObjectStore


class FakeB2Client:
    def __init__(self) -> None:
        self.put_kwargs: dict[str, object] | None = None

    def put_object(self, **kwargs: object) -> dict[str, str]:
        self.put_kwargs = kwargs
        return {"ETag": '"etag"'}


def test_retained_b2_put_includes_required_content_md5(monkeypatch) -> None:
    client = FakeB2Client()
    monkeypatch.setattr("boto3.client", lambda *_args, **_kwargs: client)
    store = B2ObjectStore(
        Settings(
            _env_file=None,
            use_local_storage=False,
            b2_bucket="bucket",
            b2_region="us-west-004",
            b2_key_id="key-id",
            b2_app_key="app-key",
        )
    )
    data = b"native provenance"

    store.put_bytes(
        "projects/project/provenance/run.json",
        data,
        content_type="application/json",
        retention_days=30,
    )

    assert client.put_kwargs is not None
    assert client.put_kwargs["ObjectLockMode"] == "GOVERNANCE"
    assert client.put_kwargs["ContentMD5"] == base64.b64encode(
        hashlib.md5(data, usedforsecurity=False).digest()
    ).decode("ascii")
