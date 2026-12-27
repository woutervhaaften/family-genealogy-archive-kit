#!/usr/bin/env python3
"""
Build the compact semantic vector index for the AI Family Archivist's Hybrid Retrieval engine.

Reads `public/data/archive.json` and embeds all indexable archive entities:
  - people      (kind = "p")
  - stories     (kind = "s")
  - places      (kind = "l")
  - artifacts   (kind = "a")
  - chapters    (kind = "c")
  - pdfDossiers (kind = "d")

Uses Google `gemini-embedding-001` with Matryoshka Representation Learning (MRL)
at 256 dimensions (`outputDimensionality: 256`, `taskType: "RETRIEVAL_DOCUMENT"`),
L2-normalizes each vector, and quantizes to signed int8 (`[-127, 127]`).

Outputs (protected from direct external access by the Worker's `/data/` 403 guard):
  - `public/data/chat-vectors.bin`       (N * 256 signed int8 bytes)
  - `public/data/chat-vectors-meta.json` (compact entity metadata aligned by row index)

Note: Branch isolation (`allowedTrees`) is enforced strictly at query time by
intersecting against `filterArchiveForTrees(master, allowedTrees)` ID sets before
scoring any vector.

Usage:
  GEMINI_API_KEY=... python3 scripts/build_chat_search_index.py [--dry-run]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import struct
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Tuple

REPO = Path(__file__).resolve().parent.parent
ARCHIVE_PATH = REPO / "public/data/archive.json"
OUT_BIN = REPO / "public/data/chat-vectors.bin"
OUT_META = REPO / "public/data/chat-vectors-meta.json"
CACHE_PATH = Path(tempfile.gettempdir()) / "family_archive_chat_embeddings_cache_v1.json"

MODEL = "gemini-embedding-001"
DIMS = 256
BATCH_SIZE = 100


def get_gemini_api_key() -> str:
    env_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if env_key:
        return env_key
    raise RuntimeError(
        "GEMINI_API_KEY environment variable is required to build semantic vectors "
        "(or pass --dry-run to inspect indexable document counts without calling the API)."
    )


def clean(s: Any, max_len: int = 800) -> str:
    if not s:
        return ""
    txt = str(s).replace("\r", " ").replace("\n", " ")
    txt = " ".join(txt.split())
    return txt[:max_len]


def build_documents(archive: Dict[str, Any]) -> List[Tuple[Dict[str, Any], str]]:
    """Return list of (meta_entry, embedding_text) aligned by index."""
    docs: List[Tuple[Dict[str, Any], str]] = []
    people_by_id: Dict[str, Dict[str, Any]] = {
        str(p["id"]): p for p in archive.get("people", []) if p.get("id")
    }

    # 1. People
    for p in archive.get("people", []):
        pid = str(p.get("id") or "").strip()
        if not pid:
            continue
        name = clean(p.get("displayName") or f"{p.get('firstName', '')} {p.get('lastName', '')}", 140)
        b_yr = p.get("birthYear") or ""
        d_yr = "heden" if p.get("isLiving") else (p.get("deathYear") or "")
        yr_label = f"{b_yr}–{d_yr}".strip("–") if (b_yr or d_yr) else ""
        father = people_by_id.get(str(p.get("fatherId") or ""), {}).get("displayName", "")
        mother = people_by_id.get(str(p.get("motherId") or ""), {}).get("displayName", "")
        spouses = [
            str(people_by_id[sid].get("displayName", ""))
            for sid in (p.get("spouseIds") or [])
            if sid in people_by_id
        ][:4]
        occ = clean(p.get("occupationNl") or p.get("occupation") or p.get("occupationEn"), 140)
        places = " ".join(filter(None, [clean(p.get("birthPlace"), 80), clean(p.get("deathPlace"), 80)]))
        bio_nl = clean(p.get("bioNl") or p.get("bio"), 650)
        bio_en = clean(p.get("bioEn"), 300)
        parts = [
            f"Persoon: {name}",
            f"Levensjaren: {yr_label}" if yr_label else "",
            f"Tak: {p.get('branch', '')}",
            f"Plaatsen: {places}" if places else "",
            f"Beroep: {occ}" if occ else "",
            f"Ouders: {father} en {mother}" if (father or mother) else "",
            f"Partner: {', '.join(spouses)}" if spouses else "",
            f"Biografie: {bio_nl}" if bio_nl else "",
            f"Bio EN: {bio_en}" if bio_en and bio_en != bio_nl else "",
        ]
        text = " | ".join(x for x in parts if x)[:1400]
        meta: Dict[str, Any] = {"k": "p", "id": pid, "t": name}
        if yr_label:
            meta["y"] = yr_label
        docs.append((meta, text))

    # 2. Stories
    for st in archive.get("stories", []):
        sid = str(st.get("id") or "").strip()
        if not sid:
            continue
        title = clean(st.get("titleNl") or st.get("title") or st.get("titleEn"), 160)
        yr = str(st.get("yearLabel") or st.get("year") or "").strip()
        place = clean(st.get("place"), 80)
        summary = clean(st.get("summaryNl") or st.get("summary") or st.get("summaryEn"), 500)
        body = clean(st.get("bodyNl") or st.get("body"), 600)
        linked = [
            str(people_by_id[pid].get("displayName", ""))
            for pid in (st.get("linkedPersonIds") or [])
            if pid in people_by_id
        ][:6]
        parts = [
            f"Verhaal: {title}",
            f"Jaar: {yr}" if yr else "",
            f"Plaats: {place}" if place else "",
            f"Personen: {', '.join(linked)}" if linked else "",
            summary,
            body if body and body != summary else "",
        ]
        text = " | ".join(x for x in parts if x)[:1500]
        meta = {"k": "s", "id": sid, "t": title}
        if yr:
            meta["y"] = yr
        docs.append((meta, text))

    # 3. Places
    for pl in archive.get("places", []):
        plid = str(pl.get("id") or "").strip()
        if not plid:
            continue
        name = clean(pl.get("nameNl") or pl.get("name"), 120)
        region = clean(pl.get("regionNl") or pl.get("region"), 80)
        country = clean(pl.get("countryNl") or pl.get("country"), 60)
        summary = clean(pl.get("summaryNl") or pl.get("summary") or pl.get("summaryEn"), 700)
        yr_min = pl.get("yearMin") or ""
        yr_max = pl.get("yearMax") or ""
        yr = f"{yr_min}–{yr_max}".strip("–") if (yr_min or yr_max) else ""
        parts = [
            f"Plaats: {name}",
            f"Regio: {region}, {country}".strip(", ") if (region or country) else "",
            f"Periode: {yr}" if yr else "",
            summary,
        ]
        text = " | ".join(x for x in parts if x)[:1200]
        meta = {"k": "l", "id": plid, "t": name}
        if yr:
            meta["y"] = yr
        docs.append((meta, text))

    # 4. Artifacts
    for art in archive.get("artifacts", []):
        aid = str(art.get("id") or "").strip()
        if not aid:
            continue
        title = clean(art.get("titleNl") or art.get("title") or art.get("titleEn"), 160)
        yr = str(art.get("date") or art.get("year") or "").strip()
        cat = clean(art.get("category"), 40)
        src = clean(art.get("archiveSource"), 120)
        summary = clean(art.get("summaryNl") or art.get("summary") or art.get("summaryEn"), 500)
        parsed = clean(art.get("parsedTextNl") or art.get("parsedTextEn"), 450)
        linked = [
            str(people_by_id[pid].get("displayName", ""))
            for pid in (art.get("linkedPersonIds") or [])
            if pid in people_by_id
        ][:5]
        parts = [
            f"Archiefstuk ({cat}): {title}" if cat else f"Archiefstuk: {title}",
            f"Datum: {yr}" if yr else "",
            f"Bron: {src}" if src else "",
            f"Personen: {', '.join(linked)}" if linked else "",
            summary,
            parsed,
        ]
        text = " | ".join(x for x in parts if x)[:1400]
        meta = {"k": "a", "id": aid, "t": title}
        if yr:
            meta["y"] = yr
        docs.append((meta, text))

    # 5. Chapters
    for ch in archive.get("chapters", []):
        cid = str(ch.get("id") or "").strip()
        if not cid:
            continue
        title = clean(ch.get("titleNl") or ch.get("title"), 160)
        yrs = clean(ch.get("years"), 40)
        fam = clean(ch.get("familyLabelNl") or ch.get("familyLabel"), 100)
        epigraph = clean(ch.get("epigraphNl") or ch.get("epigraph"), 250)
        paras = ch.get("paragraphsNl") or ch.get("paragraphs") or []
        para_parts = [p.get("text", "") if isinstance(p, dict) else str(p) for p in paras[:3]]
        para_txt = clean(" ".join(para_parts), 900)
        text = f"Kroniekhoofdstuk: {title} | {fam} | {yrs} | {epigraph} | {para_txt}"[:1500]
        meta = {"k": "c", "id": cid, "t": title}
        if yrs:
            meta["y"] = yrs
        docs.append((meta, text))

    # 6. PDF Dossiers
    for pdf in archive.get("pdfDossiers", []):
        did = str(pdf.get("id") or "").strip()
        if not did:
            continue
        title = clean(pdf.get("titleNl") or pdf.get("title") or pdf.get("titleEn"), 160)
        yr = str(pdf.get("year") or "").strip()
        src = clean(pdf.get("archiveSource"), 120)
        linked = [
            str(people_by_id[pid].get("displayName", ""))
            for pid in (pdf.get("linkedPersonIds") or [])
            if pid in people_by_id
        ][:6]
        text = f"PDF-dossier: {title} | Jaar: {yr} | Bron: {src} | Personen: {', '.join(linked)}"[:1000]
        meta = {"k": "d", "id": did, "t": title}
        if yr:
            meta["y"] = yr
        docs.append((meta, text))

    return docs


def quantize_l2_int8(values: List[float]) -> List[int]:
    norm = math.sqrt(sum(v * v for v in values)) or 1.0
    out: List[int] = []
    for v in values:
        q = int(round((v / norm) * 127.0))
        if q > 127:
            q = 127
        elif q < -127:
            q = -127
        out.append(q)
    return out


def embed_batch(api_key: str, texts: List[str]) -> List[List[int]]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:batchEmbedContents"
    payload = {
        "requests": [
            {
                "model": f"models/{MODEL}",
                "content": {"parts": [{"text": t}]},
                "taskType": "RETRIEVAL_DOCUMENT",
                "outputDimensionality": DIMS,
            }
            for t in texts
        ]
    }
    body = json.dumps(payload).encode("utf-8")
    for attempt in range(5):
        req = urllib.request.Request(
            url,
            data=body,
            headers={
                "x-goog-api-key": api_key,
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            embeddings = data.get("embeddings") or []
            if len(embeddings) != len(texts):
                raise RuntimeError(f"Expected {len(texts)} embeddings, got {len(embeddings)}")
            return [quantize_l2_int8(e["values"]) for e in embeddings]
        except urllib.error.HTTPError as e:
            err_txt = e.read().decode("utf-8", errors="ignore")[:300]
            if e.code in (429, 500, 502, 503, 504) and attempt < 4:
                wait_s = 2.0 * (2**attempt)
                print(f"  [retry {attempt+1}] HTTP {e.code}, sleeping {wait_s:.1f}s: {err_txt}", file=sys.stderr)
                time.sleep(wait_s)
                continue
            raise RuntimeError(f"Gemini batchEmbedContents HTTP {e.code}: {err_txt}") from e
        except Exception:
            if attempt < 4:
                time.sleep(2.0 * (2**attempt))
                continue
            raise
    raise RuntimeError("Exhausted retries for Gemini batchEmbedContents")


def load_cache() -> Dict[str, List[int]]:
    if not CACHE_PATH.exists():
        return {}
    try:
        data = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    return {}


def save_cache(cache: Dict[str, List[int]]) -> None:
    try:
        CACHE_PATH.write_text(json.dumps(cache), encoding="utf-8")
    except Exception as e:
        print(f"Warning: could not save cache: {e}", file=sys.stderr)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build quantized semantic vector index for the AI Family Archivist")
    parser.add_argument("--dry-run", action="store_true", help="Count entities without calling Gemini API")
    args = parser.parse_args()

    archive = json.loads(ARCHIVE_PATH.read_text(encoding="utf-8"))
    docs = build_documents(archive)

    by_kind: Dict[str, int] = {}
    for meta, _ in docs:
        by_kind[meta["k"]] = by_kind.get(meta["k"], 0) + 1
    print(f"Prepared {len(docs)} indexable documents: {by_kind}")

    if args.dry_run:
        return

    api_key = get_gemini_api_key()
    cache = load_cache()

    hashes = [hashlib.sha256(f"{MODEL}:{DIMS}:{txt}".encode("utf-8")).hexdigest()[:24] for _, txt in docs]
    missing_indices = [i for i, h in enumerate(hashes) if h not in cache]
    print(f"Cache hits: {len(docs) - len(missing_indices)} | Need to embed: {len(missing_indices)}")

    t0 = time.time()
    for start in range(0, len(missing_indices), BATCH_SIZE):
        batch_idx = missing_indices[start : start + BATCH_SIZE]
        batch_texts = [docs[i][1] for i in batch_idx]
        vecs = embed_batch(api_key, batch_texts)
        for idx, vec in zip(batch_idx, vecs):
            cache[hashes[idx]] = vec
        done_n = min(start + BATCH_SIZE, len(missing_indices))
        if done_n % 500 == 0 or done_n == len(missing_indices):
            print(f"  Embedded {done_n}/{len(missing_indices)} ({time.time() - t0:.1f}s)")
            save_cache(cache)

    buf = bytearray(len(docs) * DIMS)
    meta_items: List[Dict[str, Any]] = []
    for i, (meta, _) in enumerate(docs):
        vec = cache[hashes[i]]
        if len(vec) != DIMS:
            raise RuntimeError(f"Dimension mismatch at row {i}: expected {DIMS}, got {len(vec)}")
        struct.pack_into(f"{DIMS}b", buf, i * DIMS, *vec)
        meta_items.append(meta)

    OUT_BIN.write_bytes(bytes(buf))
    OUT_META.write_text(
        json.dumps(
            {
                "version": 1,
                "model": MODEL,
                "dims": DIMS,
                "count": len(meta_items),
                "items": meta_items,
            },
            ensure_ascii=False,
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )
    print(
        f"CHAT_VECTORS_OK: {len(meta_items)} vectors ({DIMS}d int8) -> "
        f"{OUT_BIN.name} ({OUT_BIN.stat().st_size:,} bytes) + {OUT_META.name} ({OUT_META.stat().st_size:,} bytes)"
    )


if __name__ == "__main__":
    main()
