#!/usr/bin/env python3
"""Sync private public/ media folders to the optional MEDIA_BUCKET.

Use --bucket (or R2_BUCKET) and --account-id (or CLOUDFLARE_ACCOUNT_ID).
Dry runs hash local files without contacting Cloudflare. Real runs prefer S3
SigV4 with R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY, then REST with
CLOUDFLARE_API_TOKEN. --use-wrangler uses the CLI's own authentication.
--verify checks remote sizes without writing objects or updating the manifest.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import hashlib
import hmac
import http.client
import json
import mimetypes
import os
import re
import subprocess
import tempfile
import threading
import time
import urllib.parse
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parents[1]
PUBLIC_DIR = REPO / "public"
MANIFEST_PATH = Path("/tmp/r2-sync-manifest.json")
DEFAULT_FOLDERS = ["portraits", "artifacts", "sources", "photos", "places", "documents", "audio"]
EXTRA_MIME_TYPES = {
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".svg": "image/svg+xml",
    ".md": "text/markdown; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".m4a": "audio/mp4",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".pdf": "application/pdf",
}


def guess_content_type(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in EXTRA_MIME_TYPES:
        return EXTRA_MIME_TYPES[ext]
    mt, _ = mimetypes.guess_type(str(path))
    return mt or "application/octet-stream"


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(1 << 18)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def _sigv4_signing_key(secret_key: str, date_stamp: str, region: str = "auto", service: str = "s3") -> bytes:
    k_date = _hmac_sha256(("AWS4" + secret_key).encode("utf-8"), date_stamp)
    k_region = hmac.new(k_date, region.encode("utf-8"), hashlib.sha256).digest()
    k_service = hmac.new(k_region, service.encode("utf-8"), hashlib.sha256).digest()
    return hmac.new(k_service, b"aws4_request", hashlib.sha256).digest()


def s3_headers(method: str, host: str, uri: str, payload_hash: str, mime: str,
               access_key: str, secret_key: str) -> dict[str, str]:
    now = dt.datetime.now(dt.timezone.utc)
    date = now.strftime("%Y%m%d")
    scope = f"{date}/auto/s3/aws4_request"
    headers = {
        "host": host,
        "x-amz-content-sha256": payload_hash,
        "x-amz-date": now.strftime("%Y%m%dT%H%M%SZ"),
    }
    if method == "PUT":
        headers["content-type"] = mime
    signed = ";".join(sorted(headers))
    canonical = "".join(f"{key}:{headers[key]}\n" for key in sorted(headers))
    request = "\n".join([method, uri, "", canonical, signed, payload_hash])
    to_sign = "\n".join(["AWS4-HMAC-SHA256", headers["x-amz-date"], scope,
                         hashlib.sha256(request.encode()).hexdigest()])
    signature = _hmac_sha256(_sigv4_signing_key(secret_key, date), to_sign).hex()
    headers["Authorization"] = (
        f"AWS4-HMAC-SHA256 Credential={access_key}/{scope}, SignedHeaders={signed}, Signature={signature}"
    )
    return headers


class RateLimiter:
    """Share the request rate and Retry-After pause across all upload threads."""

    def __init__(self, rate: float):
        self.interval = 1 / rate if rate > 0 else 0
        self.lock = threading.Lock()
        self.next_request = 0.0

    def acquire(self) -> None:
        while True:
            with self.lock:
                now = time.monotonic()
                delay = self.next_request - now
                if delay <= 0:
                    self.next_request = now + self.interval
                    return
            time.sleep(delay)

    def penalize(self, retry_after: str, fallback: float) -> None:
        try:
            delay = int(retry_after) if retry_after.isdigit() else parsedate_to_datetime(retry_after).timestamp() - time.time()
        except (ValueError, TypeError, OverflowError):
            delay = fallback
        with self.lock:
            self.next_request = max(self.next_request, time.monotonic() + max(1, delay))


class R2Client:
    def __init__(self, args: argparse.Namespace):
        self.account = args.account_id
        self.bucket = args.bucket
        self.wrangler = args.use_wrangler
        self.access = os.getenv("R2_ACCESS_KEY_ID", "").strip()
        self.secret = os.getenv("R2_SECRET_ACCESS_KEY", "").strip()
        self.token = os.getenv("CLOUDFLARE_API_TOKEN", "").strip()
        self.s3 = bool(self.access and self.secret) and not self.wrangler
        if not (self.wrangler or self.s3 or self.token):
            raise SystemExit("Set R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY, CLOUDFLARE_API_TOKEN, or --use-wrangler.")
        self.host = f"{self.account}.r2.cloudflarestorage.com" if self.s3 else "api.cloudflare.com"
        self.prefix = (f"/{self.bucket}" if self.s3 else
                       f"/client/v4/accounts/{self.account}/r2/buckets/{self.bucket}/objects")
        self.limiter = RateLimiter(args.rate)
        self.local = threading.local()

    def request(self, method: str, suffix: str, path: Path | None = None,
                sha: str = "") -> tuple[bytes, int]:
        uri = self.prefix + suffix
        mime = guess_content_type(path) if path else ""
        for attempt in range(6):
            self.limiter.acquire()
            if self.s3:
                headers = s3_headers(method, self.host, uri, sha or hashlib.sha256(b"").hexdigest(),
                                     mime, self.access, self.secret)
            else:
                headers = {"Authorization": f"Bearer {self.token}"}
                if path:
                    headers["Content-Type"] = mime
            conn = getattr(self.local, "conn", None)
            if conn is None:
                conn = self.local.conn = http.client.HTTPSConnection(self.host, timeout=60)
            delay = min(30, 2 ** attempt)
            try:
                if path:
                    headers["Content-Length"] = str(path.stat().st_size)
                    with path.open("rb") as stream:
                        conn.request(method, uri, body=stream, headers=headers)
                else:
                    conn.request(method, uri, headers=headers)
                response = conn.getresponse()
                data = response.read()
                if 200 <= response.status < 300:
                    return data, int(response.getheader("Content-Length") or -1)
                if response.status == 429:
                    self.limiter.penalize(response.getheader("Retry-After") or "", delay)
                    continue
                if response.status not in (500, 502, 503, 504):
                    raise RuntimeError(f"R2 HTTP {response.status}")
            except (OSError, http.client.HTTPException):
                conn.close()
            if attempt < 5:
                time.sleep(delay)
        raise RuntimeError("R2 retry limit reached")

    def list_sizes(self, folders: list[str]) -> dict[str, int]:
        sizes: dict[str, int] = {}
        for folder in folders:
            params = {"prefix": folder + "/", "limit": "1000"}
            while True:
                data, _ = self.request("GET", "?" + urllib.parse.urlencode(params))
                page = json.loads(data)
                if not page.get("success"):
                    raise RuntimeError("Could not list remote media")
                for item in page["result"]:
                    sizes[item["key"]] = int(item["size"])
                info = page.get("result_info") or {}
                if not info.get("is_truncated"):
                    break
                cursor = info.get("cursor")
                if not cursor or params.get("cursor") == cursor:
                    raise RuntimeError("Invalid R2 listing cursor")
                params["cursor"] = cursor
        return sizes

    def transfer(self, key: str, path: Path, sha: str, verify: bool) -> None:
        if self.wrangler:
            self.limiter.acquire()
            command = ["npx", "wrangler", "r2", "object", "get" if verify else "put",
                       f"{self.bucket}/{key}", "--remote"]
            command += ["--pipe"] if verify else [f"--file={path}", f"--content-type={guess_content_type(path)}"]
            result = subprocess.run(command, cwd=REPO, capture_output=True, timeout=180,
                                    env={**os.environ, "CLOUDFLARE_ACCOUNT_ID": self.account})
            if result.returncode:
                raise RuntimeError(f"Wrangler failed (exit {result.returncode})")
            if verify and len(result.stdout) != path.stat().st_size:
                raise RuntimeError("Remote size mismatch")
            return
        suffix = "/" + urllib.parse.quote(key, safe="/")
        if verify:
            _, size = self.request("HEAD", suffix)
            if size != path.stat().st_size:
                raise RuntimeError("Remote size mismatch")
        else:
            self.request("PUT", suffix, path, sha)


def scan_local_media(folders: list[str]) -> list[tuple[str, Path, int]]:
    items = []
    for folder in folders:
        root = PUBLIC_DIR / folder
        if root.is_symlink() or not root.is_dir():
            continue
        for path in sorted(root.rglob("*")):
            rel = path.relative_to(PUBLIC_DIR)
            if any(part.startswith(".") for part in rel.parts):
                continue
            if path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(root.resolve()):
                items.append((rel.as_posix(), path, path.stat().st_size))
    return items


def load_manifest() -> dict[str, Any]:
    try:
        if MANIFEST_PATH.is_symlink() or MANIFEST_PATH.stat().st_uid != os.getuid():
            return {}
        data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_manifest(data: dict[str, Any]) -> None:
    # Private, atomic checkpoint. Only successful uploads enter the diff cache.
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=MANIFEST_PATH.parent, delete=False) as fp:
        tmp = Path(fp.name)
        try:
            json.dump(data, fp, sort_keys=True)
            fp.flush()
            tmp.replace(MANIFEST_PATH)
        finally:
            tmp.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bucket", default=os.getenv("R2_BUCKET"))
    parser.add_argument("--account-id", default=os.getenv("CLOUDFLARE_ACCOUNT_ID"))
    parser.add_argument("--folders", nargs="+", choices=DEFAULT_FOLDERS, default=DEFAULT_FOLDERS)
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--rate", type=float, default=3.5, help="Requests per second across all workers (0 disables spacing).")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true")
    mode.add_argument("--verify", action="store_true")
    parser.add_argument("--force", action="store_true", help="Ignore existing SHA-256 entries.")
    parser.add_argument("--use-wrangler", action="store_true")
    args = parser.parse_args()
    if not args.bucket or not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", args.bucket):
        parser.error("Provide a valid bucket with --bucket or R2_BUCKET.")
    if not args.dry_run and not re.fullmatch(r"[A-Za-z0-9-]+", args.account_id or ""):
        parser.error("Provide --account-id or CLOUDFLARE_ACCOUNT_ID.")
    folders = list(dict.fromkeys(args.folders))
    items = scan_local_media(folders)
    print(f"R2_MEDIA_SCAN: bucket={args.bucket} | total={len(items)} files ({sum(i[2] for i in items)/1048576:.2f} MiB)")
    for folder in folders:
        print(f"  {folder:12s}: {sum(key.startswith(folder + '/') for key, _, _ in items):5d} files")

    # Namespace the shared manifest by destination. Never skip by size alone.
    data = load_manifest()
    manifest = data.setdefault(f"{args.account_id or ''}/{args.bucket}", {})
    plan = []
    for key, path, size in items:
        sha = "" if args.verify else file_sha256(path)
        prev = manifest.get(key, {})
        if not args.verify and not args.force and prev.get("sha256") == sha and prev.get("size") == size:
            continue
        plan.append((key, path, size, sha))
    if not args.verify:
        print(f"R2_DIFF_PLAN: upload={len(plan)} | skip_unchanged={len(items)-len(plan)}")
    if args.dry_run:
        print("R2_DRY_RUN_OK")
        return

    client = R2Client(args)
    failed = 0
    if args.verify and not client.s3 and not client.wrangler:
        sizes = client.list_sizes(folders)
        failed = sum(sizes.get(key) != size for key, _, size in items)
    else:
        workers = max(1, min(args.workers, 6 if client.wrangler else 24))
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            jobs = {pool.submit(client.transfer, key, path, sha, args.verify): (key, size, sha)
                    for key, path, size, sha in plan}
            for index, future in enumerate(concurrent.futures.as_completed(jobs), 1):
                key, size, sha = jobs[future]
                try:
                    future.result()
                except (OSError, RuntimeError, subprocess.TimeoutExpired) as exc:
                    failed += 1
                    print(f"  Failed {key}: {exc}")
                    continue
                if not args.verify:
                    manifest[key] = {"size": size, "sha256": sha, "uploadedAt": dt.datetime.now(dt.timezone.utc).isoformat()}
                    if index % 100 == 0:
                        save_manifest(data)
        if not args.verify and plan:
            save_manifest(data)
    label = "R2_VERIFY_SUMMARY" if args.verify else "R2_SYNC_FINISHED"
    print(f"{label}: success={len(plan)-failed}/{len(plan)} | failed={failed}")
    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
