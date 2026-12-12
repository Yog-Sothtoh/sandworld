"""Sandboxed Clingo ASP plugin runner with static safety guard and graded receipts.

Zone A infrastructure module:
- Statically rejects embedded scripting directives (#script, python, lua), external
  @-calls, and unsafe #include path traversal before invoking Clingo.
- Converts read-only WorldSnapshots into normalized ASP fact programs.
- Executes Clingo 5.8.3 with proper handle iteration (`for model in handle:` strictly
  before `handle.get()`), hard timeout interruption, and honest EvaluationReceipts.
"""

from __future__ import annotations

import math
import re
import threading
import time
from typing import Any

try:
    import clingo  # type: ignore[import-not-found]
    HAS_CLINGO = True
except ImportError:
    clingo = None  # type: ignore[assignment]
    HAS_CLINGO = False

from world_sandbox.kernel.laws import RuleDiagnostic, RuleProposal
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.temporal import is_active_at
from world_sandbox.runtime.evaluator_pipeline import (
    matches_branch_revision,
    resolve_branch_ancestors,
    resolve_revision_ancestors,
)

_RE_SCRIPT_DIRECTIVE = re.compile(r"#\s*script\b", re.IGNORECASE)
_RE_FORBIDDEN_LANG = re.compile(r"\b(python|lua)\b", re.IGNORECASE)
_RE_EXTERNAL_AT_CALL = re.compile(r"@")
_RE_INCLUDE_DIRECTIVE = re.compile(r"#\s*include\b", re.IGNORECASE)
_RE_VIOLATION_ATOM = re.compile(r"^(violation|warning|info)\((.*)\)$")


def _strip_comments_and_strings(text: str) -> str:
    """Single-pass state-machine lexer aligned with Clingo lexical precedence.

    Lexical priority in normal code state:
    1. Double-quoted string literals (supporting `\"` and `\\` escapes; unescaped
       newlines terminate an unclosed string so subsequent lines remain visible as code).
    2. Nested `%* ... *%` block comments.
    3. `% ... \n` line comments.

    Replaces string literals with `""` and comments with `" "` so only pure ASP code
    tokens remain for static security inspection.
    """
    out: list[str] = []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        # 1. Double-quoted string literal
        if ch == '"':
            i += 1
            out.append('""')
            while i < n:
                sc = text[i]
                if sc == "\\":
                    i += 2
                elif sc == '"':
                    i += 1
                    break
                elif sc == "\n":
                    # Clingo strings cannot span raw unescaped newlines; leave '\n' for normal scan
                    break
                else:
                    i += 1
            continue

        # 2. Nested block comment `%* ... *%`
        if ch == "%" and i + 1 < n and text[i + 1] == "*":
            depth = 1
            i += 2
            out.append(" ")
            while i < n and depth > 0:
                if text[i] == "%" and i + 1 < n and text[i + 1] == "*":
                    depth += 1
                    i += 2
                elif text[i] == "*" and i + 1 < n and text[i + 1] == "%":
                    depth -= 1
                    i += 2
                else:
                    i += 1
            continue

        # 3. Line comment `% ... \n`
        if ch == "%":
            i += 1
            out.append(" ")
            while i < n and text[i] != "\n":
                i += 1
            continue

        out.append(ch)
        i += 1
    return "".join(out)


def validate_asp_rules_static(rules_lp: str) -> list[str]:
    """Statically inspect an ASP rule program for forbidden scripting or file access.

    Uses a single-pass Clingo-aligned lexer to strip quoted strings and (nested) comments
    before checking the pure code token stream for:
    - `#script` directives
    - `python` or `lua` scripting keywords
    - `@` external function call syntax
    - `#include` directives

    Returns a list of human-readable violation strings (empty list means safe).
    """
    if not isinstance(rules_lp, str):
        return ["ASP rules must be a string."]

    violations: list[str] = []
    code_only = _strip_comments_and_strings(rules_lp)

    if _RE_SCRIPT_DIRECTIVE.search(code_only):
        violations.append("Forbidden '#script' directive detected in ASP rules.")

    for match in _RE_FORBIDDEN_LANG.finditer(code_only):
        lang = match.group(1).lower()
        msg = f"Forbidden scripting keyword '{lang}' detected in ASP rules."
        if msg not in violations:
            violations.append(msg)

    if _RE_EXTERNAL_AT_CALL.search(code_only):
        violations.append("Forbidden external '@' function call syntax detected in ASP rules.")

    if _RE_INCLUDE_DIRECTIVE.search(code_only):
        violations.append("Forbidden '#include' directive detected in ASP rules.")

    return violations


