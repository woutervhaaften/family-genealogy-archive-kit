#!/usr/bin/env python3
"""
Probabilistic Bayesian Genealogical Validator for the Family Genealogy Archive Kit.

Computes a transparent posterior verification score (35-99%) and structured
evidence breakdown (NL + EN) for every person in the archive, combining:
  1. Source-tier log-odds likelihood (primary civil/church archive, contemporary
     newspaper, direct family documentation, published genealogy, monograph) with
     diminishing-returns multi-domain corroboration across independent repositories.
  2. Biological & chronological plausibility priors:
     - birth <= death; lifespan <= 108 years
     - mother's age at child's birth in [14, 52], child born <= mother's death year
     - father's age at child's birth in [15, 78], child born <= father's death year + 1
     - spouse birth-year gap plausibility (<= 38 yrs)
     - living status sanity check (no living person born before 1918)
  3. Parent-chain DAG acyclicity check (3-color DFS across fatherId / motherId links).

Usage:
  python3 scripts/probabilistic_validator.py [--archive public/data/archive.json] [--write-report data/validation-report.json]
"""

from __future__ import annotations

import argparse
import json
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Tuple
from urllib.parse import urlparse


REPO = Path(__file__).resolve().parent.parent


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
    stype = str(src.get("type") or "family_archive")
    url = str(src.get("url") or "")
    title = str(src.get("title") or "").lower()
    repo = str(src.get("repository") or "").lower()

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
) -> Dict[str, Any]:
    pmap = {p["id"]: p for p in people}
    smap = {s["id"]: s for s in sources}

    anomalies: List[Dict[str, Any]] = _detect_dag_cycles(people)
    tier_counts: Counter[str] = Counter()
    scores: List[int] = []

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
        p_srcs = [smap[sid] for sid in (p.get("sourceIds") or []) if sid in smap]

        lo = 0.20
        factors: List[Dict[str, Any]] = []
        warnings_nl: List[str] = []
        warnings_en: List[str] = []

        # 1. Source-tier Bayesian evidence accumulation with diminishing returns per independent repository
        by_domain: Dict[str, List[Tuple[float, str, Dict[str, Any]]]] = {}
        for s in p_srcs:
            w, cat = _source_weight(s)
            dom = _repo_domain(s)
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

        only_secondary = primary_cnt == 0 and news_cnt == 0 and fam_cnt == 0 and not is_living
        if only_secondary:
            src_lo = min(src_lo, 1.55)
        if is_living and fam_cnt > 0:
            src_lo = max(src_lo, 2.75)

        lo += src_lo

        if primary_cnt > 0:
            factors.append({
                "labelNl": f"{primary_cnt} primaire archiefakte(n) (BS / DTB / rijksarchief)",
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

        if is_living and by and by < 1918:
            bio_ok = False
            lo -= 1.8
            w_nl = f"Staat als levend gemarkeerd met geboortejaar {by}"
            w_en = f"Marked as living with birth year {by}"
            warnings_nl.append(w_nl)
            warnings_en.append(w_en)
            anomalies.append({"severity": "P0", "type": "living_too_old", "personId": pid, "name": p["displayName"], "detail": w_en})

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
        if primary_cnt >= 2 and bio_ok and conf == "confirmed":
            score = min(99, max(score, 96))
        elif primary_cnt >= 1 and bio_ok and conf == "confirmed":
            score = min(98, max(score, 93))
        elif only_secondary:
            score = min(84, score)
        elif conf == "probable":
            score = min(85, score)
        score = max(35, min(99, score))

        if score >= 95:
            tier = "primary_proven"
            sum_nl = "Zeer hoge zekerheid: ondersteund door directe primaire archiefakten of bevestigde gezinsgegevens zonder chronologische tegenstrijdigheden."
            sum_en = "Very high confidence: backed by direct primary archival records or confirmed family records with zero chronological conflicts."
        elif score >= 85:
            tier = "corroborated"
            sum_nl = "Hoge zekerheid: bevestigd via meerdere bronnen of eigentijdse kranten- en familiearchieven."
            sum_en = "High confidence: corroborated across multiple sources or contemporary newspaper and family archives."
        elif score >= 68:
            tier = "secondary_probable"
            sum_nl = "Gemiddelde zekerheid: gebaseerd op gepubliceerde genealogie of secundaire archiefverwijzing; primaire scan nog niet rechtstreeks nagetrokken."
            sum_en = "Medium confidence: based on published genealogy or secondary archival citations; original scan not yet directly verified."
        else:
            tier = "needs_review"
            sum_nl = "Lage zekerheid: beperkte brondekking of openstaande datum-/koppelingsvraag."
            sum_en = "Low confidence: limited source coverage or open date/linkage question."

        p["verificationScore"] = score
        p["verificationTier"] = tier
        p["verificationDetails"] = {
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
