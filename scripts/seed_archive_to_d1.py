#!/usr/bin/env python3
"""
Seed structured genealogy archive data, declarative family config, and fail-closed
asset scopes into Cloudflare D1.

Reads:
  - src/data/familyArchive.json (automatically enriching sources with original-source
    manifests and attaching optional curatedFilms + filmAudioManifest)
  - config/archive-config.json or config/archive-config.example.json
  - Fresh asset scopes from archive links (existing manifest is opt-in only)

Outputs:
  - Chunked SQL files in a private temporary directory (keeps the Git repo 100% clean)
    - Batched multi-row `INSERT OR REPLACE` statements (up to 100 rows/batch)
    - Every individual SQL statement strictly < 80 KB (well under D1's 100 KB SQL statement cap)
    - Rows exceeding 65 KB (e.g. heavily documented people or film script maps) are seeded
      via retry-safe staging so readers never see partial JSON
    - Every SQL file strictly < 1.2 MB (well under D1's remote upload cap)

Usage:
  python3 scripts/seed_archive_to_d1.py --dry-run
  python3 scripts/seed_archive_to_d1.py --remote
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import http.client
import os
import tempfile
import time
import json
import re
import sqlite3
import subprocess
import sys
from pathlib import Path
from typing import Any, Iterable

REPO = Path(__file__).resolve().parent.parent
ARCHIVE_JSON_PATH = REPO / "src/data/familyArchive.json"
CONFIG_JSON_PATH = REPO / "config/archive-config.json"
if not CONFIG_JSON_PATH.is_file():
    CONFIG_JSON_PATH = REPO / "config/archive-config.example.json"
ASSET_SCOPES_PATH = REPO / "public/data/asset-scopes.json"
MIGRATION_0006_PATH = REPO / "worker/migrations/0006_archive_db_and_config.sql"
MANIFEST_V18_PATH = REPO / "research/18-downloaded-sources-manifest.json"
MANIFEST_V19_PATH = REPO / "research/19-original-sources-manifest.json"
CURATED_FILMS_PATH = REPO / "research/film-scripts-v4/curatedFilms.json"
AUDIO_MANIFEST_PATH = REPO / "research/film-scripts-v4/filmAudioManifest.json"

MAX_BATCH_ROWS = 100
MAX_STMT_BYTES = 75_000    # Stay safely under D1's 100 KB per-statement limit
CHUNK_STR_BYTES = 55_000   # Safe chunk size for oversized JSON column appends
MAX_FILE_BYTES = 1_100_000 # Stay safely under D1's 1.5 MB recommended SQL file cap


def default_database_name() -> str:
    """Read the first uncommented D1 database name without treating URLs as comments."""
    path = REPO / "wrangler.jsonc"
    if path.is_file():
        text = path.read_text(encoding="utf-8")
        text = re.sub(r'("(?:\\.|[^"\\])*")|//[^\n]*|/\*.*?\*/', lambda m: m[1] or "", text, flags=re.S)
        match = re.search(r'"database_name"\s*:\s*"([^"]+)"', text)
        if match and match[1].strip():
            return match[1].strip()
    return "family-archive"


class ArchiveScopes:
    """Resolve explicit branch assignments. Only a configured core branch is shared."""

    def __init__(self, config: dict[str, Any], archive: dict[str, Any]) -> None:
        self.ids = {scope["id"] for scope in config["tree_scopes"]}
        if (not self.ids or len(self.ids) != len(config["tree_scopes"])
                or any(not isinstance(s, str) or s in {"core", "all", ""} for s in self.ids)):
            raise ValueError("Provide non-empty tree scopes with distinct, non-reserved IDs")
        self.mapping: dict[str, str] = {}

        def assign(branch: str, scope: str) -> None:
            if not branch or (scope != "core" and scope not in self.ids):
                raise ValueError(f"Unknown scope assignment for branch {branch!r}")
            if self.mapping.setdefault(branch, scope) != scope:
                raise ValueError(f"Conflicting scope assignments for branch {branch!r}")

        for scope in config["tree_scopes"]:
            for branch in scope.get("branches", []):
                assign(branch, scope["id"])
        for branch in config["branches"]:
            if branch.get("treeScope"):
                assign(branch["id"], branch["treeScope"])

        self.people_raw = {p["id"]: self.mapping.get(p.get("branch") or "") for p in archive.get("people", [])}
        self.people = {p["id"]: self.branch(p.get("branch")) for p in archive.get("people", [])}
        self.sources: dict[str, set[str]] = {}
        for row in archive.get("people", []):
            scopes = self.people[row["id"]]
            for sid in row.get("sourceIds") or []:
                self.sources.setdefault(sid, set()).update(scopes)
        for row in archive.get("events", []):
            scopes = self.event_scopes(row)
            for sid in row.get("sourceIds") or []:
                self.sources.setdefault(sid, set()).update(scopes)

    def branch(self, branch: str | None) -> set[str]:
        scope = self.mapping.get(branch or "")
        if scope == "core":
            return set(self.ids)
        return {scope} if scope else set()

    def event_scopes(self, row: dict[str, Any]) -> set[str]:
        """Align event-derived ACL scopes with worker/treeFilter.ts every() participant semantics.

        If an event involves participants from 2+ distinct non-core scopes, no single-branch viewer
        can satisfy every(pid in allowedPeopleIds), so emit an empty scope set (fail-closed 403 for
        any viewer relying on the asset ACL).
        """
        ids = row.get("personIds") or []
        if not ids:
            return set()
        non_core_scopes: set[str] = set()
        for pid in ids:
            raw = self.people_raw.get(pid)
            if not raw:
                return set()
            if raw != "core":
                non_core_scopes.add(raw)
        if len(non_core_scopes) > 1:
            return set()
        if len(non_core_scopes) == 1:
            return non_core_scopes
        return set(self.ids)

    def linked(self, row: dict[str, Any]) -> set[str]:
        ids = row.get("personIds") or row.get("linkedPersonIds") or []
        linked = set().union(*(self.people.get(pid, set()) for pid in ids))
        branch = row.get("branch") or row.get("primaryBranch")
        if branch:
            explicit = self.branch(branch)
            return explicit & linked if ids else explicit
        return linked

    def sql_scope(self, row: dict[str, Any]) -> str:
        # Multi-scope rows are SQL candidates only. The Worker verifies participants.
        direct = self.mapping.get(row.get("branch", ""))
        if direct:
            return direct
        scopes = self.event_scopes(row) if "personIds" in row and "linkedPersonIds" not in row else self.linked(row)
        return next(iter(scopes)) if len(scopes) == 1 else "core"


def sql_str(value: Any) -> str:
    if value is None:
        return "NULL"
    return "'" + str(value).replace("'", "''") + "'"


def sql_int(value: Any) -> str:
    if value is None or value == "":
        return "NULL"
    try:
        return str(int(value))
    except (TypeError, ValueError):
        return "NULL"


def split_utf8_chunks(text: str, max_bytes: int = CHUNK_STR_BYTES) -> list[str]:
    """Split a string cleanly on character boundaries so each chunk's SQL-escaped UTF-8 <= max_bytes."""
    chunks: list[str] = []
    buf: list[str] = []
    cur_bytes = 0
    for ch in text:
        ch_bytes = len(("''" if ch == "'" else ch).encode("utf-8"))
        if cur_bytes + ch_bytes > max_bytes and buf:
            chunks.append("".join(buf))
            buf = [ch]
            cur_bytes = ch_bytes
        else:
            buf.append(ch)
            cur_bytes += ch_bytes
    if buf:
        chunks.append("".join(buf))
    return chunks or [""]