def asp_quote(value: Any) -> str:
    """Safely format a Python scalar as a Clingo double-quoted string literal."""
    text = str(value)
    escaped = (
        text.replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("\n", "\\n")
        .replace("\r", "")
    )
    return f'"{escaped}"'


def asp_int(value: Any, *, scale: int = 1) -> int:
    """Convert numeric scalar to integer scaled by `scale` for exact ASP arithmetic."""
    try:
        scaled = float(value) * scale
        if not math.isfinite(scaled):
            return 0
        return int(round(scaled))
    except (TypeError, ValueError, OverflowError):
        return 0


def asp_fact(predicate: str, *args: Any) -> str:
    """Format a safe ground ASP fact `<predicate>(arg1, arg2, ...).`."""
    encoded: list[str] = []
    for arg in args:
        if isinstance(arg, bool):
            encoded.append("1" if arg else "0")
        elif isinstance(arg, int):
            encoded.append(str(arg))
        elif isinstance(arg, float):
            scaled = arg * 1000
            if not math.isfinite(arg) or not math.isfinite(scaled):
                encoded.append("0")
            else:
                encoded.append(str(int(round(scaled))))
        else:
            encoded.append(asp_quote(arg))
    return f"{predicate}({', '.join(encoded)})."


def _matches_branch_rev(
    rec: dict[str, Any],
    *,
    branch_id: str | None,
    revision_id: str | None,
    snapshot: dict[str, Any] | None = None,
    branch_ancestors: set[str] | None = None,
    revision_ancestors: set[str] | None = None,
) -> bool:
    return matches_branch_revision(
        rec,
        branch_id=branch_id,
        revision_id=revision_id,
        snapshot=snapshot,
        branch_ancestors=branch_ancestors,
        revision_ancestors=revision_ancestors,
    )


def _in_time(rec: dict[str, Any], t: float | None) -> bool:
    if t is None:
        return True
    vf = rec.get("valid_from")
    vt = rec.get("valid_to")
    vf_f = float(vf) if vf is not None else None
    vt_f = float(vt) if vt is not None else None
    return is_active_at(vf_f, vt_f, t, inclusive_end=True)


