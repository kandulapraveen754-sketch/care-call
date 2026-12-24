"""Real Supabase Storage helper for CareCall incident photos.

Uses SUPABASE_STORAGE_BUCKET (default: 'incident-photos').
Never exposes keys, never fabricates upload success, and never weakens RLS.
Server-side writes into a private bucket require SUPABASE_SECRET_KEY in backend/.env.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

import httpx

from app.core.config import Settings


@dataclass
class StorageUploadResult:
    ok: bool
    object_path: str | None
    status_code: int
    reason: str


@dataclass
class StorageHealthResult:
    configured: bool
    secret_key_set: bool
    bucket: str
    bucket_exists: bool
    status: str
    message: str


def _safe_filename(raw: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "-", raw.strip()).strip("-")
    return cleaned[:120] or "scene-photo.jpg"


def _storage_auth_headers(settings: Settings) -> dict[str, str]:
    key = settings.supabase_secret_key.strip() or settings.supabase_publishable_key.strip()
    return {
        "apikey": key,
        "Authorization": f"Bearer {key}",
    }


def _split_bucket_and_key(full_path: str, default_bucket: str) -> tuple[str, str]:
    if "/" in full_path:
        first, rest = full_path.split("/", 1)
        if first == default_bucket:
            return first, rest
    return default_bucket, full_path


async def check_storage_bucket(settings: Settings) -> StorageHealthResult:
    bucket = settings.supabase_storage_bucket.strip() or "incident-photos"
    secret_set = bool(settings.supabase_secret_key.strip())
    if not settings.is_supabase_configured:
        return StorageHealthResult(
            configured=False,
            secret_key_set=secret_set,
            bucket=bucket,
            bucket_exists=False,
            status="not_configured",
            message="Supabase URL and key are not configured.",
        )

    headers = _storage_auth_headers(settings)
    url = f"{settings.supabase_url}/storage/v1/bucket/{bucket}"
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(url, headers=headers)
    except httpx.HTTPError:
        return StorageHealthResult(
            configured=True,
            secret_key_set=secret_set,
            bucket=bucket,
            bucket_exists=False,
            status="error",
            message="Unable to reach Supabase Storage API.",
        )

    if resp.status_code == 200:
        return StorageHealthResult(
            configured=True,
            secret_key_set=secret_set,
            bucket=bucket,
            bucket_exists=True,
            status="ready",
            message=f"Supabase Storage bucket '{bucket}' is ready for server-side uploads.",
        )

    return StorageHealthResult(
        configured=True,
        secret_key_set=secret_set,
        bucket=bucket,
        bucket_exists=False,
        status="secret_key_required" if not secret_set else "bucket_missing_or_restricted",
        message=(
            f"Private bucket '{bucket}' is protected by RLS and SUPABASE_SECRET_KEY is not set "
            "in backend/.env (HTTP "
            f"{resp.status_code}). Add SUPABASE_SECRET_KEY in backend/.env to enable direct "
            "server-side Supabase Storage uploads."
            if not secret_set
            else f"Supabase Storage bucket '{bucket}' returned HTTP {resp.status_code}."
        ),
    )


async def upload_photo_to_supabase_storage(
    settings: Settings,
    incident_id: str,
    filename: str,
    content_type: str,
    data: bytes,
) -> StorageUploadResult:
    if not settings.is_supabase_configured:
        return StorageUploadResult(
            ok=False,
            object_path=None,
            status_code=0,
            reason="Supabase Storage is not configured.",
        )

    bucket = settings.supabase_storage_bucket.strip() or "incident-photos"
    if not settings.supabase_secret_key.strip():
        return StorageUploadResult(
            ok=False,
            object_path=None,
            status_code=403,
            reason=(
                f"Private bucket '{bucket}' blocks anonymous/publishable-key uploads via RLS. "
                "Add SUPABASE_SECRET_KEY (server-only) to backend/.env to store photos in Supabase Storage."
            ),
        )

    safe_name = _safe_filename(filename)
    object_path = f"incidents/{incident_id}/{safe_name}"
    url = f"{settings.supabase_url}/storage/v1/object/{bucket}/{object_path}"
    headers = {
        **_storage_auth_headers(settings),
        "Content-Type": content_type,
        "x-upsert": "true",
    }

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(url, headers=headers, content=data)
    except httpx.HTTPError as exc:
        return StorageUploadResult(
            ok=False,
            object_path=None,
            status_code=0,
            reason=f"Supabase Storage network error: {exc.__class__.__name__}",
        )

    if resp.status_code in (200, 201):
        return StorageUploadResult(
            ok=True,
            object_path=f"{bucket}/{object_path}",
            status_code=resp.status_code,
            reason="Uploaded to Supabase Storage.",
        )

    return StorageUploadResult(
        ok=False,
        object_path=None,
        status_code=resp.status_code,
        reason=f"Supabase Storage rejected upload (HTTP {resp.status_code}).",
    )


async def download_photo_from_supabase_storage(
    settings: Settings,
    storage_path: str,
) -> tuple[bytes, str] | None:
    if not settings.is_supabase_configured or not settings.supabase_secret_key.strip():
        return None

    default_bucket = settings.supabase_storage_bucket.strip() or "incident-photos"
    bucket, key = _split_bucket_and_key(storage_path, default_bucket)
    url = f"{settings.supabase_url}/storage/v1/object/{bucket}/{key}"
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(url, headers=_storage_auth_headers(settings))
    except httpx.HTTPError:
        return None

    if resp.status_code != 200:
        return None
    content_type = resp.headers.get("content-type", "application/octet-stream")
    return (resp.content, content_type)


async def delete_photo_from_supabase_storage(
    settings: Settings,
    storage_path: str | None,
) -> bool:
    if not storage_path or not settings.is_supabase_configured or not settings.supabase_secret_key.strip():
        return False

    default_bucket = settings.supabase_storage_bucket.strip() or "incident-photos"
    bucket, key = _split_bucket_and_key(storage_path, default_bucket)
    url = f"{settings.supabase_url}/storage/v1/object/{bucket}/{key}"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.delete(url, headers=_storage_auth_headers(settings))
        return resp.status_code in (200, 204)
    except httpx.HTTPError:
        return False