def load_enriched_archive(archive_path: Path) -> tuple[dict[str, Any], dict[str, Any]]:
    archive = json.loads(archive_path.read_text(encoding="utf-8"))

    manifest_v18: dict[str, Any] = {}
    if MANIFEST_V18_PATH.exists():
        mdata = json.loads(MANIFEST_V18_PATH.read_text(encoding="utf-8"))
        for row in mdata.get("sources", []):
            manifest_v18[row["source_id"]] = row

    orig_manifest: dict[str, Any] = {}
    if MANIFEST_V19_PATH.exists():
        orig_manifest = json.loads(MANIFEST_V19_PATH.read_text(encoding="utf-8"))

    for src in archive.get("sources", []):
        sid = src["id"]
        orow = orig_manifest.get(sid)
        if orow:
            orig_url = (orow.get("originalUrl") or "").strip()
            if orig_url and "openarch" not in orig_url.lower():
                src["url"] = orig_url
            ac = (orow.get("archivedCopyUrl") or "").strip()
            if ac and ac != src.get("url"):
                src["archivedCopyUrl"] = ac
            oa_url = orow.get("openArchUrl") or ""
            if oa_url:
                m_oa = re.search(r"openarchieven\.nl/([a-z0-9]+):([^/?#]+)", oa_url, re.I)
                if m_oa:
                    marker = f"OA-index: {m_oa.group(1).lower()}:{m_oa.group(2)}"
                    ref = (src.get("reference") or "").strip()
                    if marker not in ref:
                        src["reference"] = (ref + " · " if ref else "") + marker
        else:
            mrow = manifest_v18.get(sid)
            if mrow and mrow.get("app_path") and mrow["app_path"] != src.get("url"):
                src["archivedCopyUrl"] = mrow["app_path"]

    if CURATED_FILMS_PATH.exists() and "curatedFilms" not in archive:
        films_raw = json.loads(CURATED_FILMS_PATH.read_text(encoding="utf-8")).get("films", {})
        archive["curatedFilms"] = films_raw
    if AUDIO_MANIFEST_PATH.exists() and "filmAudioManifest" not in archive:
        archive["filmAudioManifest"] = json.loads(AUDIO_MANIFEST_PATH.read_text(encoding="utf-8")).get("clips", {})

    return archive, orig_manifest