def snapshot_to_asp_facts(
    snapshot: dict[str, Any],
    *,
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
) -> str:
    """Compile a read-only WorldSnapshot into normalized ground Clingo facts."""
    lines: list[str] = []
    b_anc = resolve_branch_ancestors(snapshot, branch_id)
    r_anc = resolve_revision_ancestors(snapshot, revision_id) if revision_id is not None else None

    for ent in snapshot.get("entities") or []:
        if not isinstance(ent, dict):
            continue
        if not _matches_branch_rev(ent, branch_id=branch_id, revision_id=revision_id, branch_ancestors=b_anc, revision_ancestors=r_anc):
            continue
        if not _in_time(ent, t):
            continue
        eid = str(ent.get("entity_id") or ent.get("id") or "")
        if not eid:
            continue
        lines.append(
            asp_fact(
                "entity",
                eid,
                str(ent.get("entity_type") or "generic"),
                str(ent.get("domain_id") or "default"),
            )
        )
        lines.append(
            asp_fact(
                "entity_meta",
                eid,
                1 if ent.get("in_world_exists", True) else 0,
                str(ent.get("ontological_mode") or "existent"),
                str(ent.get("predication_policy") or "normal"),
            )
        )
        attrs = ent.get("attrs") or {}
        geo = attrs.get("geo") if isinstance(attrs, dict) else None
        if isinstance(geo, dict) and geo.get("lat") is not None and geo.get("lon") is not None:
            lines.append(
                asp_fact(
                    "geo_pos",
                    eid,
                    asp_int(geo.get("lat"), scale=1000),
                    asp_int(geo.get("lon"), scale=1000),
                    asp_int(geo.get("alt_m", 0.0), scale=1),
                )
            )
        lines.append(asp_fact("entity_plane", eid, str(ent.get("plane_id") or "objective")))

    for cap in snapshot.get("capabilities") or []:
        if not isinstance(cap, dict):
            continue
        if not _matches_branch_rev(cap, branch_id=branch_id, revision_id=revision_id, branch_ancestors=b_anc, revision_ancestors=r_anc):
            continue
        if not _in_time(cap, t):
            continue
        eid = str(cap.get("entity_id") or "")
        ctype = str(cap.get("capability_type") or "")
        if not eid or not ctype:
            continue
        lines.append(asp_fact("capability", eid, ctype, str(cap.get("scope_ref") or "self")))
        cfg = cap.get("config") or {}
        if ctype == "Passage" and cfg.get("from_id") and cfg.get("to_id"):
            status = str(cfg.get("status") or "open")
            lines.append(asp_fact("passage", str(cfg["from_id"]), str(cfg["to_id"]), status))
            if cfg.get("bidirectional", True):
                lines.append(asp_fact("passage", str(cfg["to_id"]), str(cfg["from_id"]), status))
        elif ctype == "ResourceField" and cfg.get("name") is not None:
            lines.append(
                asp_fact(
                    "resource_field",
                    eid,
                    str(cfg.get("name")),
                    asp_int(cfg.get("value", 0.0), scale=1000),
                )
            )

    for anchor in snapshot.get("spatial_anchors") or []:
        if not isinstance(anchor, dict):
            continue
        if not _matches_branch_rev(anchor, branch_id=branch_id, revision_id=revision_id, branch_ancestors=b_anc, revision_ancestors=r_anc):
            continue
        if not _in_time(anchor, t):
            continue
        eid = str(anchor.get("entity_id") or "")
        cid = anchor.get("container_id")
        if eid and cid:
            vf = asp_int(anchor.get("valid_from", 0.0), scale=1000) if anchor.get("valid_from") is not None else 0
            vt = asp_int(anchor.get("valid_to"), scale=1000) if anchor.get("valid_to") is not None else 999999999
            lines.append(asp_fact("located_in", eid, str(cid), vf))
            lines.append(asp_fact("located_in_interval", eid, str(cid), vf, vt))
            lines.append(
                asp_fact(
                    "anchor_meta",
                    str(anchor.get("anchor_id") or ""),
                    eid,
                    str(cid),
                    int(anchor.get("stratum") or 0),
                    str(anchor.get("precision_mode") or "exact"),
                    str(anchor.get("plane_id") or "objective"),
                )
            )

    for st in snapshot.get("states") or []:
        if not isinstance(st, dict):
            continue
        if not _matches_branch_rev(st, branch_id=branch_id, revision_id=revision_id, branch_ancestors=b_anc, revision_ancestors=r_anc):
            continue
        if not _in_time(st, t):
            continue
        eid = str(st.get("entity_id") or "")
        mid = str(st.get("machine_id") or "")
        if eid and mid:
            vf = asp_int(st.get("valid_from", 0.0), scale=1000) if st.get("valid_from") is not None else 0
            vt = asp_int(st.get("valid_to"), scale=1000) if st.get("valid_to") is not None else 999999999
            lines.append(asp_fact("entity_state", eid, mid, str(st.get("value")), vf))
            lines.append(asp_fact("entity_state_interval", eid, mid, str(st.get("value")), vf, vt))

    for edge in snapshot.get("edges") or []:
        if not isinstance(edge, dict):
            continue
        if not _matches_branch_rev(edge, branch_id=branch_id, revision_id=revision_id, branch_ancestors=b_anc, revision_ancestors=r_anc):
            continue
        if not _in_time(edge, t):
            continue
        src = str(edge.get("source_id") or "")
        dst = str(edge.get("target_id") or "")
        if not src or not dst:
            continue
        lines.append(
            asp_fact(
                "relation_edge",
                str(edge.get("edge_id") or ""),
                str(edge.get("projection") or "relation"),
                src,
                dst,
                str(edge.get("status") or "open"),
            )
        )
        ef = asp_int(edge.get("valid_from", 0.0), scale=1000) if edge.get("valid_from") is not None else 0
        et = asp_int(edge.get("valid_to"), scale=1000) if edge.get("valid_to") is not None else 999999999
        lines.append(
            asp_fact(
                "relation_edge_interval",
                str(edge.get("edge_id") or ""),
                str(edge.get("projection") or "relation"),
                src,
                dst,
                ef,
                et,
            )
        )
        emeta = edge.get("metadata") if isinstance(edge.get("metadata"), dict) else {}
        lines.append(
            asp_fact(
                "edge_meta",
                str(edge.get("edge_id") or ""),
                str(edge.get("cause_role") or emeta.get("cause_role") or ""),
                str(edge.get("explanatory_role") or emeta.get("explanatory_role") or ""),
                str(edge.get("plane_id") or "objective"),
                str(edge.get("modality") or emeta.get("modality") or "actual"),
            )
        )

    for claim in snapshot.get("claims") or []:
        if not isinstance(claim, dict):
            continue
        if not _matches_branch_rev(claim, branch_id=branch_id, revision_id=revision_id, branch_ancestors=b_anc, revision_ancestors=r_anc):
            continue
        if not _in_time(claim, t):
            continue
        lines.append(
            asp_fact(
                "claim",
                str(claim.get("claim_id") or ""),
                str(claim.get("subject_id") or ""),
                str(claim.get("predicate") or ""),
                str(claim.get("value")),
                str(claim.get("truth_value") or "true"),
            )
        )
        cf = asp_int(claim.get("valid_from", 0.0), scale=1000) if claim.get("valid_from") is not None else 0
        ct = asp_int(claim.get("valid_to"), scale=1000) if claim.get("valid_to") is not None else 999999999
        lines.append(
            asp_fact(
                "claim_meta",
                str(claim.get("claim_id") or ""),
                str(claim.get("source_id") or ""),
                cf,
                ct,
            )
        )
        lines.append(
            asp_fact(
                "claim_modality",
                str(claim.get("claim_id") or ""),
                str(claim.get("modality") or "actual"),
                str(claim.get("plane_id") or "objective"),
            )
        )

    for he in snapshot.get("hyperedges") or []:
        if not isinstance(he, dict):
            continue
        if not _matches_branch_rev(
            he,
            branch_id=branch_id,
            revision_id=revision_id,
            branch_ancestors=b_anc,
            revision_ancestors=r_anc,
        ):
            continue
        if not _in_time(he, t):
            continue
        hid = str(he.get("hyperedge_id") or "")
        if not hid:
            continue
        cid = str(he.get("contract_id") or "hyperrelation")
        lines.append(asp_fact("hyperedge", hid, cid))
        raw_roles = he.get("role_bindings") or {}
        if isinstance(raw_roles, dict):
            for role_name, raw_members in raw_roles.items():
                rname = str(role_name)
                if isinstance(raw_members, (list, tuple, set)):
                    members = [str(m) for m in raw_members if m is not None and str(m)]
                elif raw_members is not None and str(raw_members):
                    members = [str(raw_members)]
                else:
                    members = []
                for member_id in members:
                    lines.append(asp_fact("hyperedge_role", hid, rname, member_id))

    for ev in snapshot.get("events") or []:
        if not isinstance(ev, dict):
            continue
        if not _matches_branch_rev(
            ev,
            branch_id=branch_id,
            revision_id=revision_id,
            branch_ancestors=b_anc,
            revision_ancestors=r_anc,
        ):
            continue
        ev_id = str(ev.get("event_id") or "")
        if not ev_id:
            continue
        t0_raw = ev.get("occurred_at")
        t1_raw = ev.get("occurred_end") if ev.get("occurred_end") is not None else t0_raw
        if t is not None and t0_raw is not None:
            t0_f = float(t0_raw)
            t1_f = float(t1_raw) if t1_raw is not None else t0_f
            if not is_active_at(t0_f, t1_f, t, inclusive_end=True):
                continue
        scope_id = str(ev.get("scope_entity_id") or "")
        t0_ms = asp_int(t0_raw, scale=1000) if t0_raw is not None else 0
        t1_ms = asp_int(t1_raw, scale=1000) if t1_raw is not None else t0_ms
        lines.append(asp_fact("event_span", ev_id, scope_id, t0_ms, t1_ms))
        for part_id in ev.get("participant_ids") or []:
            if part_id is not None and str(part_id):
                lines.append(asp_fact("event_participant", ev_id, str(part_id)))
        ev_pt = ev.get("proper_time")
        ev_pt_ms = asp_int(ev_pt, scale=1000) if ev_pt is not None else -1
        lines.append(
            asp_fact(
                "event_meta",
                ev_id,
                str(ev.get("plane_id") or "objective"),
                str(ev.get("modality") or "actual"),
                ev_pt_ms,
            )
        )

    for tr in snapshot.get("temporal_regimes") or []:
        if not isinstance(tr, dict):
            continue
        if not _matches_branch_rev(tr, branch_id=branch_id, revision_id=revision_id, branch_ancestors=b_anc, revision_ancestors=r_anc):
            continue
        did = str(tr.get("domain_id") or "")
        if did:
            lines.append(
                asp_fact(
                    "temporal_regime",
                    did,
                    str(tr.get("regime") or "linear"),
                    asp_int(tr.get("time_dilation_rate", 1.0), scale=1000),
                )
            )

    for stc in snapshot.get("stances") or []:
        if not isinstance(stc, dict):
            continue
        if not _matches_branch_rev(stc, branch_id=branch_id, revision_id=revision_id, branch_ancestors=b_anc, revision_ancestors=r_anc):
            continue
        if not _in_time(stc, t):
            continue
        sid = str(stc.get("stance_id") or "")
        obs = str(stc.get("observer_id") or "")
        tgt = str(stc.get("target_id") or stc.get("claim_id") or stc.get("subject_id") or "")
        if obs and tgt:
            lines.append(asp_fact("epistemic_stance", sid, obs, tgt, str(stc.get("stance") or "believe")))

    for rm in snapshot.get("redactions") or []:
        if not isinstance(rm, dict):
            continue
        if not _matches_branch_rev(rm, branch_id=branch_id, revision_id=revision_id, branch_ancestors=b_anc, revision_ancestors=r_anc):
            continue
        if not _in_time(rm, t):
            continue
        mid = str(rm.get("mask_id") or "")
        tgt = str(rm.get("target_id") or "")
        if tgt:
            lines.append(asp_fact("redaction_mask", mid, tgt, str(rm.get("mask_mode") or "redact")))

    for sc in snapshot.get("scars") or []:
        if not isinstance(sc, dict):
            continue
        if not _matches_branch_rev(sc, branch_id=branch_id, revision_id=revision_id, branch_ancestors=b_anc, revision_ancestors=r_anc):
            continue
        sid = str(sc.get("scar_id") or "")
        obs = str(sc.get("observer_id") or "")
        frev = str(sc.get("from_revision_id") or "")
        subj = str(sc.get("subject_id") or "")
        if obs:
            lines.append(asp_fact("residual_scar", sid, obs, frev, subj))

    for mp in snapshot.get("morphisms") or []:
        if not isinstance(mp, dict):
            continue
        if not _matches_branch_rev(mp, branch_id=branch_id, revision_id=revision_id, branch_ancestors=b_anc, revision_ancestors=r_anc):
            continue
        if not _in_time(mp, t):
            continue
        mpid = str(mp.get("morphism_id") or "")
        src = str(mp.get("source_id") or "")
        tgt = str(mp.get("target_id") or mp.get("target_observer_class") or "")
        if src:
            lines.append(
                asp_fact(
                    "morphism_fact",
                    mpid,
                    src,
                    tgt,
                    str(mp.get("kind") or "morphism"),
                    str(mp.get("fidelity") or "lossy"),
                )
            )

    for ln in snapshot.get("lineages") or []:
        if not isinstance(ln, dict):
            continue
        if not _matches_branch_rev(ln, branch_id=branch_id, revision_id=revision_id, branch_ancestors=b_anc, revision_ancestors=r_anc):
            continue
        lid = str(ln.get("lineage_id") or "")
        src = str(ln.get("source_id") or ln.get("parent_id") or "")
        tgt = str(ln.get("target_id") or ln.get("child_id") or "")
        if src and tgt:
            lines.append(asp_fact("lineage_fact", lid, str(ln.get("relation_kind") or ln.get("kind") or "derived_from"), src, tgt))

    return "\n".join(lines) + ("\n" if lines else "")


