from __future__ import annotations

import base64
import hashlib
import json
import mimetypes
import os
import shutil
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path, PurePosixPath
from typing import Any, Protocol
from urllib.parse import urlencode

from app.config import Settings
from app.errors import ConflictError, NotFoundError, StorageError


@dataclass(frozen=True)
class StoredObject:
    key: str
    etag: str
    size: int
    content_type: str
    last_modified: datetime


@dataclass(frozen=True)
class ObjectRetention:
    mode: str
    retain_until: datetime


class ObjectStore(Protocol):
    def put_bytes(
        self,
        key: str,
        data: bytes,
        *,
        content_type: str,
        if_match: str | None = None,
        immutable: bool = False,
        retention_days: int | None = None,
        metadata: dict[str, str] | None = None,
    ) -> StoredObject: ...

    def put_file(
        self,
        key: str,
        path: Path,
        *,
        content_type: str,
        immutable: bool = False,
        retention_days: int | None = None,
        metadata: dict[str, str] | None = None,
    ) -> StoredObject: ...

    def get_bytes(self, key: str) -> tuple[bytes, StoredObject]: ...

    def head(self, key: str) -> StoredObject | None: ...

    def list(self, prefix: str) -> list[StoredObject]: ...

    def presign_get(self, key: str, expires_in: int = 86400) -> str: ...

    def get_retention(self, key: str) -> ObjectRetention | None: ...


def _validate_key(key: str) -> str:
    path = PurePosixPath(key)
    if path.is_absolute() or ".." in path.parts or not path.parts:
        raise StorageError(f"invalid object key: {key!r}")
    return str(path)