def compute_asset_scopes(
    archive: dict[str, Any],
    orig_manifest: dict[str, Any],
    scopes: ArchiveScopes,
    use_existing_file: bool = False,
) -> dict[str, list[str]]:
    if use_existing_file and ASSET_SCOPES_PATH.exists():
        raw = json.loads(ASSET_SCOPES_PATH.read_text(encoding="utf-8"))
        if isinstance(raw, dict) and raw:
            return {
                k: sorted({s for s in v if isinstance(s, str) and s in scopes.ids})
                for k, v in sorted(raw.items())
                if isinstance(v, list)
            }

    asset_scopes: dict[str, set[str]] = {}

    def add_scope(url_path: str | None, scopes: set[str]) -> None:
        if not url_path or not url_path.startswith("/"):
            return
        clean = url_path.split("?", 1)[0].split("#", 1)[0]
        asset_scopes.setdefault(clean, set()).update(scopes)

    for p in archive.get("people", []):
        ps = scopes.people[p["id"]]
        if p.get("portrait"):
            add_scope(p["portrait"], ps)
        for g in p.get("gallery") or []:
            if isinstance(g, dict) and g.get("url"):
                add_scope(g["url"], ps & scopes.branch(g["branch"]) if g.get("branch") else ps)

    for a in archive.get("artifacts", []):
        add_scope(a.get("imageUrl"), scopes.linked(a))

    for pl in archive.get("places") or []:
        add_scope(pl.get("heroImageUrl"), scopes.linked(pl))

    for s in archive.get("sources", []):
        sc = scopes.sources.get(s["id"], scopes.linked(s))
        add_scope(s.get("url"), sc)
        add_scope(s.get("archivedCopyUrl"), sc)
        orow = orig_manifest.get(s["id"])
        if orow and orow.get("scanFile"):
            add_scope(orow["scanFile"], sc)

    for folder in ("documents", "portraits", "photos", "artifacts", "places", "sources", "audio"):
        d = REPO / "public" / folder
        if not d.exists():
            continue
        for f in sorted(d.rglob("*")):
            if not f.is_file() or f.name.startswith("."):
                continue
            rel = f.relative_to(REPO / "public").as_posix()
            p = f"/{rel}"
            if p not in asset_scopes:
                asset_scopes[p] = set()

    return {k: sorted(v) for k, v in sorted(asset_scopes.items())}


class SqlChunkWriter:
    """Emits cleanly chunked SQL files under MAX_FILE_BYTES with every statement <= MAX_STMT_BYTES."""

    def __init__(self, out_dir: Path) -> None:
        self.out_dir = out_dir
        self.files: list[Path] = []
        self._buf: list[str] = []
        self._buf_bytes = 0
        self._file_index = 1
        self.total_statements = 0
        self.max_statement_bytes = 0

    def add_statement(self, stmt: str) -> None:
        stmt_clean = stmt.strip()
        if not stmt_clean.endswith(";"):
            stmt_clean += ";"
        stmt_bytes = len((stmt_clean + "\n").encode("utf-8"))
        if stmt_bytes > MAX_STMT_BYTES:
            raise ValueError(
                f"SQL statement exceeds safety cap ({stmt_bytes} > {MAX_STMT_BYTES} bytes): {stmt_clean[:120]}..."
            )
        if self._buf and self._buf_bytes + stmt_bytes > MAX_FILE_BYTES:
            self.flush()
        self._buf.append(stmt_clean)
        self._buf_bytes += stmt_bytes
        self.total_statements += 1
        if stmt_bytes > self.max_statement_bytes:
            self.max_statement_bytes = stmt_bytes

    def add_batched_inserts(
        self,
        table: str,
        columns: list[str],
        pk_column: str,
        json_column: str,
        rows: Iterable[dict[str, Any]],
    ) -> int:
        """
        Batches normal rows into multi-row `INSERT OR REPLACE INTO table (cols) VALUES (...), (...);`.
        Oversized JSON is assembled off the live row before a single replacement.
        """
        col_list = ", ".join(columns)
        prefix = f"INSERT OR REPLACE INTO {table} ({col_list}) VALUES "
        prefix_bytes = len(prefix.encode("utf-8"))

        batch_tuples: list[str] = []
        batch_bytes = prefix_bytes + 2
        row_count = 0

        def flush_batch() -> None:
            nonlocal batch_tuples, batch_bytes
            if not batch_tuples:
                return
            self.add_statement(f"{prefix}{','.join(batch_tuples)};")
            batch_tuples = []
            batch_bytes = prefix_bytes + 2

        for row in rows:
            row_count += 1
            tuple_sql = "(" + ", ".join(row["sql_values"][c] for c in columns) + ")"
            tuple_bytes = len(tuple_sql.encode("utf-8"))

            if prefix_bytes + tuple_bytes + 2 > MAX_STMT_BYTES:
                # A retried REST request must never append a chunk twice or expose partial JSON.
                flush_batch()
                chunks = split_utf8_chunks(row["raw_json"])
                key = hashlib.sha256(row["raw_json"].encode()).hexdigest()
                self.add_statement(
                    "CREATE TABLE IF NOT EXISTS archive_seed_chunks ("
                    "digest TEXT, part INTEGER, data TEXT NOT NULL, PRIMARY KEY (digest, part));"
                )
                for idx, chunk in enumerate(chunks):
                    self.add_statement(
                        f"INSERT OR REPLACE INTO archive_seed_chunks VALUES ('{key}', {idx}, {sql_str(chunk)});"
                    )
                values = dict(row["sql_values"])
                values[json_column] = (
                    f"(SELECT group_concat(data, '') FROM (SELECT data FROM archive_seed_chunks "
                    f"WHERE digest = '{key}' ORDER BY part) HAVING COUNT(*) = {len(chunks)})"
                )
                self.add_statement(f"{prefix}({', '.join(values[c] for c in columns)});")
                self.add_statement(f"DELETE FROM archive_seed_chunks WHERE digest = '{key}';")
                continue

            if batch_tuples and (len(batch_tuples) >= MAX_BATCH_ROWS or batch_bytes + tuple_bytes + 1 > MAX_STMT_BYTES):
                flush_batch()

            batch_tuples.append(tuple_sql)
            batch_bytes += tuple_bytes + 1

        flush_batch()
        return row_count

    def flush(self) -> None:
        if not self._buf:
            return
        path = self.out_dir / f"seed_part_{self._file_index:03d}.sql"
        path.write_text("\n".join(self._buf) + "\n", encoding="utf-8")
        self.files.append(path)
        self._file_index += 1
        self._buf = []
        self._buf_bytes = 0