def run_asp_program(
    facts_lp: str,
    rules_lp: str,
    *,
    max_models: int = 1,
    timeout_ms: int = 2000,
) -> tuple[list[list[str]], EvaluationReceipt]:
    """Execute a Clingo ASP program safely with static guard, timeout, and receipt.

    CRITICAL Clingo 5.8.3 contract:
    Always iterate `for model in handle:` BEFORE calling `handle.get()`.
    Calling `handle.get()` prior to iteration exhausts the handle and yields zero models.
    """
    started = time.perf_counter()

    # Enforce static safety guard on rules (and prevent script injection via facts too)
    rule_violations = validate_asp_rules_static(rules_lp)
    fact_violations = validate_asp_rules_static(facts_lp)
    all_violations = [*rule_violations, *[f"(facts) {v}" for v in fact_violations]]
    if all_violations:
        return (
            [],
            EvaluationReceipt(
                status="unsupported",
                witness=all_violations,
                details={
                    "reason": "static_asp_guard_rejected",
                    "violations": all_violations,
                    "elapsed_ms": round((time.perf_counter() - started) * 1000.0, 3),
                },
            ),
        )

    if not HAS_CLINGO or clingo is None:
        return (
            [],
            EvaluationReceipt(
                status="unsupported",
                assumptions=["clingo is not installed; ASP program evaluation skipped"],
                details={
                    "reason": "clingo_not_installed",
                    "clingo_available": False,
                    "models_returned": 0,
                    "elapsed_ms": round((time.perf_counter() - started) * 1000.0, 3),
                },
            ),
        )

    models_limit = max(0, int(max_models))
    timeout_sec = max(0.01, float(timeout_ms) / 1000.0)

    ctl_args = ["--warn=no-atom-undefined", f"--models={models_limit}"]
    ctl_messages: list[str] = []
    ctl = clingo.Control(ctl_args, logger=lambda _code, msg: ctl_messages.append(str(msg)))

    timed_out = False

    def _interrupt_solver() -> None:
        nonlocal timed_out
        timed_out = True
        try:
            ctl.interrupt()
        except Exception:
            pass

    timer = threading.Timer(timeout_sec, _interrupt_solver)
    timer.daemon = True

    models: list[list[str]] = []
    solve_result: Any = None
    try:
        try:
            if facts_lp.strip():
                ctl.add("base", [], facts_lp)
            if rules_lp.strip():
                ctl.add("base", [], rules_lp)
        except RuntimeError as exc:
            return (
                [],
                EvaluationReceipt(
                    status="counterexample",
                    witness=[str(exc)],
                    details={
                        "reason": "asp_grounding_or_syntax_error",
                        "error": str(exc),
                        "elapsed_ms": round((time.perf_counter() - started) * 1000.0, 3),
                    },
                ),
            )

        timer.start()
        try:
            ctl.ground([("base", [])])
        except RuntimeError as exc:
            return (
                [],
                EvaluationReceipt(
                    status="budget_exceeded" if timed_out else "counterexample",
                    witness=[str(exc)],
                    details={
                        "reason": "asp_grounding_timeout" if timed_out else "asp_grounding_or_syntax_error",
                        "error": str(exc),
                        "timed_out": timed_out,
                        "elapsed_ms": round((time.perf_counter() - started) * 1000.0, 3),
                    },
                ),
            )

        if timed_out:
            return (
                [],
                EvaluationReceipt(
                    status="budget_exceeded",
                    witness=["ASP grounding timed out."],
                    details={
                        "reason": "asp_grounding_timeout",
                        "timed_out": True,
                        "models_returned": 0,
                        "elapsed_ms": round((time.perf_counter() - started) * 1000.0, 3),
                    },
                ),
            )

        try:
            with ctl.solve(yield_=True) as handle:
                for model in handle:
                    atoms = sorted(str(sym) for sym in model.symbols(shown=True))
                    models.append(atoms)
                    if models_limit > 0 and len(models) >= models_limit:
                        break
                solve_result = handle.get()
        except RuntimeError as exc:
            return (
                models,
                EvaluationReceipt(
                    status="budget_exceeded" if timed_out else "counterexample",
                    witness=[str(exc)],
                    details={
                        "reason": "asp_solve_error",
                        "error": str(exc),
                        "timed_out": timed_out,
                        "models_returned": len(models),
                        "elapsed_ms": round((time.perf_counter() - started) * 1000.0, 3),
                    },
                ),
            )
    finally:
        timer.cancel()

    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 3)

    if timed_out or (solve_result is not None and solve_result.interrupted and not models):
        status = "budget_exceeded"
    elif solve_result is not None and solve_result.unsatisfiable:
        status = "counterexample"
    elif solve_result is not None and solve_result.satisfiable:
        status = "verified"
    else:
        status = "unknown"

    receipt = EvaluationReceipt(
        status=status,
        details={
            "clingo_version": clingo.__version__,
            "models_returned": len(models),
            "max_models": models_limit,
            "satisfiable": bool(solve_result.satisfiable) if solve_result is not None else False,
            "unsatisfiable": bool(solve_result.unsatisfiable) if solve_result is not None else False,
            "exhausted": bool(solve_result.exhausted) if solve_result is not None else False,
            "interrupted": bool(solve_result.interrupted) if solve_result is not None else False,
            "timed_out": timed_out,
            "elapsed_ms": elapsed_ms,
        },
    )
    return models, receipt


