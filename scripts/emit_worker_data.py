#!/usr/bin/env python3
"""
Generate Worker-served archive JSON (`public/data/archive.json`),
fail-closed asset scope map (`public/data/asset-scopes.json`),
and optionally an idempotent D1 seed SQL file (`--emit-d1-sql`).

Customize `BRANCH_TO_SCOPE` and `ALL_SCOPES` to match your own family tree scopes
(keep in sync with `worker/treeFilter.ts` and `src/types/genealogy.ts`).
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
OUT_DATA_DIR = REPO / "public/data"
OUT_DATA_DIR.mkdir(parents=True, exist_ok=True)

# Customize these tree scopes for your own family (must match worker/treeFilter.ts)
ALL_SCOPES = ["van-der-meer", "de-vries", "bakker", "jansen"]
BRANCH_TO_SCOPE = {
    "van-der-meer": "van-der-meer",
    "de-vries": "de-vries",
    "bakker": "bakker",
    "jansen": "jansen",
}


def add_scope(asset_scopes: dict[str, set[str]], url_path: str | None, scopes: set[str]) -> None:
    if not url_path or not url_path.startswith("/"):
        return
    clean = url_path.split("?", 1)[0].split("#", 1)[0]
    asset_scopes.setdefault(clean, set()).update(scopes)


def person_scopes(person: dict) -> set[str]:
    branch = str(person.get("branch") or "")
    if branch == "core":
        return set(ALL_SCOPES)
    sc = BRANCH_TO_SCOPE.get(branch)
    # Fail-closed: unrecognized or missing branch receives empty scope (403 on Worker)
    return {sc} if sc else set()


def fallback_scope_for_name(name: str) -> set[str]:
    low = name.lower()
    basename = os.path.basename(low)
    if basename == "archivist-avatar.svg" or basename.startswith("demo-"):
        return set(ALL_SCOPES)
    for scope in ALL_SCOPES:
        if scope in low:
            return {scope}
    # Fail-closed default: empty scope array is denied with 403 by worker/index.ts
    return set()


def sql_str(val: object) -> str:
    if val is None:
        return "NULL"
    return "'" + str(val).replace("'", "''") + "'"


def main() -> None:
    parser = argparse.ArgumentParser(description="Emit Worker archive bundle and fail-closed asset scope map")
    parser.add_argument(
        "--emit-d1-sql",
        default="",
        help="Optional output path for idempotent D1 source_documents seed SQL (e.g. data/seed_sources.sql)",
    )
    args = parser.parse_args()

    json_path = REPO / "src/data/familyArchive.json"
    archive = json.loads(json_path.read_text(encoding="utf-8"))

    people_by_id = {p["id"]: p for p in archive.get("people", []) if p.get("id")}
    asset_scopes: dict[str, set[str]] = {}

    # 1. Portraits & Gallery Photos
    for p in archive.get("people", []):
        ps = person_scopes(p)
        if p.get("portrait"):
            add_scope(asset_scopes, p["portrait"], ps)
        for g in p.get("gallery") or []:
            if isinstance(g, dict) and g.get("url"):
                add_scope(asset_scopes, g["url"], ps)

    # 2. Artifacts
    for a in archive.get("artifacts", []):
        sc: set[str] = set()
        for pid in a.get("linkedPersonIds") or []:
            if pid in people_by_id:
                sc.update(person_scopes(people_by_id[pid]))
        if not sc:
            branch_sc = BRANCH_TO_SCOPE.get(str(a.get("branch") or ""))
            # Fail-closed: unlinked artifacts with no recognized branch get empty scope (403)
            sc = {branch_sc} if branch_sc else set()
        add_scope(asset_scopes, a.get("imageUrl"), sc)
        add_scope(asset_scopes, a.get("archivedCopyUrl"), sc)

    # 3. Places hero images
    for pl in archive.get("places") or []:
        if pl.get("heroImageUrl"):
            sc = set()
            for pid in pl.get("personIds") or []:
                if pid in people_by_id:
                    sc.update(person_scopes(people_by_id[pid]))
            if not sc:
                branch_sc = BRANCH_TO_SCOPE.get(str(pl.get("primaryBranch") or ""))
                sc = {branch_sc} if branch_sc else set()
            add_scope(asset_scopes, pl["heroImageUrl"], sc)

    # 4. Sources & documents
    src_scopes: dict[str, set[str]] = {}
    for p in archive.get("people", []):
        ps = person_scopes(p)
        for sid in p.get("sourceIds") or []:
            src_scopes.setdefault(sid, set()).update(ps)
    for ev in archive.get("events") or []:
        es: set[str] = set()
        for pid in ev.get("personIds") or []:
            if pid in people_by_id:
                es.update(person_scopes(people_by_id[pid]))
        for sid in ev.get("sourceIds") or []:
            src_scopes.setdefault(sid, set()).update(es)

    for s in archive.get("sources", []):
        sc = src_scopes.get(s["id"]) or fallback_scope_for_name(s["id"] + " " + s.get("title", ""))
        add_scope(asset_scopes, s.get("url"), sc)
        add_scope(asset_scopes, s.get("archivedCopyUrl"), sc)
        add_scope(asset_scopes, s.get("scanImageUrl"), sc)
        add_scope(asset_scopes, s.get("pdfUrl"), sc)

    # 5. Ensure every physical file in protected public folders has an explicit scope
    for folder in ("documents", "portraits", "photos", "artifacts", "places", "sources", "audio"):
        d = REPO / "public" / folder
        if not d.exists():
            continue
        for f in sorted(d.rglob("*")):
            if not f.is_file() or f.name.startswith("."):
                continue
            rel = f.relative_to(REPO / "public").as_posix()
            path = f"/{rel}"
            if path not in asset_scopes:
                asset_scopes[path] = fallback_scope_for_name(rel)

    # Attach curated documentary film scripts & audio manifest for Worker-side branch filtering
    curated_src = REPO / "src/data/curatedFilms.json"
    audio_manifest_src = REPO / "src/data/filmAudioManifest.json"
    if curated_src.exists():
        archive["curatedFilms"] = json.loads(curated_src.read_text(encoding="utf-8")).get("films", {})
    if audio_manifest_src.exists():
        archive["filmAudioManifest"] = json.loads(audio_manifest_src.read_text(encoding="utf-8")).get("clips", {})

    (OUT_DATA_DIR / "archive.json").write_text(json.dumps(archive, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    serialized_scopes = {k: sorted(v) for k, v in sorted(asset_scopes.items())}
    (OUT_DATA_DIR / "asset-scopes.json").write_text(
        json.dumps(serialized_scopes, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    if args.emit_d1_sql:
        sql_lines = ["-- Seed centralized source_documents catalog into Cloudflare D1"]
        for s in archive.get("sources", []):
            sid = s["id"]
            sc = sorted(src_scopes.get(sid) or fallback_scope_for_name(sid + " " + s.get("title", "")))
            app_path = s.get("archivedCopyUrl") or (s.get("url") if str(s.get("url") or "").startswith("/") else None)
            byte_size = 0
            if app_path and str(app_path).startswith("/"):
                fp = REPO / "public" / str(app_path).lstrip("/")
                if fp.exists():
                    byte_size = fp.stat().st_size
            sql_lines.append(
                "INSERT OR REPLACE INTO source_documents "
                "(source_id, title, tree_scope, original_url, app_path, onedrive_rel_path, mime_type, byte_size, sha256, downloaded_at, status) VALUES ("
                f"{sql_str(sid)}, {sql_str(s.get('title', ''))}, {sql_str(','.join(sc))}, "
                f"{sql_str(s.get('url'))}, {sql_str(app_path)}, {sql_str(os.path.basename(app_path) if app_path else None)}, "
                f"{sql_str('text/html' if str(app_path or '').endswith('.html') else 'image/svg+xml')}, {int(byte_size)}, "
                f"NULL, NULL, 'linked');"
            )
        sql_out = Path(args.emit_d1_sql)
        if not sql_out.is_absolute():
            sql_out = REPO / sql_out
        sql_out.parent.mkdir(parents=True, exist_ok=True)
        sql_out.write_text("\n".join(sql_lines) + "\n", encoding="utf-8")

    unclassified = [k for k, v in serialized_scopes.items() if not v]
    print(
        f"EMIT_OK: archive.json ({(OUT_DATA_DIR / 'archive.json').stat().st_size/1024:.1f} KB) | "
        f"asset-scopes.json ({len(serialized_scopes)} assets, {len(unclassified)} unclassified fail-closed)"
    )


if __name__ == "__main__":
    main()