def build_seed_sql(
    out_dir: Path,
    use_existing_scopes: bool = False,
    archive_path: Path = ARCHIVE_JSON_PATH,
    config_path: Path = CONFIG_JSON_PATH,
    allow_empty_tables: bool = False,
) -> tuple[list[Path], dict[str, int], str, dict[str, Any]]:
    archive, orig_manifest = load_enriched_archive(archive_path)
    config = json.loads(config_path.read_text(encoding="utf-8"))

    # Guard against partial/truncated archive or config payloads wiping production D1 tables.
    if not isinstance(config, dict):
        raise ValueError("Archive config JSON must be an object.")
    for req_key in ("site", "branches", "tree_scopes"):
        val = config.get(req_key)
        if not val or not isinstance(val, (dict, list)):
            raise ValueError(
                f"Mandatory archive config key '{req_key}' is missing or empty; aborting D1 seed."
            )
    if not allow_empty_tables:
        for req_coll in ("people", "sources"):
            items = archive.get(req_coll)
            if not isinstance(items, list) or len(items) == 0:
                raise ValueError(
                    f"Mandatory archive collection '{req_coll}' is missing or empty; "
                    "aborting destructive D1 seed (pass --allow-empty-tables to override explicitly)."
                )

    scopes = ArchiveScopes(config, archive)
    asset_scopes = compute_asset_scopes(
        archive, orig_manifest, scopes,
        use_existing_file=use_existing_scopes and archive_path == ARCHIVE_JSON_PATH and config_path == CONFIG_JSON_PATH,
    )

    # Deterministic content hash + timestamp-based monotonic archive_version
    digest = hashlib.sha256()
    digest.update(json.dumps(config, sort_keys=True, ensure_ascii=False).encode("utf-8"))
    digest.update(json.dumps(archive.get("meta", {}), sort_keys=True, ensure_ascii=False).encode("utf-8"))
    digest.update(str(len(archive.get("people", []))).encode("utf-8"))
    digest.update(str(len(archive.get("stories", []))).encode("utf-8"))
    digest.update(str(len(archive.get("artifacts", []))).encode("utf-8"))
    digest.update(json.dumps(asset_scopes, sort_keys=True).encode("utf-8"))
    now_tag = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d%H%M%S%f")
    archive_version = f"v{now_tag}-{digest.hexdigest()[:8]}"
    now_iso = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")

    out_dir.mkdir(parents=True, exist_ok=True)

    writer = SqlChunkWriter(out_dir)
    expected_counts: dict[str, int] = {}

    # Upsert first, prune stale rows only after all tables succeed, publish the version last.
    # 1. archive_config
    config_entries = {
        "site": config.get("site", {}),
        "branches": config["branches"],
        "tree_scopes": config["tree_scopes"],
        "perspectives": config.get("perspectives", []),
    }
    config_rows = []
    for k, v in config_entries.items():
        val_json = json.dumps(v, ensure_ascii=False)
        config_rows.append(
            {
                "raw_json": val_json,
                "sql_values": {
                    "key": sql_str(k),
                    "value_json": sql_str(val_json),
                    "updated_at": sql_str(now_iso),
                },
            }
        )
    expected_counts["archive_config"] = writer.add_batched_inserts(
        "archive_config",
        ["key", "value_json", "updated_at"],
        "key",
        "value_json",
        config_rows,
    )

    # 2. archive_meta
    curated_films = archive.get("curatedFilms") or {}
    branch_films = {k: v for k, v in curated_films.items() if k.startswith("branch-")}
    person_films = {k: v for k, v in curated_films.items() if not k.startswith("branch-")}
    meta_entries: dict[str, Any] = {
        "meta": {
            **(archive.get("meta") or {}),
            "stats": {**((archive.get("meta") or {}).get("stats") or {}), "totalSources": len(archive.get("sources", []))},
        },
        "books": archive.get("books") or [],
        "pdfDossiers": archive.get("pdfDossiers") or [],
        "audioInterviews": archive.get("audioInterviews") or [],
        "branchFilmScripts": branch_films,
        "personFilmScripts": person_films,
        "filmAudioManifest": archive.get("filmAudioManifest") or {},
        "footnotes": archive.get("footnotes") or [],
        "researchGaps": archive.get("researchGaps") or [],
        "validationSummary": archive.get("validationSummary") or (archive.get("meta") or {}).get("validationSummary") or {},
    }
    meta_rows = []
    for k, v in meta_entries.items():
        val_json = json.dumps(v, ensure_ascii=False)
        meta_rows.append(
            {
                "raw_json": val_json,
                "sql_values": {
                    "key": sql_str(k),
                    "value_json": sql_str(val_json),
                    "updated_at": sql_str(now_iso),
                },
            }
        )
    expected_counts["archive_meta"] = writer.add_batched_inserts(
        "archive_meta",
        ["key", "value_json", "updated_at"],
        "key",
        "value_json",
        meta_rows,
    )

    # 3. archive_people
    people_rows = []
    for p in archive.get("people", []):
        data_json = json.dumps(p, ensure_ascii=False)
        people_rows.append(
            {
                "raw_json": data_json,
                "sql_values": {
                    "id": sql_str(p["id"]),
                    "tree_scope": sql_str(scopes.sql_scope(p)),
                    "branch": sql_str(p.get("branch") or "core"),
                    "display_name": sql_str(p.get("displayName") or p["id"]),
                    "birth_year": sql_int(p.get("birthYear")),
                    "is_living": "1" if p.get("isLiving") else "0",
                    "data_json": sql_str(data_json),
                    "updated_at": sql_str(now_iso),
                },
            }
        )
    expected_counts["archive_people"] = writer.add_batched_inserts(
        "archive_people",
        ["id", "tree_scope", "branch", "display_name", "birth_year", "is_living", "data_json", "updated_at"],
        "id",
        "data_json",
        people_rows,
    )

    # 4. archive_stories
    story_rows = []
    for st in archive.get("stories", []):
        data_json = json.dumps(st, ensure_ascii=False)
        story_rows.append(
            {
                "raw_json": data_json,
                "sql_values": {
                    "id": sql_str(st["id"]),
                    "tree_scope": sql_str(scopes.sql_scope(st)),
                    "branch": sql_str(st.get("branch") or "core"),
                    "year": sql_int(st.get("year")),
                    "category": sql_str(st.get("category") or st.get("theme") or ""),
                    "data_json": sql_str(data_json),
                    "updated_at": sql_str(now_iso),
                },
            }
        )
    expected_counts["archive_stories"] = writer.add_batched_inserts(
        "archive_stories",
        ["id", "tree_scope", "branch", "year", "category", "data_json", "updated_at"],
        "id",
        "data_json",
        story_rows,
    )

    # 5. archive_artifacts
    artifact_rows = []
    for art in archive.get("artifacts", []):
        data_json = json.dumps(art, ensure_ascii=False)
        artifact_rows.append(
            {
                "raw_json": data_json,
                "sql_values": {
                    "id": sql_str(art["id"]),
                    "tree_scope": sql_str(scopes.sql_scope(art)),
                    "branch": sql_str(art.get("branch") or "core"),
                    "year": sql_int(art.get("year")),
                    "kind": sql_str(art.get("category") or art.get("tier") or ""),
                    "data_json": sql_str(data_json),
                    "updated_at": sql_str(now_iso),
                },
            }
        )
    expected_counts["archive_artifacts"] = writer.add_batched_inserts(
        "archive_artifacts",
        ["id", "tree_scope", "branch", "year", "kind", "data_json", "updated_at"],
        "id",
        "data_json",
        artifact_rows,
    )

    # 6. archive_places
    events_by_id = {e["id"]: scopes.event_scopes(e) for e in archive.get("events", [])}
    artifacts_by_id = {a["id"]: scopes.linked(a) for a in archive.get("artifacts", [])}
    place_rows = []
    for pl in archive.get("places", []):
        data_json = json.dumps(pl, ensure_ascii=False)
        place_scopes = scopes.linked(pl)
        for eid in pl.get("eventIds") or []:
            place_scopes.update(events_by_id.get(eid, set()))
        for aid in pl.get("artifactIds") or []:
            place_scopes.update(artifacts_by_id.get(aid, set()))
        scopes_json = json.dumps(
            sorted(place_scopes),
            ensure_ascii=False,
        )
        place_rows.append(
            {
                "raw_json": data_json,
                "sql_values": {
                    "id": sql_str(pl["id"]),
                    "tree_scopes_json": sql_str(scopes_json),
                    "country": sql_str(pl.get("country") or ""),
                    "data_json": sql_str(data_json),
                    "updated_at": sql_str(now_iso),
                },
            }
        )
    expected_counts["archive_places"] = writer.add_batched_inserts(
        "archive_places",
        ["id", "tree_scopes_json", "country", "data_json", "updated_at"],
        "id",
        "data_json",
        place_rows,
    )

    # 7. archive_events
    event_rows = []
    for ev in archive.get("events", []):
        data_json = json.dumps(ev, ensure_ascii=False)
        event_rows.append(
            {
                "raw_json": data_json,
                "sql_values": {
                    "id": sql_str(ev["id"]),
                    "tree_scope": sql_str(scopes.sql_scope(ev)),
                    "year": sql_int(ev.get("year")),
                    "event_type": sql_str(ev.get("type") or ""),
                    "data_json": sql_str(data_json),
                    "updated_at": sql_str(now_iso),
                },
            }
        )
    expected_counts["archive_events"] = writer.add_batched_inserts(
        "archive_events",
        ["id", "tree_scope", "year", "event_type", "data_json", "updated_at"],
        "id",
        "data_json",
        event_rows,
    )

    # 8. archive_chronicle
    chronicle_rows = []
    for idx, ch in enumerate(archive.get("chapters", []), start=1):
        data_json = json.dumps(ch, ensure_ascii=False)
        scopes_json = json.dumps(sorted(scopes.branch(ch.get("branch"))), ensure_ascii=False)
        chronicle_rows.append(
            {
                "raw_json": data_json,
                "sql_values": {
                    "id": sql_str(ch["id"]),
                    "chapter_order": sql_int(ch.get("number") if ch.get("number") is not None else idx),
                    "tree_scopes_json": sql_str(scopes_json),
                    "data_json": sql_str(data_json),
                    "updated_at": sql_str(now_iso),
                },
            }
        )
    expected_counts["archive_chronicle"] = writer.add_batched_inserts(
        "archive_chronicle",
        ["id", "chapter_order", "tree_scopes_json", "data_json", "updated_at"],
        "id",
        "data_json",
        chronicle_rows,
    )

    # 9. archive_sources (scoped from referencing people/events)
    source_rows = []
    for src in archive.get("sources", []):
        data_json = json.dumps(src, ensure_ascii=False)
        sc = sorted(scopes.sources.get(src["id"], scopes.linked(src)))
        source_rows.append(
            {
                "raw_json": data_json,
                "sql_values": {
                    "id": sql_str(src["id"]),
                    "tree_scopes_json": sql_str(json.dumps(sc, ensure_ascii=False)),
                    "source_type": sql_str(src.get("type") or ""),
                    "data_json": sql_str(data_json),
                    "updated_at": sql_str(now_iso),
                },
            }
        )
    expected_counts["archive_sources"] = writer.add_batched_inserts(
        "archive_sources",
        ["id", "tree_scopes_json", "source_type", "data_json", "updated_at"],
        "id",
        "data_json",
        source_rows,
    )

    # 10. archive_asset_scopes
    scope_rows = []
    for asset_path, asset_ids in sorted(asset_scopes.items()):
        scopes_json = json.dumps(asset_ids, ensure_ascii=False)
        scope_rows.append(
            {
                "raw_json": scopes_json,
                "sql_values": {
                    "asset_path": sql_str(asset_path),
                    "scopes_json": sql_str(scopes_json),
                    "updated_at": sql_str(now_iso),
                },
            }
        )
    expected_counts["archive_asset_scopes"] = writer.add_batched_inserts(
        "archive_asset_scopes",
        ["asset_path", "scopes_json", "updated_at"],
        "asset_path",
        "scopes_json",
        scope_rows,
    )

    # Keep the previous archive_version available while pruning (including archive_config).
    # Never emit a destructive prune DELETE for a table with 0 upserted rows unless explicitly opted in.
    for table, row_count in expected_counts.items():
        if row_count == 0 and not allow_empty_tables:
            continue
        keep_version = " AND key <> 'archive_version'" if table == "archive_config" else ""
        writer.add_statement(f"DELETE FROM {table} WHERE updated_at <> {sql_str(now_iso)}{keep_version};")
    writer.add_statement(
        "INSERT OR REPLACE INTO archive_config (key, value_json, updated_at) "
        f"VALUES ('archive_version', {sql_str(json.dumps(archive_version))}, {sql_str(now_iso)});"
    )
    expected_counts["archive_config"] += 1
    writer.flush()
    stats = {
        "files": len(writer.files),
        "total_statements": writer.total_statements,
        "max_statement_bytes": writer.max_statement_bytes,
        "max_file_bytes": max((f.stat().st_size for f in writer.files), default=0),
        "total_sql_bytes": sum(f.stat().st_size for f in writer.files),
    }
    return writer.files, expected_counts, archive_version, stats