def _split_asp_args(inner: str) -> list[str]:
    """Split top-level comma-separated arguments of a ground ASP atom."""
    parts: list[str] = []
    buf: list[str] = []
    depth = 0
    in_str = False
    esc = False
    for ch in inner:
        if esc:
            buf.append(ch)
            esc = False
            continue
        if ch == "\\" and in_str:
            buf.append(ch)
            esc = True
            continue
        if ch == '"':
            in_str = not in_str
            buf.append(ch)
            continue
        if not in_str:
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth = max(0, depth - 1)
            elif ch == "," and depth == 0:
                parts.append("".join(buf).strip())
                buf = []
                continue
        buf.append(ch)
    if buf:
        parts.append("".join(buf).strip())
    return parts


def _unquote_asp_term(term: str) -> str:
    s = term.strip()
    if len(s) >= 2 and s[0] == '"' and s[-1] == '"':
        inner = s[1:-1]
        out: list[str] = []
        i = 0
        n = len(inner)
        while i < n:
            if inner[i] == "\\" and i + 1 < n:
                nxt = inner[i + 1]
                if nxt == "n":
                    out.append("\n")
                elif nxt == '"':
                    out.append('"')
                elif nxt == "\\":
                    out.append("\\")
                else:
                    out.append("\\")
                    out.append(nxt)
                i += 2
            else:
                out.append(inner[i])
                i += 1
        return "".join(out)
    return s