def _sha256_path(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


class LocalObjectStore:
    """Filesystem object store for cost-free local development and tests."""

    def __init__(self, root: Path) -> None:
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        candidate = (self.root / _validate_key(key)).resolve()
        if self.root not in candidate.parents:
            raise StorageError("object key escapes storage root")
        return candidate

    def put_bytes(
        self,
        key: str,
        data: bytes,
        *,
        content_type: str,
        if_match: str | None = None,
        immutable: bool = False,
        retention_days: int | None = None,
        metadata: dict[str, str] | None = None,
    ) -> StoredObject:
        path = self._path(key)
        current = self.head(key)
        if immutable and current is not None:
            raise ConflictError(f"immutable object already exists: {key}")
        if if_match is not None and (current is None or current.etag != if_match):
            raise ConflictError(f"object changed concurrently: {key}")
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_name(f".{path.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp")
        temp.write_bytes(data)
        os.replace(temp, path)
        meta = {
            "content_type": content_type,
            "retention_days": retention_days,
            "metadata": metadata or {},
        }
        path.with_suffix(path.suffix + ".demoform-meta").write_text(
            json.dumps(meta, sort_keys=True), encoding="utf-8"
        )
        return self._object(key, path, content_type)

    def put_file(
        self,
        key: str,
        source: Path,
        *,
        content_type: str,
        immutable: bool = False,
        retention_days: int | None = None,
        metadata: dict[str, str] | None = None,
    ) -> StoredObject:
        path = self._path(key)
        if immutable and self.head(key) is not None:
            raise ConflictError(f"immutable object already exists: {key}")
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_name(f".{path.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp")
        shutil.copyfile(source, temp)
        os.replace(temp, path)
        meta = {
            "content_type": content_type,
            "retention_days": retention_days,
            "metadata": metadata or {},
        }
        path.with_suffix(path.suffix + ".demoform-meta").write_text(
            json.dumps(meta, sort_keys=True), encoding="utf-8"
        )
        return self._object(key, path, content_type)

    def _object(self, key: str, path: Path, content_type: str | None = None) -> StoredObject:
        stat = path.stat()
        return StoredObject(
            key=key,
            etag=_sha256_path(path),
            size=stat.st_size,
            content_type=content_type
            or mimetypes.guess_type(path.name)[0]
            or "application/octet-stream",
            last_modified=datetime.fromtimestamp(stat.st_mtime, tz=UTC),
        )

    def get_bytes(self, key: str) -> tuple[bytes, StoredObject]:
        path = self._path(key)
        if not path.is_file():
            raise NotFoundError(f"object not found: {key}")
        return path.read_bytes(), self._object(key, path)

    def head(self, key: str) -> StoredObject | None:
        path = self._path(key)
        return self._object(key, path) if path.is_file() else None

    def list(self, prefix: str) -> list[StoredObject]:
        prefix = _validate_key(prefix)
        base = self._path(prefix)
        candidates = [base] if base.is_file() else list(base.rglob("*")) if base.exists() else []
        return [
            self._object(str(path.relative_to(self.root)), path)
            for path in candidates
            if path.is_file() and not path.name.endswith(".demoform-meta")
        ]

    def presign_get(self, key: str, expires_in: int = 86400) -> str:
        del expires_in
        path = self._path(key)
        if not path.is_file():
            raise NotFoundError(f"object not found: {key}")
        return f"/api/local-assets?{urlencode({'key': key})}"

    def get_retention(self, key: str) -> ObjectRetention | None:
        path = self._path(key)
        if not path.is_file():
            raise NotFoundError(f"object not found: {key}")
        meta_path = path.with_suffix(path.suffix + ".demoform-meta")
        if not meta_path.is_file():
            return None
        metadata = json.loads(meta_path.read_text(encoding="utf-8"))
        retention_days = metadata.get("retention_days")
        if retention_days is None:
            return None
        return ObjectRetention(
            mode="GOVERNANCE",
            retain_until=self._object(key, path).last_modified
            + timedelta(days=int(retention_days)),
        )

    def local_path(self, key: str) -> Path:
        path = self._path(key)
        if not path.is_file():
            raise NotFoundError(f"object not found: {key}")
        return path


class B2ObjectStore:
    """B2 application storage for scene state and app-managed objects.

    Genblaze generation uses genblaze-s3 directly. This client covers object
    retention, conditional manifest writes, listing and presigned URLs, which
    are application-level primitives rather than generation pipeline behavior.
    """

    def __init__(self, settings: Settings) -> None:
        if not settings.b2_bucket or not settings.b2_key_id or not settings.b2_app_key:
            raise StorageError("B2_BUCKET, B2_KEY_ID and B2_APP_KEY are required")
        try:
            import boto3
            from botocore.config import Config
        except ImportError as exc:
            raise StorageError("boto3 is required for B2 storage") from exc
        endpoint = settings.b2_endpoint_url or (f"https://s3.{settings.b2_region}.backblazeb2.com")
        self.bucket = settings.b2_bucket
        self.client: Any = boto3.client(
            "s3",
            endpoint_url=endpoint,
            region_name=settings.b2_region,
            aws_access_key_id=settings.b2_key_id,
            aws_secret_access_key=settings.b2_app_key,
            config=Config(
                signature_version="s3v4",
                retries={"max_attempts": 3, "mode": "standard"},
                request_checksum_calculation="when_required",
            ),
        )

    @staticmethod
    def _etag(value: str) -> str:
        return value.strip('"')

    def put_bytes(
        self,
        key: str,
        data: bytes,
        *,
        content_type: str,
        if_match: str | None = None,
        immutable: bool = False,
        retention_days: int | None = None,
        metadata: dict[str, str] | None = None,
    ) -> StoredObject:
        key = _validate_key(key)
        kwargs: dict[str, Any] = {
            "Bucket": self.bucket,
            "Key": key,
            "Body": data,
            "ContentType": content_type,
            "Metadata": metadata or {},
        }
        # B2's S3 Put Object documentation does not guarantee conditional
        # If-Match semantics. Durable project leases serialize writers instead.
        if immutable and self.head(key) is not None:
            raise ConflictError(f"immutable object already exists: {key}")
        if if_match is not None:
            raise StorageError(
                "B2 conditional Put Object is not a supported coordination primitive"
            )
        if retention_days is not None:
            kwargs["ObjectLockMode"] = "GOVERNANCE"
            kwargs["ObjectLockRetainUntilDate"] = datetime.now(UTC) + timedelta(days=retention_days)
            kwargs["ContentMD5"] = base64.b64encode(
                hashlib.md5(data, usedforsecurity=False).digest()
            ).decode("ascii")
        try:
            response = self.client.put_object(**kwargs)
        except Exception as exc:
            response_meta = getattr(exc, "response", {})
            status = response_meta.get("ResponseMetadata", {}).get("HTTPStatusCode")
            if status in {409, 412}:
                raise ConflictError(f"object changed concurrently: {key}") from exc
            raise StorageError(f"B2 put failed for {key}: {exc}") from exc
        return StoredObject(
            key=key,
            etag=self._etag(response.get("ETag", "")),
            size=len(data),
            content_type=content_type,
            last_modified=datetime.now(UTC),
        )

    def put_file(
        self,
        key: str,
        path: Path,
        *,
        content_type: str,
        immutable: bool = False,
        retention_days: int | None = None,
        metadata: dict[str, str] | None = None,
    ) -> StoredObject:
        key = _validate_key(key)
        if immutable and self.head(key) is not None:
            raise ConflictError(f"immutable object already exists: {key}")
        extra_args: dict[str, Any] = {
            "ContentType": content_type,
            "Metadata": metadata or {},
        }
        if retention_days is not None:
            extra_args["ObjectLockMode"] = "GOVERNANCE"
            extra_args["ObjectLockRetainUntilDate"] = datetime.now(UTC) + timedelta(
                days=retention_days
            )
        try:
            self.client.upload_file(
                str(path),
                self.bucket,
                key,
                ExtraArgs=extra_args,
            )
        except Exception as exc:
            raise StorageError(f"B2 upload failed for {key}: {exc}") from exc
        stored = self.head(key)
        if stored is None:
            raise StorageError(f"B2 upload completed but object is missing: {key}")
        return stored

    def get_bytes(self, key: str) -> tuple[bytes, StoredObject]:
        key = _validate_key(key)
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=key)
        except Exception as exc:
            status = getattr(exc, "response", {}).get("ResponseMetadata", {}).get("HTTPStatusCode")
            if status == 404:
                raise NotFoundError(f"object not found: {key}") from exc
            raise StorageError(f"B2 get failed for {key}: {exc}") from exc
        body = response["Body"].read()
        return body, StoredObject(
            key=key,
            etag=self._etag(response.get("ETag", "")),
            size=response.get("ContentLength", len(body)),
            content_type=response.get("ContentType", "application/octet-stream"),
            last_modified=response.get("LastModified", datetime.now(UTC)),
        )

    def head(self, key: str) -> StoredObject | None:
        key = _validate_key(key)
        try:
            response = self.client.head_object(Bucket=self.bucket, Key=key)
        except Exception as exc:
            status = getattr(exc, "response", {}).get("ResponseMetadata", {}).get("HTTPStatusCode")
            if status == 404:
                return None
            raise StorageError(f"B2 head failed for {key}: {exc}") from exc
        return StoredObject(
            key=key,
            etag=self._etag(response.get("ETag", "")),
            size=response.get("ContentLength", 0),
            content_type=response.get("ContentType", "application/octet-stream"),
            last_modified=response.get("LastModified", datetime.now(UTC)),
        )

    def list(self, prefix: str) -> list[StoredObject]:
        prefix = _validate_key(prefix)
        paginator = self.client.get_paginator("list_objects_v2")
        objects: list[StoredObject] = []
        try:
            pages = paginator.paginate(Bucket=self.bucket, Prefix=prefix)
            for page in pages:
                for item in page.get("Contents", []):
                    objects.append(
                        StoredObject(
                            key=item["Key"],
                            etag=self._etag(item["ETag"]),
                            size=item["Size"],
                            content_type="application/octet-stream",
                            last_modified=item["LastModified"],
                        )
                    )
        except Exception as exc:
            raise StorageError(f"B2 list failed for {prefix}: {exc}") from exc
        return objects

    def presign_get(self, key: str, expires_in: int = 86400) -> str:
        key = _validate_key(key)
        if self.head(key) is None:
            raise NotFoundError(f"object not found: {key}")
        return str(
            self.client.generate_presigned_url(
                "get_object",
                Params={"Bucket": self.bucket, "Key": key},
                ExpiresIn=expires_in,
            )
        )

    def get_retention(self, key: str) -> ObjectRetention | None:
        key = _validate_key(key)
        try:
            response = self.client.get_object_retention(Bucket=self.bucket, Key=key)
        except Exception as exc:
            status = getattr(exc, "response", {}).get("ResponseMetadata", {}).get(
                "HTTPStatusCode"
            )
            if status == 404:
                raise NotFoundError(f"object not found: {key}") from exc
            raise StorageError(f"B2 retention read failed for {key}: {exc}") from exc
        retention = response.get("Retention")
        if not retention:
            return None
        retain_until = retention.get("RetainUntilDate")
        if not isinstance(retain_until, datetime):
            raise StorageError(f"B2 returned invalid retention metadata for {key}")
        return ObjectRetention(
            mode=str(retention.get("Mode", "")),
            retain_until=retain_until,
        )


def build_object_store(settings: Settings) -> ObjectStore:
    if settings.use_local_storage:
        return LocalObjectStore(settings.local_storage_path)
    return B2ObjectStore(settings)