def validate_sql_locally(sql_files: list[Path], expected_counts: dict[str, int]) -> None:
    """Apply migration 0006 + all generated SQL files to an in-memory SQLite DB and verify JSON roundtrips."""
    conn = sqlite3.connect(":memory:")
    try:
        conn.executescript(MIGRATION_0006_PATH.read_text(encoding="utf-8"))
        for fp in sql_files:
            conn.executescript(fp.read_text(encoding="utf-8"))

        for tbl, exp in expected_counts.items():
            got = conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]
            if got != exp:
                raise RuntimeError(f"SQLite validation count mismatch on {tbl}: expected {exp}, got {got}")

        # Verify every single JSON payload parses back cleanly (especially chunk-concatenated rows!)
        json_checks = [
            ("archive_config", "key", "value_json"),
            ("archive_meta", "key", "value_json"),
            ("archive_people", "id", "data_json"),
            ("archive_stories", "id", "data_json"),
            ("archive_artifacts", "id", "data_json"),
            ("archive_places", "id", "data_json"),
            ("archive_events", "id", "data_json"),
            ("archive_chronicle", "id", "data_json"),
            ("archive_sources", "id", "data_json"),
            ("archive_asset_scopes", "asset_path", "scopes_json"),
        ]
        for tbl, pk, col in json_checks:
            for row_pk, raw_json in conn.execute(f"SELECT {pk}, {col} FROM {tbl}"):
                try:
                    json.loads(raw_json)
                except Exception as exc:
                    raise RuntimeError(f"Invalid JSON roundtrip in {tbl}.{pk}={row_pk}: {exc}") from exc
    finally:
        conn.close()