def parse_asp_diagnostics(
    models: list[list[str]],
    *,
    rule_id: str = "asp_rule",
) -> list[RuleDiagnostic]:
    """Extract `violation(...)`, `warning(...)`, `info(...)` atoms into RuleDiagnostics."""
    if not models:
        return []
    diags: list[RuleDiagnostic] = []
    seen: set[tuple[str, str, tuple[str, ...]]] = set()
    for atom in models[0]:
        m = _RE_VIOLATION_ATOM.match(atom)
        if not m:
            continue
        kind = m.group(1)
        args = [_unquote_asp_term(a) for a in _split_asp_args(m.group(2))]
        severity = "error" if kind == "violation" else kind
        code = args[0] if len(args) >= 1 and args[0] else "ASP_VIOLATION"
        entity_ids = [args[1]] if len(args) >= 2 and args[1] else []
        if len(args) >= 4:
            # e.g. violation(code, entity_a, entity_b, detail)
            if args[2] and args[2] not in entity_ids:
                entity_ids.append(args[2])
            message = f"{code}: {', '.join(args[1:])}"
        elif len(args) == 3:
            message = f"{code}: {args[1]} ({args[2]})"
        elif len(args) == 2:
            message = f"{code}: {args[1]}"
        else:
            message = code

        dedup_key = (code, severity, tuple(args))
        if dedup_key in seen:
            continue
        seen.add(dedup_key)
        diags.append(
            RuleDiagnostic(
                code=code,
                severity=severity,
                message=message,
                entity_ids=entity_ids,
                rule_id=rule_id,
                receipt_status="counterexample" if severity == "error" else "verified",
            )
        )
    return diags


def evaluate_asp_plugin(
    snapshot: dict[str, Any],
    rules_lp: str,
    context: dict[str, Any] | None = None,
) -> tuple[list[RuleDiagnostic], list[RuleProposal], EvaluationReceipt]:
    """EvaluatorPipeline-compatible adapter running a declarative ASP rule program."""
    ctx = context or {}
    t = ctx.get("t")
    branch_id = str(ctx.get("branch_id") or "main")
    revision_id = ctx.get("revision_id")
    plugin_id = str(ctx.get("plugin_id") or "asp_plugin")
    timeout_ms = int(ctx.get("timeout_ms") or 2000)

    facts_lp = snapshot_to_asp_facts(
        snapshot,
        t=t,
        branch_id=branch_id,
        revision_id=revision_id,
    )
    models, receipt = run_asp_program(facts_lp, rules_lp, max_models=1, timeout_ms=timeout_ms)
    diags = parse_asp_diagnostics(models, rule_id=f"asp:{plugin_id}")
    if any(d.severity == "error" for d in diags):
        receipt.elevate_status("counterexample")
    return diags, [], receipt
