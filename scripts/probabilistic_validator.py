#!/usr/bin/env python3
"""
Probabilistic Bayesian Genealogical Validator (v5.0 — 12 Permanent Non-Circular Gates)
for the Family Genealogy Archive Kit.

Computes a transparent posterior verification score (35-99%) and structured
evidence breakdown (NL + EN) for every person in the archive, combining:
  1. Non-circular source-tier log-odds likelihood (zero `confirmed` score floor,
     `oral_testimony` separation, derivative `evidenceCluster` deduplication,
     exclusion of context illustrations & unproven namesakes).
  2. Source hygiene gates: secondary-portal & newspaper classification, URL-twin
     type consistency, and holding-institution zero-aggregator hygiene.
  3. Biological & chronological plausibility priors + global/nested event gates:
     - birth <= death; lifespan <= 108 years; exact YYYY-MM-DD / YYYY-MM date contradictions
     - mother's age at child's birth in [14, 52], child born <= mother's death year
     - father's age at child's birth in [15, 78], child born <= father's death year + 1
     - spouse birth-year gap plausibility (<= 38 yrs)
     - rolling 110-year living-status sanity check (never marked living with deathDate)
     - global & nested post-death personal act check (exempting justified `entityScope`)
  4. Parent-chain DAG acyclicity check (3-color DFS across fatherId / motherId links).

Usage:
  python3 scripts/probabilistic_validator.py [--archive public/data/archive.json] [--write-report data/validation-report.json]
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse


REPO = Path(__file__).resolve().parent.parent
VALIDATOR_VERSION = "5.0-generic-12-gate"
ROLLING_LIVING_CUTOFF_YEAR = dt.date.today().year - 110

_SECONDARY_PORTAL_HOSTS = (
    "wikipedia.org",
    "wikidata.org",
    "geneanet.org",
    "geni.com",
    "wikitree.com",
    "familysearch.org",
    "ancestry.com",
    "myheritage.",
    "joodsmonument.nl",
    "oorlogsbronnen.nl",
    "stenenarchief.nl",
    "compgen.de",
)
_NEWSPAPER_HOSTS = (
    "resolver.kb.nl",
    "delpher.nl",
    "courant.nu",
    "krantenbankzeeland.nl",
    "zeitpunkt.nrw",
)
_ISO_DATE_RE = re.compile(r"^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$")


def _normalize_url(url: str) -> str:
    return url.strip().rstrip("/").lower()


def _parse_exact_date(val: Any) -> Optional[Tuple[int, Optional[int], Optional[int]]]:
    if not val:
        return None
    s = str(val).strip()
    m = _ISO_DATE_RE.match(s)
    if not m:
        return None
    return (int(m.group(1)), int(m.group(2)) if m.group(2) else None, int(m.group(3)) if m.group(3) else None)


def _dates_contradict(a: Optional[Tuple[int, Optional[int], Optional[int]]], b: Optional[Tuple[int, Optional[int], Optional[int]]]) -> bool:
    if not a or not b:
        return False
    if a[0] != b[0]:
        return True
    if a[1] is not None and b[1] is not None and a[1] != b[1]:
        return True
    if a[1] == b[1] and a[2] is not None and b[2] is not None and a[2] != b[2]:
        return True
    return False


def _prob_from_log_odds(lo: float) -> float:
    if lo > 20:
        return 0.9999
    if lo < -20:
        return 0.0001
    return 1.0 / (1.0 + math.exp(-lo))


def _repo_domain(src: Dict[str, Any]) -> str:
    url = str(src.get("url") or "").strip()
    if url.startswith("http"):
        host = urlparse(url).netloc.lower().replace("www.", "")
        if "resolver.kb.nl" in host or "delpher.nl" in host:
            return "delpher"
        return host
    repo = str(src.get("repository") or "unknown").lower().strip()
    return re.sub(r"[^a-z0-9]+", "-", repo)[:24] or "unknown"


def _source_weight(src: Dict[str, Any]) -> Tuple[float, str]:
    """Return (log-odds evidence weight, category) for a single source."""
    stype = str(src.get("type") or "other")
    url = str(src.get("url") or "")
    title = str(src.get("title") or "").lower()
    repo = str(src.get("repository") or "").lower()

    if stype == "oral_testimony":
        linked = url.startswith(("https://", "http://", "/documents/", "/sources/"))
        return (1.35 if linked else 1.0), "oral_testimony"
    if stype == "primary_archive":
        if url.startswith("http") or url.startswith("/documents/") or url.startswith("/sources/"):
            return 3.1, "primary_url"
        return 2.4, "primary"
    if stype == "newspaper":
        if url.startswith("http") or "delpher" in repo or "kb" in repo:
            return 2.5, "newspaper_url"
        return 1.9, "newspaper"
    if stype == "family_archive":
        if url.startswith("/documents/") or "in memoriam" in title or "ledger" in title or "dossier" in title:
            return 2.6, "family_doc"
        return 2.1, "family"
    if stype == "published_genealogy":
        if "patriciaat" in title or "patriciaat" in repo or "nederland's adelsboek" in title:
            return 1.75, "pub_genealogy_high"
        return 1.25, "pub_genealogy"
    if stype == "monograph":
        if url.startswith("http"):
            return 1.7, "monograph_url"
        return 1.2, "monograph"
    return 0.8, "other"


def _detect_dag_cycles(people: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """3-color DFS over parent links (child -> father/mother) to guarantee DAG acyclicity."""
    pmap = {p["id"]: p for p in people if p.get("id")}
    color: Dict[str, int] = {}  # 0=unvisited, 1=visiting, 2=done
    anomalies: List[Dict[str, Any]] = []
    seen_cycles: set[str] = set()

    def dfs(pid: str, stack: List[str]) -> None:
        color[pid] = 1
        p = pmap[pid]
        for parent_field in ("fatherId", "motherId"):
            par = p.get(parent_field)
            if not par or par not in pmap:
                continue
            state = color.get(par, 0)
            if state == 1:
                cycle_key = f"{pid}->{par}"
                if cycle_key not in seen_cycles:
                    seen_cycles.add(cycle_key)
                    anomalies.append({
                        "severity": "P0",
                        "type": "dag_cycle",
                        "personId": pid,
                        "name": p.get("displayName", pid),
                        "detail": f"Parent-link cycle detected via {parent_field}: {' -> '.join(stack + [par])}",
                    })
            elif state == 0:
                dfs(par, stack + [par])
        color[pid] = 2

    for pid in pmap:
        if color.get(pid, 0) == 0:
            dfs(pid, [pid])

    return anomalies


def score_and_validate_archive(
    people: List[Dict[str, Any]],
    sources: List[Dict[str, Any]],
    events: List[Dict[str, Any]],
    places: List[Dict[str, Any]],
    stories: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    pmap = {p["id"]: p for p in people}
    smap = {s["id"]: s for s in sources}

    anomalies: List[Dict[str, Any]] = _detect_dag_cycles(people)
    tier_counts: Counter[str] = Counter()
    scores: List[int] = []

    # Source hygiene gates (secondary portal, newspaper, URL-twin consistency, aggregator guard)
    url_types: Dict[str, set[str]] = {}
    for s in sources:
        sid = str(s.get("id") or "")
        stype = str(s.get("type") or "other")
        url = str(s.get("url") or "").strip()
        low_url = _normalize_url(url)
        host = urlparse(url).netloc.lower().replace("www.", "") if url.startswith("http") else ""
        if host and any(agg in host for agg in ("openarchieven.nl", "openarch.nl")):
            anomalies.append({
                "severity": "P0",
                "type": "aggregator_url_leak",
                "sourceId": sid,
                "name": s.get("title", sid),
                "detail": f"Aggregator URL must be resolved to holding institution: {url}",
            })
        if stype == "primary_archive" and host:
            if any(h in host for h in _SECONDARY_PORTAL_HOSTS):
                anomalies.append({
                    "severity": "P1",
                    "type": "secondary_portal_as_primary",
                    "sourceId": sid,
                    "name": s.get("title", sid),
                    "detail": f"Secondary portal host '{host}' cannot be typed primary_archive",
                })
            elif any(h in host for h in _NEWSPAPER_HOSTS) and "staatscourant" not in str(s.get("title") or "").lower():
                anomalies.append({
                    "severity": "P1",
                    "type": "newspaper_as_primary",
                    "sourceId": sid,
                    "name": s.get("title", sid),
                    "detail": f"Newspaper host '{host}' should be typed newspaper, not primary_archive",
                })
        if low_url.startswith("http"):
            url_types.setdefault(low_url, set()).add(stype)
    for norm_u, stypes in url_types.items():
        if len(stypes) > 1 and "primary_archive" in stypes:
            anomalies.append({
                "severity": "P1",
                "type": "url_twin_type_drift",
                "name": norm_u,
                "detail": f"Identical URL has conflicting source types: {sorted(stypes)}",
            })

    for p in people:
        pid = p["id"]
        for index, photo in enumerate(p.get("gallery") or []):
            if isinstance(photo, dict) and "year" in photo and not isinstance(photo["year"], str):
                anomalies.append({
                    "severity": "P2",
                    "type": "gallery_year_type",
                    "personId": pid,
                    "name": p.get("displayName", ""),
                    "detail": f"gallery[{index}].year must be a string, got {type(photo['year']).__name__}",
                })

        by = p.get("birthYear")
        dy = p.get("deathYear")
        is_living = bool(p.get("isLiving"))
        conf = str(p.get("confidence") or "probable")
        # Count a derivative chain only once, regardless of mirrors or copied IDs.
        clusters: Dict[str, Dict[str, Any]] = {}
        for sid in dict.fromkeys(p.get("sourceIds") or []):
            source = smap.get(sid)
            if not source or source.get("evidenceRole") in ("context_illustration", "unproven_namesake"):
                continue
            cluster = str(source.get("evidenceCluster") or "").strip()
            key = f"cluster:{cluster}" if cluster else f"source:{sid}"
            if key not in clusters or _source_weight(source)[0] > _source_weight(clusters[key])[0]:
                clusters[key] = source
        p_srcs = list(clusters.values())

        lo = 0.20
        factors: List[Dict[str, Any]] = []
        warnings_nl: List[str] = []
        warnings_en: List[str] = []

        # 1. Source-tier Bayesian evidence accumulation with diminishing returns per independent repository
        by_domain: Dict[str, List[Tuple[float, str, Dict[str, Any]]]] = {}
        for s in p_srcs:
            w, cat = _source_weight(s)
            cluster = str(s.get("evidenceCluster") or "").strip()
            dom = f"cluster:{cluster}" if cluster else _repo_domain(s)
            by_domain.setdefault(dom, []).append((w, cat, s))

        primary_cnt = sum(1 for s in p_srcs if s.get("type") == "primary_archive")
        news_cnt = sum(1 for s in p_srcs if s.get("type") == "newspaper")
        fam_cnt = sum(1 for s in p_srcs if s.get("type") == "family_archive")
        pub_cnt = sum(1 for s in p_srcs if s.get("type") == "published_genealogy")
        mono_cnt = sum(1 for s in p_srcs if s.get("type") == "monograph")
        url_cnt = sum(1 for s in p_srcs if str(s.get("url") or "").startswith(("http", "/documents/", "/sources/")))

        domain_contribs = []
        for _dom, items in by_domain.items():
            items.sort(key=lambda x: -x[0])
            best_w = items[0][0]
            extra = min(0.7, 0.25 * (len(items) - 1))
            domain_contribs.append(best_w + extra)
        domain_contribs.sort(reverse=True)

        src_lo = 0.0
        for idx, c in enumerate(domain_contribs):
            mult = 1.0 if idx == 0 else (0.65 if idx == 1 else 0.35)
            src_lo += c * mult

        dated_doc = any(s.get('type') == 'family_archive' and (s.get('date') or s.get('year')) for s in p_srcs)
        only_secondary = primary_cnt == 0 and news_cnt == 0 and not dated_doc
        if only_secondary:
            src_lo = min(src_lo, 1.55)

        lo += src_lo

        if primary_cnt > 0:
            factors.append({
                "labelNl": f"{primary_cnt} originele archiefakte(n) (BS / DTB / rijksarchief)",
                "labelEn": f"{primary_cnt} primary archive record(s) (civil / church / state)",
                "weight": round(min(40, primary_cnt * 15), 1),
                "passed": True,
            })
        if news_cnt > 0:
            factors.append({
                "labelNl": f"{news_cnt} eigentijdse krantenbron(nen)",
                "labelEn": f"{news_cnt} contemporary newspaper source(s)",
                "weight": round(min(25, news_cnt * 10), 1),
                "passed": True,
            })
        if fam_cnt > 0:
            factors.append({
                "labelNl": f"{fam_cnt} familiearchiefbron(nen)",
                "labelEn": f"{fam_cnt} family archive source(s)",
                "weight": round(min(25, fam_cnt * 10), 1),
                "passed": True,
            })
        oral_count = sum(s.get('type') == 'oral_testimony' for s in p_srcs)
        if oral_count:
            factors.append({
                "labelNl": f"Mondelinge overlevering ({oral_count}), geen officiële akte",
                "labelEn": f"Oral testimony ({oral_count}), not a vital record",
                "weight": 0,
                "passed": True,
            })
        if pub_cnt > 0 or mono_cnt > 0:
            tot_sec = pub_cnt + mono_cnt
            factors.append({
                "labelNl": f"{tot_sec} gepubliceerde genealogie / studie(s)" + (" (enige bron)" if only_secondary else ""),
                "labelEn": f"{tot_sec} published genealogy / study source(s)" + (" (secondary only)" if only_secondary else ""),
                "weight": 10 if not only_secondary else -10,
                "passed": not only_secondary,
            })
        if len(by_domain) >= 2:
            factors.append({
                "labelNl": f"Onafhankelijk bevestigd over {len(by_domain)} archiefdomeinen",
                "labelEn": f"Independently corroborated across {len(by_domain)} archive domains",
                "weight": 12,
                "passed": True,
            })

        if conf == "probable":
            lo = min(lo, 1.75)
        elif conf == "unverified_bridge":
            lo = min(lo, 0.85)
        elif conf == "context_unlinked":
            lo = min(lo, 0.40)

        # 2. Biological & chronological plausibility checks
        bio_ok = True
        if by and dy:
            span = dy - by
            if span < 0:
                bio_ok = False
                lo -= 3.0
                w_nl = f"Overlijdensjaar ({dy}) ligt vóór geboortejaar ({by})"
                w_en = f"Death year ({dy}) precedes birth year ({by})"
                warnings_nl.append(w_nl)
                warnings_en.append(w_en)
                anomalies.append({"severity": "P0", "type": "death_before_birth", "personId": pid, "name": p["displayName"], "detail": w_en})
            elif span > 108:
                bio_ok = False
                lo -= 2.2
                w_nl = f"Onwaarschijnlijke levensduur van {span} jaar ({by}–{dy})"
                w_en = f"Implausible lifespan of {span} years ({by}–{dy})"
                warnings_nl.append(w_nl)
                warnings_en.append(w_en)
                anomalies.append({"severity": "P1", "type": "implausible_lifespan", "personId": pid, "name": p["displayName"], "detail": w_en})

        fid = p.get("fatherId")
        if fid and fid in pmap and by:
            f = pmap[fid]
            fby, fdy = f.get("birthYear"), f.get("deathYear")
            if p.get("legalFatherLegitimation"):
                leg = p["legalFatherLegitimation"]
                factors.append({
                    "labelNl": leg.get("labelNl", f"Wettige vader door huwelijkswettiging ({f['displayName']})"),
                    "labelEn": leg.get("labelEn", f"Legal father via marriage legitimation ({f['displayName']})"),
                    "weight": 4.0,
                    "passed": True,
                })
            elif fby:
                age_f = by - fby
                if age_f < 15 or age_f > 78:
                    bio_ok = False
                    lo -= 2.0 if (age_f < 13 or age_f > 85) else 1.0
                    w_nl = f"Leeftijd vader ({f['displayName']}) bij geboorte: {age_f} jaar ({fby} → {by})"
                    w_en = f"Father's ({f['displayName']}) age at birth: {age_f} years ({fby} → {by})"
                    warnings_nl.append(w_nl)
                    warnings_en.append(w_en)
                    anomalies.append({
                        "severity": "P0" if age_f < 13 or age_f > 85 else "P1",
                        "type": "father_age_outlier",
                        "personId": pid,
                        "name": p["displayName"],
                        "detail": w_en,
                    })
            if fdy and by > fdy + 1:
                bio_ok = False
                lo -= 2.5
                w_nl = f"Geboren ({by}) méér dan 1 jaar na overlijden vader ({f['displayName']}, †{fdy})"
                w_en = f"Born ({by}) more than 1 year after father's death ({f['displayName']}, d. {fdy})"
                warnings_nl.append(w_nl)
                warnings_en.append(w_en)
                anomalies.append({"severity": "P0", "type": "born_after_father_death", "personId": pid, "name": p["displayName"], "detail": w_en})

        mid = p.get("motherId")
        if mid and mid in pmap and by:
            m = pmap[mid]
            mby, mdy = m.get("birthYear"), m.get("deathYear")
            if mby:
                age_m = by - mby
                if age_m < 14 or age_m > 52:
                    bio_ok = False
                    lo -= 2.2 if (age_m < 13 or age_m > 56) else 1.0
                    w_nl = f"Leeftijd moeder ({m['displayName']}) bij geboorte: {age_m} jaar ({mby} → {by})"
                    w_en = f"Mother's ({m['displayName']}) age at birth: {age_m} years ({mby} → {by})"
                    warnings_nl.append(w_nl)
                    warnings_en.append(w_en)
                    anomalies.append({
                        "severity": "P0" if age_m < 13 or age_m > 56 else "P1",
                        "type": "mother_age_outlier",
                        "personId": pid,
                        "name": p["displayName"],
                        "detail": w_en,
                    })
            if mdy and by > mdy:
                bio_ok = False
                lo -= 2.8
                w_nl = f"Geboren ({by}) na overlijden moeder ({m['displayName']}, †{mdy})"
                w_en = f"Born ({by}) after mother's death ({m['displayName']}, d. {mdy})"
                warnings_nl.append(w_nl)
                warnings_en.append(w_en)
                anomalies.append({"severity": "P0", "type": "born_after_mother_death", "personId": pid, "name": p["displayName"], "detail": w_en})

        if by:
            for spid in (p.get("spouseIds") or []) + (p.get("formerSpouseIds") or []):
                sp = pmap.get(spid)
                if sp and sp.get("birthYear"):
                    gap = abs(by - sp["birthYear"])
                    if gap > 38:
                        w_nl = f"Groot leeftijdsverschil ({gap} jaar) met partner {sp['displayName']} ({sp['birthYear']})"
                        w_en = f"Large age gap ({gap} years) with partner {sp['displayName']} ({sp['birthYear']})"
                        warnings_nl.append(w_nl)
                        warnings_en.append(w_en)
                        if pid < spid:
                            anomalies.append({"severity": "P2", "type": "spouse_age_gap", "personId": pid, "name": p["displayName"], "detail": w_en})

        if is_living and (dy or p.get("deathDate")):
            bio_ok = False
            lo -= 2.5
            w_nl = "Staat als levend gemarkeerd terwijl een overlijdensdatum is geregistreerd"
            w_en = "Marked as living despite having a death date recorded"
            warnings_nl.append(w_nl)
            warnings_en.append(w_en)
            anomalies.append({"severity": "P0", "type": "living_with_death_date", "personId": pid, "name": p["displayName"], "detail": w_en})
        elif is_living and by and by < ROLLING_LIVING_CUTOFF_YEAR:
            bio_ok = False
            lo -= 1.8
            w_nl = f"Staat als levend gemarkeerd met geboortejaar {by} (vóór {ROLLING_LIVING_CUTOFF_YEAR})"
            w_en = f"Marked as living with birth year {by} (before {ROLLING_LIVING_CUTOFF_YEAR})"
            warnings_nl.append(w_nl)
            warnings_en.append(w_en)
            anomalies.append({"severity": "P0", "type": "living_too_old", "personId": pid, "name": p["displayName"], "detail": w_en})

        # Global + nested vital event exact-date contradiction & post-death personal act checks
        p_bexact = _parse_exact_date(p.get("birthDate"))
        p_dexact = _parse_exact_date(p.get("deathDate"))
        if p_bexact and p_dexact and p_dexact < p_bexact:
            bio_ok = False
            anomalies.append({
                "severity": "P0",
                "type": "exact_death_before_birth",
                "personId": pid,
                "name": p["displayName"],
                "detail": f"Exact deathDate {p.get('deathDate')} precedes birthDate {p.get('birthDate')}",
            })
        valid_scopes = {"posthumous_legacy", "company_entity", "memorial", "estate"}
        for ev in p.get("events") or []:
            if not isinstance(ev, dict):
                continue
            etype = str(ev.get("type") or "")
            eyr = ev.get("year")
            edate = _parse_exact_date(ev.get("date"))
            if etype == "Birth" and p_bexact and edate and _dates_contradict(p_bexact, edate):
                anomalies.append({
                    "severity": "P0",
                    "type": "exact_birth_date_contradiction",
                    "personId": pid,
                    "name": p["displayName"],
                    "detail": f"Nested Birth event date {ev.get('date')} contradicts person birthDate {p.get('birthDate')}",
                })
            if etype == "Death" and p_dexact and edate and _dates_contradict(p_dexact, edate):
                anomalies.append({
                    "severity": "P0",
                    "type": "exact_death_date_contradiction",
                    "personId": pid,
                    "name": p["displayName"],
                    "detail": f"Nested Death event date {ev.get('date')} contradicts person deathDate {p.get('deathDate')}",
                })
            if dy and isinstance(eyr, int) and eyr > dy and etype != "Burial" and ev.get("entityScope") not in valid_scopes:
                anomalies.append({
                    "severity": "P0" if etype in ("Marriage", "Birth", "Death") else "P1",
                    "type": "post_death_personal_event",
                    "personId": pid,
                    "name": p["displayName"],
                    "detail": f"Event '{ev.get('title') or etype}' ({eyr}) occurs after deathYear ({dy}) without entityScope",
                })

        if bio_ok and (by or dy):
            factors.append({
                "labelNl": "Biologische & chronologische controles geslaagd (ouderleeftijd, levensloop)",
                "labelEn": "Biological & chronological checks passed (parental ages, lifespan)",
                "weight": 10,
                "passed": True,
            })
        elif not bio_ok:
            factors.append({
                "labelNl": "Chronologische of biologische afwijking gedetecteerd",
                "labelEn": "Chronological or biological anomaly detected",
                "weight": -20,
                "passed": False,
            })

        # Calibrated qualitative score clamped to 35..99 (never 100% — genuine Bayesian humility)
        prob = _prob_from_log_odds(lo)
        score = int(round(prob * 100))
        # Legacy confirmation never raises a score or cancels an anomaly.
        if not primary_cnt or not bio_ok:
            score = min(94, score)
        if only_secondary:
            score = min(84, score)
        elif conf == "probable":
            score = min(85, score)
        score = max(35, min(99, score))

        if score >= 95:
            tier = "primary_proven"
            sum_nl = "Zeer hoge zekerheid: ondersteund door directe originele archiefakten of bevestigde gezinsgegevens zonder chronologische tegenstrijdigheden."
            sum_en = "Very high confidence: backed by direct primary archival records or confirmed family records with zero chronological conflicts."
        elif score >= 85:
            tier = "corroborated"
            sum_nl = "Hoge zekerheid: bevestigd via meerdere bronnen of eigentijdse kranten- en familiearchieven."
            sum_en = "High confidence: corroborated across multiple sources or contemporary newspaper and family archives."
        elif score >= 68:
            tier = "secondary_probable"
            sum_nl = "Gemiddelde zekerheid: gebaseerd op gepubliceerde genealogie of secundaire archiefverwijzing; originele scan nog niet rechtstreeks nagetrokken."
            sum_en = "Medium confidence: based on published genealogy or secondary archival citations; original scan not yet directly verified."
        else:
            tier = "needs_review"
            sum_nl = "Lage zekerheid: beperkte brondekking of openstaande datum-/koppelingsvraag."
            sum_en = "Low confidence: limited source coverage or open date/linkage question."

        p["verificationScore"] = score
        p["verificationTier"] = tier
        previous = p.get("verificationDetails") or {}
        certainty_fields = ("identityConfidence", "fatherLinkConfidence", "motherLinkConfidence",
                            "certaintyNotesNl", "certaintyNotesEn")
        p["verificationDetails"] = {
            **{key: p.get(key, previous.get(key)) for key in certainty_fields if key in p or key in previous},
            "score": score,
            "tier": tier,
            "summaryNl": sum_nl,
            "summaryEn": sum_en,
            "sourceCount": len(p_srcs),
            "primarySourceCount": primary_cnt,
            "independentDomains": len(by_domain),
            "clickableSourceCount": url_cnt,
            "factors": factors,
            **({"warningsNl": warnings_nl, "warningsEn": warnings_en} if warnings_nl else {}),
        }
        tier_counts[tier] += 1
        scores.append(score)

    seen_place_ids: Counter[str] = Counter()
    for pl in places:
        seen_place_ids[pl["id"]] += 1
        if seen_place_ids[pl["id"]] > 1:
            anomalies.append({"severity": "P0", "type": "duplicate_place_id", "placeId": pl["id"], "name": pl["name"], "detail": f"Duplicate place ID {pl['id']}"})
        if not (-90 <= float(pl.get("lat", 0)) <= 90 and -180 <= float(pl.get("lng", 0)) <= 180):
            anomalies.append({"severity": "P0", "type": "invalid_coords", "placeId": pl["id"], "name": pl["name"], "detail": f"Invalid lat/lng: {pl.get('lat')}, {pl.get('lng')}"})

    mean_score = round(sum(scores) / len(scores), 1) if scores else 0.0
    return {
        "validatorVersion": VALIDATOR_VERSION,
        "totalPeople": len(people),
        "meanScore": mean_score,
        "tiers": {
            "primary_proven": tier_counts["primary_proven"],
            "corroborated": tier_counts["corroborated"],
            "secondary_probable": tier_counts["secondary_probable"],
            "needs_review": tier_counts["needs_review"],
        },
        "anomalyCounts": {
            "P0": sum(1 for a in anomalies if a["severity"] == "P0"),
            "P1": sum(1 for a in anomalies if a["severity"] == "P1"),
            "P2": sum(1 for a in anomalies if a["severity"] == "P2"),
        },
        "anomalies": anomalies,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate a family archive JSON with Bayesian confidence + DAG checks")
    parser.add_argument("--archive", default="public/data/archive.json", help="Path to archive JSON relative to repo root")
    parser.add_argument("--write-report", default="", help="Optional path to write full JSON validation report")
    args = parser.parse_args()

    archive_path = Path(args.archive)
    if not archive_path.is_absolute():
        archive_path = REPO / archive_path

    data = json.loads(archive_path.read_text(encoding="utf-8"))
    summary = score_and_validate_archive(
        data.get("people", []),
        data.get("sources", []),
        data.get("events", []),
        data.get("places", []),
    )
    if args.write_report:
        out_path = Path(args.write_report)
        if not out_path.is_absolute():
            out_path = REPO / out_path
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")

    print(
        f"VALIDATION_SUMMARY: total={summary['totalPeople']} mean={summary['meanScore']}% "
        f"tiers={summary['tiers']} anomalies={summary['anomalyCounts']}"
    )
    for a in summary["anomalies"][:40]:
        print(" ", a)


if __name__ == "__main__":
    main()