class DirectD1:
    """Sequential D1 REST writes and count readback against the same explicit database."""

    def __init__(self, account_id: str, database_id: str, token: str):
        if not all(re.fullmatch(r"[a-zA-Z0-9-]+", value) for value in (account_id, database_id)):
            raise ValueError("Invalid account or database ID")
        self.path = f"/client/v4/accounts/{account_id}/d1/database/{database_id}/query"
        self.headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
        self.conn = http.client.HTTPSConnection("api.cloudflare.com", timeout=60)

    def query(self, statement: str) -> list[dict[str, Any]]:
        body = json.dumps({"sql": statement}, ensure_ascii=False).encode()
        for attempt in range(6):
            delay = min(20, 2 ** attempt)
            try:
                self.conn.request("POST", self.path, body, self.headers)
                response = self.conn.getresponse()
                raw = response.read()
                if response.status == 200:
                    payload = json.loads(raw)
                    result = payload.get("result") or []
                    if not payload.get("success") or not result or not all(item.get("success") for item in result):
                        raise RuntimeError("D1 rejected statement")
                    return result[0].get("results") or []
                if response.status not in (429, 500, 502, 503, 504):
                    raise RuntimeError(f"D1 query failed (HTTP {response.status})")
                retry_after = response.getheader("Retry-After") or ""
                if retry_after.isdigit():
                    delay = int(retry_after)
            except (OSError, http.client.HTTPException):
                pass
            self.conn.close()
            if attempt < 5:
                time.sleep(delay)
        raise RuntimeError("D1 query failed after six attempts")

    def execute_d1_sql_direct(self, files: list[Path]) -> None:
        for index, path in enumerate(files, 1):
            print(f"  [D1 direct {index}/{len(files)}] {path.name}", flush=True)
            statement = ""
            # Preserve literal newlines, Unicode separators, and semicolons inside SQL strings.
            with path.open(encoding="utf-8", newline="") as stream:
                for line in stream:
                    statement += line
                    if sqlite3.complete_statement(statement):
                        self.query(statement)
                        statement = ""
            if statement.strip():
                raise RuntimeError(f"Incomplete SQL in {path.name}")


