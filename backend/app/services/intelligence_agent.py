"""Evidence-based AI Incident Intelligence Agent.

Compares the primary incident report and all linked PostgreSQL witness reports to detect:
- Contradictions (category mismatches, polarity conflicts, count conflicts, GPS divergence)
- Duplicate / near-duplicate reports
- Missing critical coordination information
- Evidence-based summary with explicit source references & transparent confidence score

NEVER invents facts, causes, diagnoses, or responder ETAs.
Always marks output as advisory (`requires_human_review=True`).
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from difflib import SequenceMatcher

from app.schemas.incident import EmergencyCategory, IncidentRecord
from app.schemas.operations import (
    ConflictAssessment,
    ConsistentFactFinding,
    ContradictionFinding,
    DuplicateFinding,
    MissingInfoItem,
    SourceReference,
    WitnessReportRecord,
)

MODEL_VERSION = "carecall-evidence-rules-v1"
ANALYSIS_MODE = "deterministic_evidence_v1"

STOPWORDS = {
    "a", "an", "and", "are", "at", "be", "by", "for", "from", "has", "have",
    "in", "is", "it", "near", "of", "on", "or", "the", "there", "this", "to",
    "was", "were", "with", "sample", "test", "data",
}

NUMBER_WORDS = {
    "zero": 0, "no": 0, "none": 0, "one": 1, "two": 2, "three": 3, "four": 4,
    "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
}

POLARITY_RULES: list[tuple[str, re.Pattern[str], re.Pattern[str], str]] = [
    (
        "injuries",
        re.compile(r"\b(no\s+injur\w*|nobody\s+(?:is\s+)?(?:hurt|injured)|unharmed|no\s+one\s+(?:is\s+)?(?:hurt|injured)|no\s+casualties)\b", re.I),
        re.compile(r"\b(\d+\s+(?:people\s+)?(?:hurt|injured)|person\s+injured|people\s+injured|bleeding|fracture|severe\s+injur\w*|multiple\s+injur\w*|casualties)\b", re.I),
        "Conflicting reports on whether anyone is injured",
    ),
    (
        "fire_flames",
        re.compile(r"\b(no\s+fire|no\s+flames|smoke\s+only|only\s+smoke|not\s+on\s+fire)\b", re.I),
        re.compile(r"\b(open\s+flames?|active\s+fire|on\s+fire|visible\s+flames?|engulfed|burning\s+heavily|large\s+flames?)\b", re.I),
        "Conflicting reports on visible flames vs. smoke only",
    ),
    (
        "entrapment",
        re.compile(r"\b(nobody\s+trapped|no\s+one\s+trapped|not\s+trapped|all\s+occupants?\s+(?:are\s+)?out)\b", re.I),
        re.compile(r"\b(person\s+trapped|people\s+trapped|occupants?\s+trapped|pinned\s+inside|trapped\s+inside|cannot\s+get\s+out|stuck\s+inside)\b", re.I),
        "Conflicting reports on whether occupants are trapped",
    ),
    (
        "consciousness",
        re.compile(r"\b(unconscious|unresponsive|not\s+responding|passed\s+out)\b", re.I),
        re.compile(r"\b(conscious|awake|alert\s+and\s+talking|responsive|talking\s+normally)\b", re.I),
        "Conflicting reports on patient responsiveness/consciousness",
    ),
]

COUNT_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "injured_count",
        re.compile(r"\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:people|persons?|victims?|patients?|occupants?)?\s*(?:are\s+)?(?:injured|hurt|wounded)\b", re.I),
    ),
    (
        "vehicle_count",
        re.compile(r"\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:vehicles?|cars?|bikes?|motorcycles?|trucks?|buses?|vans?)\b", re.I),
    ),
]


@dataclass
class _SourceEntry:
    ref_id: str
    source_type: str
    record_id: str
    category: EmergencyCategory
    text: str
    location_text: str | None
    latitude: float | None
    longitude: float | None
    timestamp: datetime


def _tokenize(text: str) -> set[str]:
    tokens = re.findall(r"[a-z0-9]+", text.lower())
    return {t for t in tokens if len(t) > 1 and t not in STOPWORDS}


def _normalize_text(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", text.lower()))


def _compute_similarity(text_a: str, text_b: str) -> float:
    norm_a = _normalize_text(text_a)
    norm_b = _normalize_text(text_b)
    if not norm_a or not norm_b:
        return 0.0
    if norm_a == norm_b:
        return 1.0
    seq_ratio = SequenceMatcher(None, norm_a, norm_b).ratio()
    tok_a = _tokenize(text_a)
    tok_b = _tokenize(text_b)
    jaccard = len(tok_a & tok_b) / max(1, len(tok_a | tok_b))
    return round(0.55 * seq_ratio + 0.45 * jaccard, 3)


def _haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6_371_000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _parse_count(raw: str) -> int | None:
    lower = raw.lower()
    if lower.isdigit():
        return int(lower)
    return NUMBER_WORDS.get(lower)


def _excerpt(text: str, max_len: int = 160) -> str:
    compact = " ".join(text.split())
    return compact if len(compact) <= max_len else compact[: max_len - 1] + "…"


def analyze_incident_intelligence(
    incident: IncidentRecord,
    witnesses: list[WitnessReportRecord],
    *,
    trigger_source: str = "manual",
    trigger_witness_id: str | None = None,
) -> ConflictAssessment:
    """Analyze real persisted incident + witness reports with zero fabricated facts."""
    sources: list[_SourceEntry] = [
        _SourceEntry(
            ref_id=f"INC-{incident.id[:8]}",
            source_type="incident",
            record_id=incident.id,
            category=incident.category,
            text=incident.description,
            location_text=incident.location_text,
            latitude=incident.latitude,
            longitude=incident.longitude,
            timestamp=incident.created_at,
        )
    ]
    for w in witnesses:
        sources.append(
            _SourceEntry(
                ref_id=f"WR-{w.id[:8]}",
                source_type="witness_report",
                record_id=w.id,
                category=w.category,
                text=w.statement,
                location_text=w.location_text,
                latitude=w.latitude,
                longitude=w.longitude,
                timestamp=w.reported_at,
            )
        )

    source_refs = [
        SourceReference(
            ref_id=s.ref_id,
            source_type=s.source_type,
            record_id=s.record_id,
            category=s.category,
            excerpt=_excerpt(s.text),
            location_text=s.location_text,
            timestamp=s.timestamp,
        )
        for s in sources
    ]

    # 1. Duplicate / near-duplicate detection
    duplicates: list[DuplicateFinding] = []
    duplicate_refs: set[str] = set()
    for i in range(len(sources)):
        for j in range(i + 1, len(sources)):
            sim = _compute_similarity(sources[i].text, sources[j].text)
            if sim >= 0.62:
                kind = "exact_duplicate" if sim >= 0.90 else "near_duplicate"
                label = "exact duplicate" if kind == "exact_duplicate" else "near-duplicate"
                duplicates.append(
                    DuplicateFinding(
                        source_ref_a=sources[i].ref_id,
                        source_ref_b=sources[j].ref_id,
                        similarity=sim,
                        kind=kind,
                        summary=(
                            f"{sources[j].ref_id} appears to be a {label} of "
                            f"{sources[i].ref_id} ({round(sim * 100)}% text similarity)."
                        ),
                    )
                )
                duplicate_refs.add(sources[j].ref_id)

    # 2. Contradiction detection
    contradictions: list[ContradictionFinding] = []

    # 2a. Category mismatch
    categories_seen: dict[str, list[str]] = {}
    for s in sources:
        categories_seen.setdefault(s.category.value, []).append(s.ref_id)
    if len(categories_seen) > 1:
        contradictions.append(
            ContradictionFinding(
                kind="category",
                field="category",
                summary=(
                    "Submitted reports disagree on emergency category: "
                    + ", ".join(f"{cat} ({', '.join(refs)})" for cat, refs in categories_seen.items())
                    + "."
                ),
                source_refs=[s.ref_id for s in sources],
                evidence=[f"{cat}: {', '.join(refs)}" for cat, refs in categories_seen.items()],
            )
        )

    # 2b. Polarity conflicts (cross-source only — avoid flagging a single mixed clause against itself)
    polarity_matches: dict[str, tuple[list[tuple[str, str]], list[tuple[str, str]]]] = {}
    for field, neg_pat, pos_pat, desc in POLARITY_RULES:
        neg_hits: list[tuple[str, str]] = []
        pos_hits: list[tuple[str, str]] = []
        for s in sources:
            m_neg = neg_pat.search(s.text)
            m_pos = pos_pat.search(s.text)
            if m_neg:
                neg_hits.append((s.ref_id, m_neg.group(0)))
            if m_pos:
                pos_hits.append((s.ref_id, m_pos.group(0)))
        polarity_matches[field] = (neg_hits, pos_hits)
        neg_refs = {r for r, _ in neg_hits}
        pos_refs = {r for r, _ in pos_hits}
        has_cross_source_conflict = any(n != p for n in neg_refs for p in pos_refs)
        if has_cross_source_conflict:
            contradictions.append(
                ContradictionFinding(
                    kind="polarity",
                    field=field,
                    summary=f"{desc}.",
                    source_refs=sorted(neg_refs | pos_refs),
                    evidence=(
                        [f'{r}: "{q}"' for r, q in neg_hits]
                        + [f'{r}: "{q}"' for r, q in pos_hits]
                    ),
                )
            )

    # 2c. Numeric count conflicts
    count_matches: dict[str, dict[int, list[tuple[str, str]]]] = {}
    for field, pattern in COUNT_PATTERNS:
        counts_found: dict[int, list[tuple[str, str]]] = {}
        for s in sources:
            for match in pattern.finditer(s.text):
                parsed = _parse_count(match.group(1))
                if parsed is not None:
                    counts_found.setdefault(parsed, []).append((s.ref_id, match.group(0)))
        count_matches[field] = counts_found
        if len(counts_found) > 1:
            label = field.replace("_", " ")
            contradictions.append(
                ContradictionFinding(
                    kind="count",
                    field=field,
                    summary=(
                        f"Reports cite differing {label} values: "
                        + ", ".join(str(k) for k in sorted(counts_found.keys()))
                        + "."
                    ),
                    source_refs=sorted({r for hits in counts_found.values() for r, _ in hits}),
                    evidence=[
                        f'{r}: "{q}" (parsed={val})'
                        for val, hits in sorted(counts_found.items())
                        for r, q in hits
                    ],
                )
            )

    # 2d. GPS coordinate divergence (> 150 m)
    gps_sources = [s for s in sources if s.latitude is not None and s.longitude is not None]
    for i in range(len(gps_sources)):
        for j in range(i + 1, len(gps_sources)):
            a, b = gps_sources[i], gps_sources[j]
            dist_m = _haversine_meters(a.latitude, a.longitude, b.latitude, b.longitude)  # type: ignore[arg-type]
            if dist_m > 150.0:
                contradictions.append(
                    ContradictionFinding(
                        kind="location_distance",
                        field="gps_coordinates",
                        summary=(
                            f"GPS coordinates between {a.ref_id} and {b.ref_id} are "
                            f"{round(dist_m)} m apart — confirm whether reports refer to the same scene."
                        ),
                        source_refs=[a.ref_id, b.ref_id],
                        evidence=[
                            f"{a.ref_id}: ({a.latitude:.5f}, {a.longitude:.5f})",
                            f"{b.ref_id}: ({b.latitude:.5f}, {b.longitude:.5f})",
                        ],
                    )
                )

    # 2e. Consistent facts across independent (non-duplicate) sources
    independent_sources = [s for s in sources if s.ref_id not in duplicate_refs]
    independent_refs = {s.ref_id for s in independent_sources}
    consistent_facts: list[ConsistentFactFinding] = []

    if len(independent_sources) >= 2:
        # Category consensus across independent reports
        ind_cats = {s.category.value for s in independent_sources}
        if len(ind_cats) == 1:
            agreed_cat = next(iter(ind_cats))
            consistent_facts.append(
                ConsistentFactFinding(
                    field="category",
                    summary=(
                        f"All {len(independent_sources)} independent reports agree on emergency "
                        f"category '{agreed_cat}'."
                    ),
                    source_refs=[s.ref_id for s in independent_sources],
                    evidence=[f"{s.ref_id}: {s.category.value}" for s in independent_sources],
                )
            )

        # Polarity consensus (same polarity in >= 2 independent sources and no opposite hits)
        for field, _, _, _ in POLARITY_RULES:
            neg_hits, pos_hits = polarity_matches[field]
            ind_neg = [(r, q) for r, q in neg_hits if r in independent_refs]
            ind_pos = [(r, q) for r, q in pos_hits if r in independent_refs]
            neg_unique = {r for r, _ in ind_neg}
            pos_unique = {r for r, _ in ind_pos}
            if len(neg_unique) >= 2 and not pos_hits:
                consistent_facts.append(
                    ConsistentFactFinding(
                        field=field,
                        summary=(
                            f"{len(neg_unique)} independent reports consistently indicate "
                            f"absence/negative status for {field.replace('_', ' ')}."
                        ),
                        source_refs=sorted(neg_unique),
                        evidence=[f'{r}: "{q}"' for r, q in ind_neg],
                    )
                )
            elif len(pos_unique) >= 2 and not neg_hits:
                consistent_facts.append(
                    ConsistentFactFinding(
                        field=field,
                        summary=(
                            f"{len(pos_unique)} independent reports consistently confirm "
                            f"{field.replace('_', ' ')}."
                        ),
                        source_refs=sorted(pos_unique),
                        evidence=[f'{r}: "{q}"' for r, q in ind_pos],
                    )
                )

        # Count consensus (exactly 1 distinct count corroborated across >= 2 independent sources)
        for field, _ in COUNT_PATTERNS:
            counts_found = count_matches[field]
            if len(counts_found) == 1:
                only_val, hits = next(iter(counts_found.items()))
                ind_hits = [(r, q) for r, q in hits if r in independent_refs]
                ind_refs = sorted({r for r, _ in ind_hits})
                if len(ind_refs) >= 2:
                    label = field.replace("_", " ")
                    consistent_facts.append(
                        ConsistentFactFinding(
                            field=field,
                            summary=(
                                f"{len(ind_refs)} independent reports agree on {label}: {only_val}."
                            ),
                            source_refs=ind_refs,
                            evidence=[f'{r}: "{q}" (parsed={only_val})' for r, q in ind_hits],
                        )
                    )

        # GPS proximity consensus (independent GPS reports within 150 m)
        ind_gps = [s for s in independent_sources if s.latitude is not None and s.longitude is not None]
        if len(ind_gps) >= 2:
            anchor = ind_gps[0]
            nearby_pair_dists = [
                (
                    s.ref_id,
                    _haversine_meters(anchor.latitude, anchor.longitude, s.latitude, s.longitude),  # type: ignore[arg-type]
                )
                for s in ind_gps[1:]
            ]
            close_refs = [ref for ref, d in nearby_pair_dists if d <= 150.0]
            if close_refs:
                consistent_facts.append(
                    ConsistentFactFinding(
                        field="gps_coordinates",
                        summary=(
                            f"GPS coordinates from {len(close_refs) + 1} independent report(s) "
                            "align within 150 m of each other."
                        ),
                        source_refs=[anchor.ref_id, *close_refs],
                        evidence=[
                            f"{anchor.ref_id}: ({anchor.latitude:.5f}, {anchor.longitude:.5f})"
                        ]
                        + [
                            f"{s.ref_id}: ({s.latitude:.5f}, {s.longitude:.5f}) ({round(d)} m from {anchor.ref_id})"
                            for s in ind_gps[1:]
                            for ref, d in nearby_pair_dists
                            if ref == s.ref_id and d <= 150.0
                        ],
                    )
                )

        # Landmark/location text consensus (token Jaccard >= 0.5 across independent reports)
        ind_loc = [s for s in independent_sources if s.location_text and s.location_text.strip()]
        matched_loc_refs: set[str] = set()
        for i in range(len(ind_loc)):
            toks_i = _tokenize(ind_loc[i].location_text or "")
            if not toks_i:
                continue
            for j in range(i + 1, len(ind_loc)):
                toks_j = _tokenize(ind_loc[j].location_text or "")
                if not toks_j:
                    continue
                jac = len(toks_i & toks_j) / max(1, len(toks_i | toks_j))
                if jac >= 0.5:
                    matched_loc_refs.add(ind_loc[i].ref_id)
                    matched_loc_refs.add(ind_loc[j].ref_id)
        if len(matched_loc_refs) >= 2:
            matched_sources = [s for s in ind_loc if s.ref_id in matched_loc_refs]
            consistent_facts.append(
                ConsistentFactFinding(
                    field="location_text",
                    summary=(
                        f"{len(matched_sources)} independent reports cite matching "
                        "landmark/location text."
                    ),
                    source_refs=[s.ref_id for s in matched_sources],
                    evidence=[f'{s.ref_id}: "{s.location_text}"' for s in matched_sources],
                )
            )

    # 3. Missing critical information checks
    all_text = " ".join(s.text for s in sources)
    missing_info: list[MissingInfoItem] = []

    independent_count = len([s for s in sources if s.ref_id not in duplicate_refs])
    if independent_count < 2:
        missing_info.append(
            MissingInfoItem(
                field="corroboration",
                reason="Fewer than 2 independent (non-duplicate) reports are linked to this incident.",
                suggested_question="Can a second independent witness confirm scene details?",
            )
        )
    if not gps_sources:
        missing_info.append(
            MissingInfoItem(
                field="gps_coordinates",
                reason="No GPS coordinates are attached to the incident or any witness report.",
                suggested_question="Ask a witness on scene to share device GPS coordinates.",
            )
        )
    if not any(s.location_text and s.location_text.strip() for s in sources):
        missing_info.append(
            MissingInfoItem(
                field="landmark_address",
                reason="No street address or landmark text was provided.",
                suggested_question="What is the nearest cross-street, mile marker, or building landmark?",
            )
        )
    if not re.search(r"\b(\d+|no\s+injur\w*|nobody\s+hurt|unharmed|injur\w*|bleeding|unconscious|conscious)\b", all_text, re.I):
        missing_info.append(
            MissingInfoItem(
                field="casualty_status",
                reason="Reports do not clearly state whether anyone is injured or unresponsive.",
                suggested_question="Are any people injured, bleeding, or unresponsive?",
            )
        )
    if incident.category in (EmergencyCategory.FIRE, EmergencyCategory.ROAD_ACCIDENT):
        if not re.search(r"\b(smoke|flame|fire|fuel|gas|leak|spark|trapped|pinned|blocked|hazard)\b", all_text, re.I):
            missing_info.append(
                MissingInfoItem(
                    field="active_hazard",
                    reason="No explicit mention of active hazards (smoke, flames, fuel leak, or entrapment).",
                    suggested_question="Is there visible smoke, fire, fuel leakage, or anyone trapped?",
                )
            )
    if not incident.caller_contact:
        missing_info.append(
            MissingInfoItem(
                field="callback_contact",
                reason="No callback phone number is recorded on the primary incident.",
                suggested_question="Record a safe callback number if a coordinator needs follow-up.",
            )
        )

    # 4. Transparent evidence-based confidence score (0.0 – 1.0)
    score = 0.35
    reasons: list[str] = ["base 0.35 (primary report)"]
    extra_independent = max(0, independent_count - 1)
    if extra_independent > 0:
        bonus = min(0.30, extra_independent * 0.15)
        score += bonus
        reasons.append(f"+{bonus:.2f} ({extra_independent} independent witness report(s))")
    if gps_sources:
        score += 0.10
        reasons.append("+0.10 (GPS present)")
    if any(s.location_text and s.location_text.strip() for s in sources):
        score += 0.05
        reasons.append("+0.05 (landmark/address present)")
    if not missing_info:
        score += 0.10
        reasons.append("+0.10 (no key fields missing)")
    if contradictions:
        penalty = min(0.45, len(contradictions) * 0.15)
        score -= penalty
        reasons.append(f"-{penalty:.2f} ({len(contradictions)} contradiction(s))")
    if duplicates:
        dup_penalty = min(0.10, len(duplicates) * 0.05)
        score -= dup_penalty
        reasons.append(f"-{dup_penalty:.2f} ({len(duplicates)} duplicate flag(s))")

    score = round(max(0.05, min(0.95, score)), 2)
    confidence_label = "high" if score >= 0.72 else "medium" if score >= 0.48 else "low"

    # 5. Evidence-based summary citing exact source refs (never invents facts!)
    summary_parts = [
        (
            f"Compared {len(sources)} source report(s) ({independent_count} independent, "
            f"{len(duplicates)} duplicate flag(s)) for incident {sources[0].ref_id}."
        ),
        f'Primary report [{sources[0].ref_id}] ({sources[0].category.value}): "{_excerpt(sources[0].text, 120)}"',
    ]
    for w in sources[1:5]:
        summary_parts.append(
            f'Witness [{w.ref_id}] ({w.category.value}): "{_excerpt(w.text, 120)}"'
        )
    if len(sources) > 5:
        summary_parts.append(f"...plus {len(sources) - 5} additional linked witness report(s).")

    if consistent_facts:
        summary_parts.append(
            f"Corroborated {len(consistent_facts)} consistent fact(s): "
            + ", ".join(f.field for f in consistent_facts)
            + "."
        )

    if contradictions:
        summary_parts.append(
            f"Flagged {len(contradictions)} potential contradiction(s) requiring coordinator verification."
        )
    else:
        summary_parts.append("No direct contradictions detected across the submitted text.")

    if missing_info:
        summary_parts.append(
            f"Missing {len(missing_info)} recommended detail(s): "
            + ", ".join(m.field for m in missing_info)
            + "."
        )

    status = "conflicts_detected" if contradictions else "reviewed"
    discrepancies_flat = [c.summary for c in contradictions]

    return ConflictAssessment(
        status=status,
        configured=True,
        conflict_count=len(contradictions),
        summary=" ".join(summary_parts),
        discrepancies=discrepancies_flat,
        analysis_mode=ANALYSIS_MODE,
        model_version=MODEL_VERSION,
        trigger_source=trigger_source,
        trigger_witness_id=trigger_witness_id,
        confidence_score=score,
        confidence_label=confidence_label,
        confidence_rationale="; ".join(reasons),
        contradictions=contradictions,
        duplicate_reports=duplicates,
        missing_information=missing_info,
        consistent_facts=consistent_facts,
        source_references=source_refs,
        requires_human_review=True,
        disclaimer=(
            "Advisory evidence comparison generated from submitted report text only "
            "(deterministic rule-based agent — no external LLM configured). "
            "NOT verified truth; human coordinator review is required."
        ),
        analyzed_at=datetime.now(timezone.utc),
    )