def run_wrangler_d1_file(sql_file: Path, db: str) -> None:
    cmd = [
        "npx",
        "wrangler",
        "d1",
        "execute",
        db,
        "--remote",
        "--yes",
        f"--file={sql_file}",
    ]
    res = subprocess.run(cmd, cwd=str(REPO), timeout=180, capture_output=True, text=True)
    if res.returncode != 0:
        sys.stderr.write(res.stdout + "\n" + res.stderr + "\n")
        raise RuntimeError(f"wrangler d1 execute failed for {sql_file} (exit {res.returncode})")


def wrangler_counts(count_sql: str, db: str) -> list[dict[str, Any]]:
    cmd = [
        "npx",
        "wrangler",
        "d1",
        "execute",
        db,
        "--remote",
        "--json",
        f"--command={count_sql}",
    ]
    res = subprocess.run(cmd, cwd=str(REPO), timeout=180, capture_output=True, text=True)
    if res.returncode != 0:
        sys.stderr.write(res.stdout + "\n" + res.stderr + "\n")
        raise RuntimeError(f"Remote readback count check failed (exit {res.returncode})")

    payload = json.loads(res.stdout)
    return payload[0]["results"] if isinstance(payload, list) and payload else []


def readback_remote_counts(expected_counts: dict[str, int], db: str, direct: DirectD1 | None = None) -> dict[str, int]:
    # Scalar subqueries avoid D1's compound SELECT (`UNION ALL`) term cap
    cols = ", ".join(f"(SELECT COUNT(*) FROM {tbl}) AS {tbl}" for tbl in expected_counts)
    count_sql = f"SELECT {cols};"
    results = direct.query(count_sql) if direct else wrangler_counts(count_sql, db)
    row = results[0] if results else {}
    got = {tbl: int(row[tbl]) for tbl in expected_counts if tbl in row}
    mismatches = [
        f"{tbl}: expected={exp} remote={got.get(tbl)}"
        for tbl, exp in expected_counts.items()
        if got.get(tbl) != exp
    ]
    if mismatches:
        raise RuntimeError("Remote D1 count mismatch: " + "; ".join(mismatches))
    return got


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed genealogy archive & declarative config into Cloudflare D1.")
    parser.add_argument("--db", default=default_database_name(), help="D1 database name (default from wrangler.jsonc or family-archive).")
    parser.add_argument("--archive", type=Path, default=ARCHIVE_JSON_PATH, help="Archive JSON input.")
    parser.add_argument("--config", type=Path, default=CONFIG_JSON_PATH, help="Archive config JSON input (falls back to the example).")
    parser.add_argument("--dry-run", action="store_true", help="Emit SQL & validate locally in SQLite without writing to remote D1.")
    parser.add_argument("--remote", action="store_true", help="Execute emitted SQL chunks against remote D1 and run count readback.")
    parser.add_argument("--verify-only", action="store_true", help="Only run remote D1 count readback against expected local archive counts.")
    parser.add_argument("--out-dir", type=Path, help="SQL output directory (default: fresh d1-archive-seed-* directory).")
    parser.add_argument("--account-id", default=os.getenv("CLOUDFLARE_ACCOUNT_ID"), help="Cloudflare account ID.")
    parser.add_argument("--database-id", default=os.getenv("D1_DATABASE_ID") or os.getenv("CLOUDFLARE_D1_DATABASE_ID"),
                        help="D1_DATABASE_ID for direct REST mode with CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.")
    parser.add_argument("--use-wrangler", action="store_true", help="Force Wrangler by database name instead of direct REST.")
    parser.add_argument("--use-existing-scopes", action="store_true", help="Opt-in: reuse public/data/asset-scopes.json instead of recomputing fresh from the master archive.")
    parser.add_argument("--allow-empty-tables", action="store_true", help="Opt-in: permit seeding/pruning tables with 0 rows (disabled by default to prevent destructive wipes on truncated archives).")
    args = parser.parse_args()

    if sum((args.dry_run, args.remote, args.verify_only)) != 1:
        parser.error("Specify --dry-run, --remote, or --verify-only.")

    if args.out_dir is None:
        args.out_dir = Path(tempfile.mkdtemp(prefix="d1-archive-seed-"))
    sql_files, expected_counts, archive_version, stats = build_seed_sql(
        out_dir=args.out_dir.resolve(),
        archive_path=args.archive.resolve(),
        config_path=args.config.resolve(),
        use_existing_scopes=args.use_existing_scopes,
        allow_empty_tables=args.allow_empty_tables,
    )
    validate_sql_locally(sql_files, expected_counts)

    print(
        f"D1_SEED_BUILT: version={archive_version} | files={stats['files']} | "
        f"stmts={stats['total_statements']} | max_stmt={stats['max_statement_bytes']/1024:.1f} KB | "
        f"max_file={stats['max_file_bytes']/1024:.1f} KB | total_sql={stats['total_sql_bytes']/1024/1024:.2f} MB"
    )
    for tbl, cnt in expected_counts.items():
        print(f"  {tbl:22s}: {cnt:6d} rows")

    if args.dry_run:
        print(f"DRY_RUN_SQLITE_VALIDATED_OK: {args.out_dir}")
        return

    direct = None
    if args.database_id and not args.use_wrangler:
        token = os.getenv("CLOUDFLARE_API_TOKEN")
        if not args.account_id or not token:
            parser.error("Direct D1 needs --account-id or CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.")
        direct = DirectD1(args.account_id, args.database_id, token)
    elif args.account_id:
        os.environ["CLOUDFLARE_ACCOUNT_ID"] = args.account_id

    try:
        if not args.verify_only:
            if direct:
                direct.execute_d1_sql_direct(sql_files)
            else:
                print(f"Applying {len(sql_files)} SQL files to remote D1 `{args.db}` via Wrangler...")
                for idx, fp in enumerate(sql_files, start=1):
                    print(f"  [{idx}/{len(sql_files)}] {fp.name} ({fp.stat().st_size/1024:.1f} KB)...", flush=True)
                    run_wrangler_d1_file(fp, args.db)
        remote_counts = readback_remote_counts(expected_counts, args.db, direct)
    finally:
        if direct:
            direct.conn.close()
    print("REMOTE_D1_READBACK_VERIFIED_OK:")
    for tbl, cnt in remote_counts.items():
        print(f"  {tbl:22s}: {cnt:6d} rows (MATCH)")


if __name__ == "__main__":
    main()
