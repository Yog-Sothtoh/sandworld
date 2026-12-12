"""Dynamic LawScopeBinding evaluator pipeline with hard budgets and arbitration.

Zone A infrastructure adapter:
- Dynamically resolves active `LawScopeBinding` entries for `(scope_ref, t, branch_id,
  revision_id)`, checking `source_handle_id` ontological/record state and declarative or
  callable `activation_condition` predicates.
- Executes pure-snapshot evaluators with isolated snapshot copies, hard step/time budgets,
  and deterministic RNG seeding (`random.Random(seed)`).
- Applies explicit `exemption_proofs` with full audit trail in `EvaluationReceipt`.
- Arbitrates concurrent evaluators via `priority_layered | strict_veto |
  branch_or_paraconsistent` using Layer 0 kernel `arbitrate_diagnostics`.
"""

from __future__ import annotations

import copy
import inspect
import random
import time
import uuid
from typing import Any, Callable

import world_sandbox.kernel.grounding as _grounding_mod
from world_sandbox.kernel.laws import (
    LawScopeBinding,
    RuleDiagnostic,
    RuleProposal,
    arbitrate_diagnostics,
    evaluate_law_cascade,
)
from world_sandbox.kernel.receipt import EvaluationReceipt


class BudgetExceededError(RuntimeError):
    """Raised internally when evaluator execution exceeds step or wall-clock budget."""


class EvalBudget:
    """Hard step and elapsed wall-clock budget guard for pure-snapshot evaluators."""

    def __init__(self, *, max_steps: int = 1000, time_budget_ms: float = 2000.0) -> None:
        self.max_steps = max(1, int(max_steps))
        self.time_budget_ms = max(0.1, float(time_budget_ms))
        self.steps_used = 0
        self._started = time.perf_counter()

    def elapsed_ms(self) -> float:
        return (time.perf_counter() - self._started) * 1000.0

    def remaining_steps(self) -> int:
        return max(0, self.max_steps - self.steps_used)

    def check_time(self) -> None:
        elapsed = self.elapsed_ms()
        if elapsed > self.time_budget_ms:
            raise BudgetExceededError(
                f"Evaluator time budget exceeded ({elapsed:.2f}ms > {self.time_budget_ms:.2f}ms)"
            )

    def consume(self, steps: int = 1) -> None:
        self.steps_used += max(1, int(steps))
        if self.steps_used > self.max_steps:
            raise BudgetExceededError(
                f"Evaluator step budget exceeded ({self.steps_used} > {self.max_steps})"
            )
        self.check_time()


def _in_time_window(rec: dict[str, Any], t: float | None) -> bool:
    if t is None:
        return True
    vf = rec.get("valid_from")
    vt = rec.get("valid_to")
    if vf is not None and float(t) < float(vf):
        return False
    if vt is not None and float(t) > float(vt):
        return False
    return True


def resolve_revision_ancestors(
    snapshot: dict[str, Any] | None,
    revision_id: str | None,
) -> set[str]:
    """Return the full ancestor set for `revision_id` walking `parent_revision_id` links.

    Always includes `revision_id` itself and baseline `"rev_0"` (cycle-safe).
    """
    if revision_id is None:
        return set()
    target = str(revision_id)
    parent_of: dict[str, str | None] = {}
    if isinstance(snapshot, dict):
        for rev in snapshot.get("revisions") or []:
            if not isinstance(rev, dict):
                continue
            rid = rev.get("revision_id")
            if not rid:
                continue
            pid = rev.get("parent_revision_id")
            parent_of[str(rid)] = str(pid) if pid is not None and str(pid) != "" else None

    ancestors: set[str] = set()
    cur: str | None = target
    while cur and cur not in ancestors:
        ancestors.add(cur)
        cur = parent_of.get(cur)
    ancestors.add("rev_0")
    return ancestors


def revision_lineage_rank(
    snapshot: dict[str, Any] | None,
    revision_id: str | None,
) -> dict[str, int]:
    """Return specificity rank along the revision chain (higher = closer to target revision)."""
    if revision_id is None:
        return {"rev_0": 0}
    target = str(revision_id)
    parent_of: dict[str, str | None] = {}
    if isinstance(snapshot, dict):
        for rev in snapshot.get("revisions") or []:
            if isinstance(rev, dict) and rev.get("revision_id"):
                pid = rev.get("parent_revision_id")
                parent_of[str(rev["revision_id"])] = (
                    str(pid) if pid is not None and str(pid) != "" else None
                )
    chain: list[str] = []
    seen: set[str] = set()
    cur: str | None = target
    while cur and cur not in seen:
        seen.add(cur)
        chain.append(cur)
        cur = parent_of.get(cur)
    if "rev_0" not in seen:
        chain.append("rev_0")
    # chain[0] is target (highest rank), chain[-1] is root (rank 0)
    total = len(chain)
    return {rid: total - idx for idx, rid in enumerate(chain)}


def resolve_branch_ancestors(
    snapshot: dict[str, Any] | None,
    branch_id: str | None,
) -> set[str]:
    """Return the full ancestor set for `branch_id` walking `parent_branch_id` links (cycle-safe)."""
    if branch_id is None:
        return set()
    target = str(branch_id)
    parent_of: dict[str, str | None] = {}
    if isinstance(snapshot, dict):
        for br in snapshot.get("branches") or []:
            if not isinstance(br, dict):
                continue
            bid = br.get("branch_id")
            if not bid:
                continue
            pid = br.get("parent_branch_id")
            parent_of[str(bid)] = str(pid) if pid is not None and str(pid) != "" else None

    ancestors: set[str] = set()
    cur: str | None = target
    while cur and cur not in ancestors:
        ancestors.add(cur)
        cur = parent_of.get(cur)
    return ancestors


def branch_lineage_rank(
    snapshot: dict[str, Any] | None,
    branch_id: str | None,
) -> dict[str, int]:
    """Return specificity rank along the branch chain (higher = closer to target branch)."""
    if branch_id is None:
        return {}
    target = str(branch_id)
    parent_of: dict[str, str | None] = {}
    if isinstance(snapshot, dict):
        for br in snapshot.get("branches") or []:
            if isinstance(br, dict) and br.get("branch_id"):
                pid = br.get("parent_branch_id")
                parent_of[str(br["branch_id"])] = (
                    str(pid) if pid is not None and str(pid) != "" else None
                )
    chain: list[str] = []
    seen: set[str] = set()
    cur: str | None = target
    while cur and cur not in seen:
        seen.add(cur)
        chain.append(cur)
        cur = parent_of.get(cur)
    total = len(chain)
    return {bid: total - idx for idx, bid in enumerate(chain)}


def matches_branch_revision(
    rec: dict[str, Any],
    *,
    branch_id: str | None,
    revision_id: str | None,
    snapshot: dict[str, Any] | None = None,
    branch_ancestors: set[str] | None = None,
    revision_ancestors: set[str] | None = None,
) -> bool:
    """Match a record against branch and revision ancestor chains."""
    if branch_id is not None:
        rb = rec.get("branch_id")
        if rb is not None:
            rb_s = str(rb)
            if rb_s != "*":
                allowed_b = (
                    branch_ancestors
                    if branch_ancestors is not None
                    else resolve_branch_ancestors(snapshot, branch_id)
                )
                if rb_s not in allowed_b:
                    return False
    if revision_id is not None:
        rr = rec.get("revision_id")
        if rr is not None:
            rr_s = str(rr)
            if rr_s != "*":
                allowed_r = (
                    revision_ancestors
                    if revision_ancestors is not None
                    else resolve_revision_ancestors(snapshot, revision_id)
                )
                if rr_s not in allowed_r:
                    return False
    return True


def _matches_branch_rev(
    rec: dict[str, Any],
    *,
    branch_id: str,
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


def _compare_numeric_or_value(actual: Any, op: str, expected: Any) -> bool:
    op_norm = str(op or "eq").strip().lower()
    if op_norm in ("eq", "==", "equals"):
        return actual == expected
    if op_norm in ("ne", "!=", "not_equals"):
        return actual != expected
    if op_norm == "in":
        return actual in (expected or [])
    if op_norm == "not_in":
        return actual not in (expected or [])
    if op_norm == "contains":
        if isinstance(actual, (list, tuple, set, str, dict)):
            return expected in actual
        return False
    if actual is None or expected is None:
        return False
    try:
        fa = float(actual)
        fe = float(expected)
    except (TypeError, ValueError):
        return False
    if op_norm in ("gt", ">"):
        return fa > fe
    if op_norm in ("gte", ">="):
        return fa >= fe
    if op_norm in ("lt", "<"):
        return fa < fe
    if op_norm in ("lte", "<="):
        return fa <= fe
    return False


def _find_entity(
    snapshot: dict[str, Any],
    entity_id: str,
    *,
    t: float | None,
    branch_id: str,
    revision_id: str | None,
) -> dict[str, Any] | None:
    b_anc = resolve_branch_ancestors(snapshot, branch_id)
    r_anc = resolve_revision_ancestors(snapshot, revision_id)
    b_rank = branch_lineage_rank(snapshot, branch_id)
    r_rank = revision_lineage_rank(snapshot, revision_id)
    best: dict[str, Any] | None = None
    best_key: tuple[int, int, float] = (-1, -1, float("-inf"))
    for ent in snapshot.get("entities", []):
        if not isinstance(ent, dict):
            continue
        eid = str(ent.get("entity_id") or ent.get("handle_id") or ent.get("id") or "")
        if eid != entity_id:
            continue
        if not _matches_branch_rev(
            ent,
            branch_id=branch_id,
            revision_id=revision_id,
            branch_ancestors=b_anc,
            revision_ancestors=r_anc,
        ):
            continue
        if not _in_time_window(ent, t):
            continue
        vf = float(ent["valid_from"]) if ent.get("valid_from") is not None else float("-inf")
        key = (
            b_rank.get(str(ent.get("branch_id") or branch_id), 0),
            r_rank.get(str(ent.get("revision_id") or "rev_0"), 0),
            vf,
        )
        if best is None or key >= best_key:
            best = ent
            best_key = key
    return best


def _find_state_value(
    snapshot: dict[str, Any],
    entity_id: str,
    machine_id: str,
    *,
    t: float | None,
    branch_id: str,
    revision_id: str | None,
) -> Any:
    b_anc = resolve_branch_ancestors(snapshot, branch_id)
    r_anc = resolve_revision_ancestors(snapshot, revision_id)
    b_rank = branch_lineage_rank(snapshot, branch_id)
    r_rank = revision_lineage_rank(snapshot, revision_id)
    best: dict[str, Any] | None = None
    best_key: tuple[int, int, float] = (-1, -1, float("-inf"))
    for st in snapshot.get("states", []):
        if not isinstance(st, dict):
            continue
        if str(st.get("entity_id") or "") != entity_id:
            continue
        if str(st.get("machine_id") or "") != machine_id:
            continue
        if not _matches_branch_rev(
            st,
            branch_id=branch_id,
            revision_id=revision_id,
            branch_ancestors=b_anc,
            revision_ancestors=r_anc,
        ):
            continue
        if not _in_time_window(st, t):
            continue
        vf = float(st["valid_from"]) if st.get("valid_from") is not None else float("-inf")
        key = (
            b_rank.get(str(st.get("branch_id") or branch_id), 0),
            r_rank.get(str(st.get("revision_id") or "rev_0"), 0),
            vf,
        )
        if best is None or key >= best_key:
            best = st
            best_key = key
    return best.get("value") if best is not None else None


def _find_resource_field_value(
    snapshot: dict[str, Any],
    entity_id: str,
    field_name: str,
    *,
    t: float | None,
    branch_id: str,
    revision_id: str | None,
) -> Any:
    b_anc = resolve_branch_ancestors(snapshot, branch_id)
    r_anc = resolve_revision_ancestors(snapshot, revision_id)
    b_rank = branch_lineage_rank(snapshot, branch_id)
    r_rank = revision_lineage_rank(snapshot, revision_id)
    best: dict[str, Any] | None = None
    best_key: tuple[int, int, float] = (-1, -1, float("-inf"))
    timed_points: dict[float, tuple[tuple[int, int], dict[str, Any]]] = {}

    for cap in snapshot.get("capabilities", []):
        if not isinstance(cap, dict):
            continue
        if cap.get("capability_type") != "ResourceField":
            continue
        if entity_id and str(cap.get("entity_id") or "") != entity_id:
            continue
        cfg = cap.get("config") or {}
        if field_name and str(cfg.get("name") or "") != field_name:
            continue
        if not _matches_branch_rev(
            cap,
            branch_id=branch_id,
            revision_id=revision_id,
            branch_ancestors=b_anc,
            revision_ancestors=r_anc,
        ):
            continue

        lineage_key = (
            b_rank.get(str(cap.get("branch_id") or branch_id), 0),
            r_rank.get(str(cap.get("revision_id") or "rev_0"), 0),
        )
        if cap.get("valid_from") is not None:
            vf_num = float(cap["valid_from"])
            prev_entry = timed_points.get(vf_num)
            if prev_entry is None or lineage_key >= prev_entry[0]:
                timed_points[vf_num] = (lineage_key, cap)

        if not _in_time_window(cap, t):
            continue
        vf = float(cap["valid_from"]) if cap.get("valid_from") is not None else float("-inf")
        key = (lineage_key[0], lineage_key[1], vf)
        if best is None or key >= best_key:
            best = cap
            best_key = key

    def _interp_mode(cap: dict[str, Any] | None) -> str:
        if not isinstance(cap, dict):
            return "step"
        cfg = cap.get("config") or {}
        return str(cfg.get("interpolation") or cap.get("interpolation") or "step").strip().lower()

    if t is not None and timed_points:
        query_t = float(t)
        sorted_times = sorted(timed_points.keys())
        prev_t: float | None = None
        next_t: float | None = None
        for pt in sorted_times:
            if pt <= query_t:
                prev_t = pt
            elif next_t is None:
                next_t = pt
                break

        if prev_t is not None and next_t is not None and prev_t < query_t < next_t:
            prev_cap = timed_points[prev_t][1]
            next_cap = timed_points[next_t][1]
            use_linear = (
                _interp_mode(best) == "linear"
                if best is not None
                else (_interp_mode(prev_cap) == "linear" or _interp_mode(next_cap) == "linear")
            )
            if use_linear:
                v0 = (prev_cap.get("config") or {}).get("value")
                v1 = (next_cap.get("config") or {}).get("value")
                if (
                    isinstance(v0, (int, float))
                    and not isinstance(v0, bool)
                    and isinstance(v1, (int, float))
                    and not isinstance(v1, bool)
                ):
                    ratio = (query_t - prev_t) / (next_t - prev_t)
                    return float(v0) + ratio * (float(v1) - float(v0))

    if best is None:
        return None
    return (best.get("config") or {}).get("value")


def evaluate_activation_condition(
    condition: Any,
    snapshot: dict[str, Any],
    *,
    source_handle_id: str | None,
    scope_ref: str,
    t: float | None,
    branch_id: str,
    revision_id: str | None,
    condition_evaluators: dict[str, Callable[..., bool]] | None = None,
) -> bool:
    """Evaluate a LawScopeBinding activation_condition against a read-only snapshot."""
    if condition is None or condition == {}:
        return True
    if isinstance(condition, bool):
        return condition
    if isinstance(condition, str):
        fn = (condition_evaluators or {}).get(condition)
        if callable(fn):
            return bool(
                fn(
                    snapshot,
                    source_handle_id=source_handle_id,
                    scope_ref=scope_ref,
                    t=t,
                    branch_id=branch_id,
                    revision_id=revision_id,
                )
            )
        return False

    if not isinstance(condition, dict):
        return False

    if "all" in condition:
        return all(
            evaluate_activation_condition(
                sub,
                snapshot,
                source_handle_id=source_handle_id,
                scope_ref=scope_ref,
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
                condition_evaluators=condition_evaluators,
            )
            for sub in (condition["all"] or [])
        )

    if "any" in condition:
        return any(
            evaluate_activation_condition(
                sub,
                snapshot,
                source_handle_id=source_handle_id,
                scope_ref=scope_ref,
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
                condition_evaluators=condition_evaluators,
            )
            for sub in (condition["any"] or [])
        )

    if "not" in condition:
        return not evaluate_activation_condition(
            condition["not"],
            snapshot,
            source_handle_id=source_handle_id,
            scope_ref=scope_ref,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
            condition_evaluators=condition_evaluators,
        )

    default_eid = str(condition.get("entity_id") or source_handle_id or scope_ref or "")

    # Check callable predicate
    if "predicate" in condition:
        fn = (condition_evaluators or {}).get(str(condition["predicate"]))
        if callable(fn):
            return bool(
                fn(
                    snapshot,
                    source_handle_id=source_handle_id,
                    scope_ref=scope_ref,
                    t=t,
                    branch_id=branch_id,
                    revision_id=revision_id,
                    args=condition.get("args") or {},
                )
            )
        return False

    # Check entity existence / ontological presence
    if "entity_exists" in condition:
        target_id = str(condition["entity_exists"])
        ent = _find_entity(snapshot, target_id, t=t, branch_id=branch_id, revision_id=revision_id)
        if ent is None or not ent.get("in_world_exists", True):
            return False

    if "in_world_exists" in condition:
        ent = _find_entity(snapshot, default_eid, t=t, branch_id=branch_id, revision_id=revision_id)
        actual_exists = bool(ent and ent.get("in_world_exists", True))
        if actual_exists != bool(condition["in_world_exists"]):
            return False

    # Check state machine condition
    if "state" in condition and isinstance(condition["state"], dict):
        spec = condition["state"]
        eid = str(spec.get("entity_id") or default_eid)
        mid = str(spec.get("machine_id") or "")
        actual = _find_state_value(snapshot, eid, mid, t=t, branch_id=branch_id, revision_id=revision_id)
        if "equals" in spec and actual != spec["equals"]:
            return False
        if "not_equals" in spec and actual == spec["not_equals"]:
            return False
        if "in" in spec and actual not in (spec["in"] or []):
            return False
        if "op" in spec and not _compare_numeric_or_value(actual, spec["op"], spec.get("value")):
            return False

    if "state_equals" in condition and isinstance(condition["state_equals"], dict):
        spec = condition["state_equals"]
        eid = str(spec.get("entity_id") or default_eid)
        mid = str(spec.get("machine_id") or "")
        actual = _find_state_value(snapshot, eid, mid, t=t, branch_id=branch_id, revision_id=revision_id)
        if actual != spec.get("value"):
            return False

    # Check attribute condition
    if "attr" in condition and isinstance(condition["attr"], dict):
        spec = condition["attr"]
        eid = str(spec.get("entity_id") or default_eid)
        ent = _find_entity(snapshot, eid, t=t, branch_id=branch_id, revision_id=revision_id)
        if ent is None:
            return False
        key = str(spec.get("key") or "")
        attrs = ent.get("attrs") or {}
        actual = attrs.get(key) if key in attrs else ent.get(key)
        op = str(spec.get("op") or "eq")
        if not _compare_numeric_or_value(actual, op, spec.get("value")):
            return False

    # Check ResourceField capability condition
    if "resource_field" in condition and isinstance(condition["resource_field"], dict):
        spec = condition["resource_field"]
        eid = str(spec.get("entity_id") or default_eid)
        fname = str(spec.get("name") or "")
        actual = _find_resource_field_value(
            snapshot,
            eid,
            fname,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
        )
        op = str(spec.get("op") or "gte")
        if not _compare_numeric_or_value(actual, op, spec.get("value")):
            return False

    return True


def resolve_active_laws(
    snapshot: dict[str, Any],
    *,
    scope_ref: str = "global",
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
    graph_index: Any = None,
    condition_evaluators: dict[str, Callable[..., bool]] | None = None,
) -> list[LawScopeBinding]:
    """Dynamically resolve active LawScopeBindings sorted by descending priority."""
    allowed_scopes: set[str] = {"global", str(scope_ref)}
    if graph_index is not None and scope_ref and scope_ref != "global":
        try:
            ancs = graph_index.ancestors(str(scope_ref), projection="containment")
            allowed_scopes.update(str(a) for a in ancs)
        except Exception:
            pass

    b_anc = resolve_branch_ancestors(snapshot, branch_id)
    r_anc = resolve_revision_ancestors(snapshot, revision_id)
    active: list[LawScopeBinding] = []
    for raw in snapshot.get("law_bindings", []):
        if not isinstance(raw, dict):
            continue
        binding = LawScopeBinding.from_dict(raw)
        if not binding.active:
            continue
        if not _matches_branch_rev(
            raw,
            branch_id=branch_id,
            revision_id=revision_id,
            branch_ancestors=b_anc,
            revision_ancestors=r_anc,
        ):
            continue
        if not _in_time_window(raw, t):
            continue
        if scope_ref != "global" and binding.scope_ref not in allowed_scopes:
            continue

        # Check source_handle_id ontological existence unless explicitly opted out
        src_hid = binding.source_handle_id
        allow_non_existent = (
            isinstance(binding.activation_condition, dict)
            and bool(binding.activation_condition.get("allow_non_existent", False))
        )
        if src_hid and src_hid not in ("global", "system"):
            ent = _find_entity(
                snapshot,
                src_hid,
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
            )
            if ent is None:
                continue
            if not ent.get("in_world_exists", True) and not allow_non_existent:
                continue

        if not evaluate_activation_condition(
            binding.activation_condition,
            snapshot,
            source_handle_id=src_hid,
            scope_ref=scope_ref,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
            condition_evaluators=condition_evaluators,
        ):
            continue

        active.append(binding)

    active.sort(key=lambda b: (-int(b.priority), b.law_binding_id))
    return active


def resolve_active_math_structures(
    snapshot: dict[str, Any],
    *,
    scope_ref: str = "global",
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
    graph_index: Any = None,
) -> list[dict[str, Any]]:
    """Resolve active scoped MathStructure records for (scope_ref, t, branch_id, revision_id)."""
    allowed_scopes: set[str] = {"global", str(scope_ref)}
    if graph_index is not None and scope_ref and scope_ref != "global":
        try:
            ancs = graph_index.ancestors(str(scope_ref), projection="containment")
            allowed_scopes.update(str(a) for a in ancs)
        except Exception:
            pass

    b_anc = resolve_branch_ancestors(snapshot, branch_id)
    r_anc = resolve_revision_ancestors(snapshot, revision_id)
    b_rank = branch_lineage_rank(snapshot, branch_id)
    r_rank = revision_lineage_rank(snapshot, revision_id)

    chosen: dict[str, tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    for idx, raw in enumerate(snapshot.get("math_structures") or []):
        if hasattr(raw, "to_dict"):
            rec = raw.to_dict()
        elif isinstance(raw, dict):
            rec = raw
        else:
            continue
        if rec.get("active") is False:
            continue
        if not _matches_branch_rev(
            rec,
            branch_id=branch_id,
            revision_id=revision_id,
            branch_ancestors=b_anc,
            revision_ancestors=r_anc,
        ):
            continue
        if not _in_time_window(rec, t):
            continue
        ms_scope = str(rec.get("scope_ref") or "global")
        if scope_ref != "global" and ms_scope not in allowed_scopes:
            continue

        sid = str(rec.get("structure_id") or f"ms_{idx}")
        vf = float(rec["valid_from"]) if rec.get("valid_from") is not None else float("-inf")
        key = (
            b_rank.get(str(rec.get("branch_id") or branch_id), 0),
            r_rank.get(str(rec.get("revision_id") or "rev_0"), 0),
            vf,
            idx,
        )
        if sid not in chosen or key >= chosen[sid][0]:
            chosen[sid] = (key, copy.deepcopy(rec))

    return [chosen[sid][1] for sid in sorted(chosen.keys())]


def _collect_active_entities_states_morphisms(
    snapshot: dict[str, Any],
    *,
    t: float | None,
    branch_id: str,
    revision_id: str | None,
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]], list[dict[str, Any]]]:
    """Collect active entities_by_id, states_by_entity, and morphisms for grounding checks."""
    b_anc = resolve_branch_ancestors(snapshot, branch_id)
    r_anc = resolve_revision_ancestors(snapshot, revision_id)
    b_rank = branch_lineage_rank(snapshot, branch_id)
    r_rank = revision_lineage_rank(snapshot, revision_id)

    ent_best: dict[str, tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    for idx, raw in enumerate(snapshot.get("entities") or []):
        if not isinstance(raw, dict):
            continue
        eid = str(raw.get("entity_id") or raw.get("handle_id") or raw.get("id") or "")
        if not eid:
            continue
        if not _matches_branch_rev(
            raw,
            branch_id=branch_id,
            revision_id=revision_id,
            branch_ancestors=b_anc,
            revision_ancestors=r_anc,
        ):
            continue
        if not _in_time_window(raw, t):
            continue
        vf = float(raw["valid_from"]) if raw.get("valid_from") is not None else float("-inf")
        key = (
            b_rank.get(str(raw.get("branch_id") or branch_id), 0),
            r_rank.get(str(raw.get("revision_id") or "rev_0"), 0),
            vf,
            idx,
        )
        if eid not in ent_best or key >= ent_best[eid][0]:
            ent_best[eid] = (key, raw)
    entities_by_id = {eid: pair[1] for eid, pair in ent_best.items()}

    st_best: dict[tuple[str, str], tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    for idx, raw in enumerate(snapshot.get("states") or []):
        if not isinstance(raw, dict):
            continue
        eid = str(raw.get("entity_id") or "")
        mid = str(raw.get("machine_id") or "")
        if not eid or not mid:
            continue
        if not _matches_branch_rev(
            raw,
            branch_id=branch_id,
            revision_id=revision_id,
            branch_ancestors=b_anc,
            revision_ancestors=r_anc,
        ):
            continue
        if not _in_time_window(raw, t):
            continue
        vf = float(raw["valid_from"]) if raw.get("valid_from") is not None else float("-inf")
        key = (
            b_rank.get(str(raw.get("branch_id") or branch_id), 0),
            r_rank.get(str(raw.get("revision_id") or "rev_0"), 0),
            vf,
            idx,
        )
        sk = (eid, mid)
        if sk not in st_best or key >= st_best[sk][0]:
            st_best[sk] = (key, raw)
    states_by_entity: dict[str, dict[str, Any]] = {}
    for (eid, mid), (_, rec) in st_best.items():
        states_by_entity.setdefault(eid, {})[mid] = rec.get("value")

    morphisms: list[dict[str, Any]] = []
    for raw in snapshot.get("morphisms") or []:
        rec = raw.to_dict() if hasattr(raw, "to_dict") else (raw if isinstance(raw, dict) else None)
        if rec is None:
            continue
        if not _matches_branch_rev(
            rec,
            branch_id=branch_id,
            revision_id=revision_id,
            branch_ancestors=b_anc,
            revision_ancestors=r_anc,
        ):
            continue
        if not _in_time_window(rec, t):
            continue
        morphisms.append(rec)

    return entities_by_id, states_by_entity, morphisms


def _evaluate_symbolic_collection_measures(
    snapshot: dict[str, Any],
    *,
    t: float | None,
    branch_id: str,
    revision_id: str | None,
) -> tuple[list[RuleDiagnostic], EvaluationReceipt | None]:
    """Run kernel evaluate_symbolic_collection_measure on active symbolic_collections."""
    eval_fn = getattr(_grounding_mod, "evaluate_symbolic_collection_measure", None)
    if not callable(eval_fn):
        return [], None

    raw_cols = snapshot.get("symbolic_collections") or []
    if not raw_cols:
        return [], None

    b_anc = resolve_branch_ancestors(snapshot, branch_id)
    r_anc = resolve_revision_ancestors(snapshot, revision_id)

    diags: list[RuleDiagnostic] = []
    merged_receipt: EvaluationReceipt | None = None

    for raw_col in raw_cols:
        col_dict = (
            raw_col.to_dict()
            if hasattr(raw_col, "to_dict")
            else (raw_col if isinstance(raw_col, dict) else None)
        )
        if col_dict is None:
            continue
        if not _matches_branch_rev(
            col_dict,
            branch_id=branch_id,
            revision_id=revision_id,
            branch_ancestors=b_anc,
            revision_ancestors=r_anc,
        ):
            continue
        if not _in_time_window(col_dict, t):
            continue

        res = eval_fn(col_dict)
        if not isinstance(res, dict):
            continue

        raw_rc = res.get("receipt")
        col_rc: EvaluationReceipt | None = None
        if isinstance(raw_rc, EvaluationReceipt):
            col_rc = raw_rc
        elif isinstance(raw_rc, dict):
            col_rc = EvaluationReceipt.from_dict(raw_rc)

        if col_rc is not None:
            merged_receipt = col_rc if merged_receipt is None else merged_receipt.merge(col_rc)

        is_counterexample = (
            (col_rc is not None and col_rc.status == "counterexample")
            or res.get("ok") is False
        )
        if is_counterexample:
            cid = str(res.get("collection_id") or col_dict.get("collection_id") or "")
            parent_id = col_dict.get("parent_id")
            eids = [str(x) for x in (cid, parent_id) if x]
            violations = list(res.get("violations") or [])
            if violations:
                for viol in violations:
                    v_dict = viol if isinstance(viol, dict) else {"message": str(viol)}
                    v_code = str(v_dict.get("code") or "")
                    v_msg = str(v_dict.get("message") or v_code or "Symbolic collection measure violation")
                    msg = f"Collection '{cid}': {v_msg}" if cid and cid not in v_msg else v_msg
                    diags.append(
                        RuleDiagnostic(
                            code="SYMBOLIC_MEASURE_VIOLATION",
                            severity="error",
                            message=msg,
                            entity_ids=list(dict.fromkeys(eids)),
                            rule_id="symbolic_collection_measure",
                            receipt_status="counterexample",
                        )
                    )
            else:
                diags.append(
                    RuleDiagnostic(
                        code="SYMBOLIC_MEASURE_VIOLATION",
                        severity="error",
                        message=f"Symbolic collection '{cid}' violated measure_spec.",
                        entity_ids=list(dict.fromkeys(eids)),
                        rule_id="symbolic_collection_measure",
                        receipt_status="counterexample",
                    )
                )

    return diags, merged_receipt


def _evaluate_preservation_obligations_bridge(
    snapshot: dict[str, Any],
    *,
    active_math_structures: list[dict[str, Any]],
    t: float | None,
    branch_id: str,
    revision_id: str | None,
) -> tuple[list[RuleDiagnostic], EvaluationReceipt | None]:
    """Safely invoke kernel.grounding.evaluate_preservation_obligations if available."""
    eval_fn = getattr(_grounding_mod, "evaluate_preservation_obligations", None)
    if not callable(eval_fn):
        return [], None

    entities_by_id, states_by_entity, morphisms = _collect_active_entities_states_morphisms(
        snapshot, t=t, branch_id=branch_id, revision_id=revision_id
    )
    if not morphisms:
        return [], None

    candidate_kwargs: dict[str, Any] = {
        "morphisms": morphisms,
        "entities_by_id": entities_by_id,
        "states_by_entity": states_by_entity,
        "math_structures": active_math_structures,
        "active_math_structures": active_math_structures,
        "edges": list(snapshot.get("edges") or []),
        "snapshot": snapshot,
        "t": t,
        "branch_id": branch_id,
        "revision_id": revision_id,
    }

    try:
        sig = inspect.signature(eval_fn)
        params = sig.parameters
        has_var_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values())
        if has_var_kw:
            call_kwargs = {
                "morphisms": morphisms,
                "entities_by_id": entities_by_id,
                "states_by_entity": states_by_entity,
                "math_structures": active_math_structures,
                "edges": list(snapshot.get("edges") or []),
            }
            for pname in params:
                if pname in candidate_kwargs and pname not in call_kwargs:
                    call_kwargs[pname] = candidate_kwargs[pname]
        else:
            call_kwargs = {
                pname: candidate_kwargs[pname]
                for pname in params
                if pname in candidate_kwargs
            }
        raw_res = eval_fn(**call_kwargs)
    except TypeError:
        raw_res = eval_fn(morphisms=morphisms, entities_by_id=entities_by_id, states_by_entity=states_by_entity)

    violations: list[Any] = []
    pres_receipt: EvaluationReceipt | None = None

    if isinstance(raw_res, dict):
        violations = list(raw_res.get("violations") or [])
        raw_rc = raw_res.get("receipt")
        if isinstance(raw_rc, EvaluationReceipt):
            pres_receipt = raw_rc
        elif isinstance(raw_rc, dict):
            pres_receipt = EvaluationReceipt.from_dict(raw_rc)
    elif isinstance(raw_res, tuple):
        if len(raw_res) >= 1 and raw_res[0] is not None:
            violations = list(raw_res[0])
        if len(raw_res) >= 2:
            raw_rc = raw_res[1]
            if isinstance(raw_rc, EvaluationReceipt):
                pres_receipt = raw_rc
            elif isinstance(raw_rc, dict):
                pres_receipt = EvaluationReceipt.from_dict(raw_rc)

    diags: list[RuleDiagnostic] = []
    for viol in violations:
        if isinstance(viol, RuleDiagnostic):
            if not viol.code:
                viol.code = "PRESERVATION_OBLIGATION_VIOLATED"
            if not viol.rule_id:
                viol.rule_id = "preservation_obligations"
            diags.append(viol)
            continue
        v_dict = viol if isinstance(viol, dict) else {"message": str(viol)}
        eids: list[str] = []
        raw_eids = v_dict.get("entity_ids")
        if isinstance(raw_eids, (list, tuple, set)):
            eids.extend(str(x) for x in raw_eids if x)
        for key in ("source_id", "target_id", "entity_id", "morphism_id"):
            val = v_dict.get(key)
            if val is not None and str(val):
                eids.append(str(val))
        struct_name = v_dict.get("structure_name") or v_dict.get("obligation") or ""
        mid = v_dict.get("morphism_id") or ""
        default_msg = (
            f"Preservation obligation '{struct_name}' violated on morphism '{mid}'"
            if struct_name or mid
            else "Preservation obligation violated"
        )
        diags.append(
            RuleDiagnostic(
                code="PRESERVATION_OBLIGATION_VIOLATED",
                severity=str(v_dict.get("severity") or "error"),
                message=str(v_dict.get("message") or v_dict.get("reason") or default_msg),
                entity_ids=list(dict.fromkeys(eids)),
                rule_id="preservation_obligations",
                receipt_status="counterexample",
            )
        )

    if not diags and pres_receipt is not None and pres_receipt.status == "counterexample":
        diags.append(
            RuleDiagnostic(
                code="PRESERVATION_OBLIGATION_VIOLATED",
                severity="error",
                message="One or more morphism preservation obligations were violated.",
                entity_ids=[],
                rule_id="preservation_obligations",
                receipt_status="counterexample",
            )
        )

    return diags, pres_receipt


def _run_declarative_rule(
    rule_spec: dict[str, Any],
    snapshot: dict[str, Any],
    context: dict[str, Any],
) -> tuple[list[RuleDiagnostic], list[RuleProposal], EvaluationReceipt]:
    """Execute a safe declarative JSON/YAML rule spec without arbitrary code execution."""
    budget: EvalBudget | None = context.get("budget")
    rule_id = str(rule_spec.get("rule_id") or context.get("rule_profile_id") or "declarative_rule")
    rule_type = str(rule_spec.get("type") or "")
    diags: list[RuleDiagnostic] = []
    props: list[RuleProposal] = []
    t = context.get("t")
    branch_id = str(context.get("branch_id") or "main")
    revision_id = context.get("revision_id")

    if rule_type == "forbid_state":
        machine_id = str(rule_spec.get("machine_id") or "")
        forbidden_val = rule_spec.get("value")
        code = str(rule_spec.get("code") or "FORBIDDEN_STATE")
        severity = str(rule_spec.get("severity") or "error")
        for st in snapshot.get("states", []):
            if budget:
                budget.consume(1)
            if not _matches_branch_rev(st, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
                continue
            if not _in_time_window(st, t):
                continue
            if str(st.get("machine_id") or "") == machine_id and st.get("value") == forbidden_val:
                eid = str(st.get("entity_id") or "")
                diags.append(
                    RuleDiagnostic(
                        code=code,
                        severity=severity,
                        message=str(
                            rule_spec.get("message")
                            or f"Entity '{eid}' entered forbidden state {machine_id}={forbidden_val!r}"
                        ),
                        entity_ids=[eid] if eid else [],
                        rule_id=rule_id,
                    )
                )
    elif rule_type == "attr_bound":
        key = str(rule_spec.get("attr") or rule_spec.get("key") or "")
        op = str(rule_spec.get("op") or "lte")
        limit_val = rule_spec.get("value")
        code = str(rule_spec.get("code") or "ATTR_BOUND_VIOLATION")
        severity = str(rule_spec.get("severity") or "error")
        for ent in snapshot.get("entities", []):
            if budget:
                budget.consume(1)
            if not _matches_branch_rev(ent, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
                continue
            if not _in_time_window(ent, t):
                continue
            attrs = ent.get("attrs") or {}
            if key not in attrs:
                continue
            if not _compare_numeric_or_value(attrs[key], op, limit_val):
                eid = str(ent.get("entity_id") or "")
                diags.append(
                    RuleDiagnostic(
                        code=code,
                        severity=severity,
                        message=str(
                            rule_spec.get("message")
                            or f"Entity '{eid}' attribute '{key}'={attrs[key]!r} violates {op} {limit_val!r}"
                        ),
                        entity_ids=[eid] if eid else [],
                        rule_id=rule_id,
                    )
                )

    elif rule_type == "cardinality_limit":
        target_mode = rule_spec.get("ontological_mode")
        target_type = rule_spec.get("entity_type")
        max_count = rule_spec.get("max_count")
        min_count = rule_spec.get("min_count")
        code = str(rule_spec.get("code") or "CARDINALITY_LIMIT_VIOLATION")
        severity = str(rule_spec.get("severity") or "error")
        matched: list[str] = []
        for ent in snapshot.get("entities", []):
            if budget:
                budget.consume(1)
            if not isinstance(ent, dict):
                continue
            if not _matches_branch_rev(ent, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
                continue
            if not _in_time_window(ent, t):
                continue
            if target_mode is not None and str(ent.get("ontological_mode") or "") != str(target_mode):
                continue
            if target_type is not None and str(ent.get("entity_type") or "") != str(target_type):
                continue
            matched.append(str(ent.get("entity_id") or ""))
        if max_count is not None and len(matched) > int(max_count):
            diags.append(
                RuleDiagnostic(
                    code=code,
                    severity=severity,
                    message=str(
                        rule_spec.get("message")
                        or f"Cardinality {len(matched)} exceeds max_count={int(max_count)} for mode={target_mode!r}, type={target_type!r}"
                    ),
                    entity_ids=matched,
                    rule_id=rule_id,
                )
            )
        if min_count is not None and len(matched) < int(min_count):
            diags.append(
                RuleDiagnostic(
                    code=code,
                    severity=severity,
                    message=str(
                        rule_spec.get("message")
                        or f"Cardinality {len(matched)} below min_count={int(min_count)} for mode={target_mode!r}, type={target_type!r}"
                    ),
                    entity_ids=matched,
                    rule_id=rule_id,
                )
            )

    elif rule_type == "forbid_edge":
        forbid_proj = rule_spec.get("projection")
        forbid_cause = rule_spec.get("cause_role")
        forbid_expl = rule_spec.get("explanatory_role")
        src_mode_req = rule_spec.get("source_mode")
        dst_mode_req = rule_spec.get("target_mode")
        cross_attr_key = rule_spec.get("forbid_cross_attr")
        code = str(rule_spec.get("code") or "FORBIDDEN_EDGE")
        severity = str(rule_spec.get("severity") or "error")
        ent_map = {
            str(e.get("entity_id") or ""): e
            for e in (snapshot.get("entities") or [])
            if isinstance(e, dict)
        }
        for edge in snapshot.get("edges", []):
            if budget:
                budget.consume(1)
            if not isinstance(edge, dict):
                continue
            if not _matches_branch_rev(edge, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
                continue
            if not _in_time_window(edge, t):
                continue
            emeta = edge.get("metadata") if isinstance(edge.get("metadata"), dict) else {}
            if forbid_proj is not None and str(edge.get("projection") or "") != str(forbid_proj):
                continue
            if forbid_cause is not None and str(edge.get("cause_role") or emeta.get("cause_role") or "") != str(forbid_cause):
                continue
            if forbid_expl is not None and str(edge.get("explanatory_role") or emeta.get("explanatory_role") or "") != str(forbid_expl):
                continue
            src_id = str(edge.get("source_id") or "")
            dst_id = str(edge.get("target_id") or "")
            src_ent = ent_map.get(src_id, {})
            dst_ent = ent_map.get(dst_id, {})
            if src_mode_req is not None and str(src_ent.get("ontological_mode") or "") != str(src_mode_req):
                continue
            if dst_mode_req is not None and str(dst_ent.get("ontological_mode") or "") != str(dst_mode_req):
                continue
            if cross_attr_key is not None:
                sv = (src_ent.get("attrs") or {}).get(str(cross_attr_key))
                dv = (dst_ent.get("attrs") or {}).get(str(cross_attr_key))
                if sv is None or dv is None or sv == dv:
                    continue
            eid = str(edge.get("edge_id") or "")
            diags.append(
                RuleDiagnostic(
                    code=code,
                    severity=severity,
                    message=str(
                        rule_spec.get("message")
                        or f"Edge '{eid}' ({src_id} -> {dst_id}) violates declarative forbid_edge rule '{rule_id}'"
                    ),
                    entity_ids=[x for x in (eid, src_id, dst_id) if x],
                    rule_id=rule_id,
                )
            )

    elif rule_type == "require_attr_invariant":
        target_mode = rule_spec.get("ontological_mode")
        target_type = rule_spec.get("entity_type")
        forbidden_keys = [str(k) for k in (rule_spec.get("forbidden_attrs") or [])]
        required_keys = [str(k) for k in (rule_spec.get("required_attrs") or [])]
        code = str(rule_spec.get("code") or "ATTR_INVARIANT_VIOLATION")
        severity = str(rule_spec.get("severity") or "error")
        for ent in snapshot.get("entities", []):
            if budget:
                budget.consume(1)
            if not isinstance(ent, dict):
                continue
            if not _matches_branch_rev(ent, branch_id=branch_id, revision_id=revision_id, snapshot=snapshot):
                continue
            if not _in_time_window(ent, t):
                continue
            if target_mode is not None and str(ent.get("ontological_mode") or "") != str(target_mode):
                continue
            if target_type is not None and str(ent.get("entity_type") or "") != str(target_type):
                continue
            attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
            eid = str(ent.get("entity_id") or "")
            for fk in forbidden_keys:
                if fk in attrs:
                    diags.append(
                        RuleDiagnostic(
                            code=code,
                            severity=severity,
                            message=f"Entity '{eid}' carries forbidden attribute '{fk}'",
                            entity_ids=[eid] if eid else [],
                            rule_id=rule_id,
                        )
                    )
            for rk in required_keys:
                if rk not in attrs:
                    diags.append(
                        RuleDiagnostic(
                            code=code,
                            severity=severity,
                            message=f"Entity '{eid}' is missing required attribute '{rk}'",
                            entity_ids=[eid] if eid else [],
                            rule_id=rule_id,
                        )
                    )

    elif rule_type == "scene_transition_continuity":
        code = str(rule_spec.get("code") or "SEAMLESS_TRANSITION_GAP")
        severity = str(rule_spec.get("severity") or "error")
        ch_by_id = {
            str(ch.get("chapter_id") or ""): ch
            for ch in (snapshot.get("chapters") or [])
            if isinstance(ch, dict) and ch.get("chapter_id")
        }
        max_gap = float(rule_spec.get("max_delta_t", 1e-6))
        for tr in snapshot.get("scene_transitions") or []:
            if not isinstance(tr, dict):
                continue
            if str(tr.get("kind") or "").lower() != "seamless_next":
                continue
            fc = ch_by_id.get(str(tr.get("from_chapter_id") or ""))
            tc = ch_by_id.get(str(tr.get("to_chapter_id") or ""))
            if fc and tc and fc.get("world_time") is not None and tc.get("world_time") is not None:
                dt = abs(float(tc["world_time"]) - float(fc["world_time"]))
                if dt > max_gap:
                    tid = str(tr.get("transition_id") or "")
                    diags.append(
                        RuleDiagnostic(
                            code=code,
                            severity=severity,
                            message=f"seamless_next transition '{tid}' has temporal gap delta_t={dt} > {max_gap}",
                            entity_ids=[x for x in (tid, str(tr.get("from_chapter_id") or ""), str(tr.get("to_chapter_id") or "")) if x],
                            rule_id=rule_id,
                        )
                    )

    receipt = EvaluationReceipt(
        status="counterexample" if any(d.severity == "error" for d in diags) else "verified",
        details={
            "rule_id": rule_id,
            "rule_type": rule_type,
            "policy_class": str(rule_spec.get("policy_class") or "exemptible_default"),
        },
    )
    return diags, props, receipt


def _normalize_evaluator_result(
    raw: Any,
    rule_id: str,
) -> tuple[list[RuleDiagnostic], list[RuleProposal], EvaluationReceipt]:
    if raw is None:
        return [], [], EvaluationReceipt(status="verified")

    diags_raw: list[Any] = []
    props_raw: list[Any] = []
    receipt_raw: Any = None

    if isinstance(raw, tuple):
        if len(raw) >= 1 and raw[0] is not None:
            diags_raw = list(raw[0])
        if len(raw) >= 2 and raw[1] is not None:
            props_raw = list(raw[1])
        if len(raw) >= 3:
            receipt_raw = raw[2]
    elif isinstance(raw, dict):
        diags_raw = list(raw.get("diagnostics") or [])
        props_raw = list(raw.get("proposals") or [])
        receipt_raw = raw.get("receipt")
    elif isinstance(raw, list):
        diags_raw = raw

    diags: list[RuleDiagnostic] = []
    for d in diags_raw:
        if isinstance(d, RuleDiagnostic):
            if not d.rule_id:
                d.rule_id = rule_id
            diags.append(d)
        elif isinstance(d, dict):
            item = RuleDiagnostic.from_dict(d)
            if not item.rule_id:
                item.rule_id = rule_id
            diags.append(item)

    props: list[RuleProposal] = []
    for p in props_raw:
        if isinstance(p, RuleProposal):
            if not p.source_rule_id:
                p.source_rule_id = rule_id
            props.append(p)
        elif isinstance(p, dict):
            item = RuleProposal.from_dict(p)
            if not item.proposal_id:
                item.proposal_id = f"prop_{uuid.uuid4().hex[:10]}"
            if not item.source_rule_id:
                item.source_rule_id = rule_id
            props.append(item)

    if isinstance(receipt_raw, EvaluationReceipt):
        receipt = receipt_raw
    elif isinstance(receipt_raw, dict):
        receipt = EvaluationReceipt.from_dict(receipt_raw)
    else:
        receipt = EvaluationReceipt(status="verified")

    return diags, props, receipt


def _proof_matches_diagnostic(proof: dict[str, Any], diag: RuleDiagnostic) -> bool:
    p_rule = proof.get("rule_id")
    if p_rule is not None and p_rule != "*" and str(p_rule) != diag.rule_id:
        return False
    p_code = proof.get("code")
    if p_code is not None and p_code != "*" and str(p_code) != diag.code:
        return False
    p_eids = proof.get("entity_ids")
    if p_eids is None and proof.get("entity_id") is not None:
        p_eids = [proof["entity_id"]]
    if p_eids is not None and p_eids != "*":
        p_set = {str(x) for x in p_eids}
        d_set = set(diag.entity_ids)
        if d_set and not (p_set & d_set):
            return False
    return True


def resolve_effective_temporal_regimes(
    snapshot: dict[str, Any],
    *,
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
) -> dict[str, dict[str, Any]]:
    """Resolve effective per-domain temporal regimes via base snapshot records + law cascade."""
    branch_ancestors = resolve_branch_ancestors(snapshot, branch_id)
    revision_ancestors = resolve_revision_ancestors(snapshot, revision_id)

    def _active(rec: dict[str, Any]) -> bool:
        return (
            matches_branch_revision(
                rec,
                branch_id=branch_id,
                revision_id=revision_id,
                snapshot=snapshot,
                branch_ancestors=branch_ancestors,
                revision_ancestors=revision_ancestors,
            )
            and _in_time_window(rec, t)
        )

    base_regimes: dict[str, dict[str, Any]] = {}
    for tr in snapshot.get("temporal_regimes") or []:
        if not isinstance(tr, dict) or not _active(tr):
            continue
        did = str(tr.get("domain_id") or "")
        if did:
            base_regimes[did] = copy.deepcopy(tr)

    raw_law_bindings = [
        lb
        for lb in (snapshot.get("law_bindings") or [])
        if isinstance(lb, dict) and _active(lb)
    ]
    if not raw_law_bindings:
        return base_regimes

    entities_by_id: dict[str, dict[str, Any]] = {}
    for ent in snapshot.get("entities") or []:
        if not isinstance(ent, dict) or not _active(ent):
            continue
        eid = str(ent.get("entity_id") or ent.get("id") or "")
        if eid:
            entities_by_id[eid] = ent

    states_by_entity: dict[str, dict[str, str]] = {}
    for raw_st_list in (snapshot.get("states") or [], snapshot.get("state_instances") or []):
        for st in raw_st_list:
            if not isinstance(st, dict) or not _active(st):
                continue
            eid = str(st.get("entity_id") or "")
            mid = str(st.get("machine_id") or "default")
            val = st.get("value") if st.get("value") is not None else st.get("current_state")
            if eid and val is not None:
                states_by_entity.setdefault(eid, {})[mid] = str(val)

    caps_by_entity: dict[str, list[dict[str, Any]]] = {}
    for cap in snapshot.get("capabilities") or []:
        if not isinstance(cap, dict) or not _active(cap):
            continue
        eid = str(cap.get("entity_id") or "")
        if eid:
            caps_by_entity.setdefault(eid, []).append(cap)

    edges = [
        e for e in (snapshot.get("edges") or []) if isinstance(e, dict) and _active(e)
    ]
    relation_contracts: dict[str, dict[str, Any]] = {}
    for cid, rc in ((snapshot.get("registries") or {}).get("relation_contracts") or {}).items():
        if isinstance(rc, dict):
            relation_contracts[str(cid)] = rc
    for rc in snapshot.get("relation_contracts") or []:
        if isinstance(rc, dict) and rc.get("contract_id"):
            relation_contracts[str(rc["contract_id"])] = rc

    rule_profiles = (snapshot.get("registries") or {}).get("rule_profiles") or {}

    grounding_result = _grounding_mod.evaluate_grounding_and_contagion(
        entities_by_id=entities_by_id,
        states_by_entity=states_by_entity,
        edges=edges,
        relation_contracts=relation_contracts,
        branches=snapshot.get("branches"),
    )
    eff_states = copy.deepcopy(states_by_entity)
    for dep_id, overrides in (grounding_result.get("effective_states_override") or {}).items():
        if isinstance(overrides, dict):
            eff_states.setdefault(dep_id, {}).update(overrides)

    cascade_res = evaluate_law_cascade(
        law_bindings=raw_law_bindings,
        rule_profiles=rule_profiles,
        entities_by_id=entities_by_id,
        states_by_entity=eff_states,
        caps_by_entity=caps_by_entity,
        grounding_result=grounding_result,
        base_temporal_regimes=base_regimes,
    )
    return copy.deepcopy(cascade_res.get("effective_temporal_regimes") or base_regimes)


def _strip_chapter_prose(snapshot: dict[str, Any]) -> dict[str, Any]:
    """Return a shallow copy of snapshot with heavy chapter prose stripped.

    Evaluators and ASP compilers only consume structured world facts and chapter
    metadata; stripping ``chapters[*]['content']`` avoids repeatedly deep-copying
    large narrative text payloads during every rehearse/commit while leaving the
    caller's original snapshot untouched.
    """
    raw_chapters = snapshot.get("chapters")
    if not isinstance(raw_chapters, list) or not raw_chapters:
        return snapshot
    stripped_chapters: list[Any] = []
    changed = False
    for ch in raw_chapters:
        if isinstance(ch, dict) and "content" in ch:
            content = ch.get("content")
            slim = {k: v for k, v in ch.items() if k != "content"}
            if "content_length" not in slim:
                slim["content_length"] = len(content) if isinstance(content, str) else 0
            stripped_chapters.append(slim)
            changed = True
        else:
            stripped_chapters.append(ch)
    if not changed:
        return snapshot
    lightweight = dict(snapshot)
    lightweight["chapters"] = stripped_chapters
    return lightweight


def _evaluate_dangling_references(
    snapshot: dict[str, Any],
    *,
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
) -> list[RuleDiagnostic]:
    """Detect live anchors, edges, events, or claims referencing missing/retired entities."""
    b_anc = resolve_branch_ancestors(snapshot, branch_id)
    r_anc = resolve_revision_ancestors(snapshot, revision_id) if revision_id is not None else None

    def _active(rec: dict[str, Any]) -> bool:
        return _matches_branch_rev(
            rec,
            branch_id=branch_id,
            revision_id=revision_id,
            branch_ancestors=b_anc,
            revision_ancestors=r_anc,
        ) and _in_time_window(rec, t)

    live_entities: set[str] = set()
    for ent in snapshot.get("entities") or []:
        if not isinstance(ent, dict) or not _active(ent):
            continue
        eid = str(ent.get("entity_id") or ent.get("id") or "")
        if eid:
            live_entities.add(eid)

    live_containers: set[str] = set(live_entities) | {"global"}
    for mf in snapshot.get("manifolds") or []:
        if isinstance(mf, dict) and _active(mf):
            mid = str(mf.get("manifold_id") or mf.get("id") or "")
            if mid:
                live_containers.add(mid)
    for dom in snapshot.get("domains") or []:
        if isinstance(dom, dict) and _active(dom):
            did = str(dom.get("domain_id") or dom.get("id") or "")
            if did:
                live_containers.add(did)

    live_events: set[str] = set()
    for ev in snapshot.get("events") or []:
        if isinstance(ev, dict) and _active(ev):
            ev_id = str(ev.get("event_id") or ev.get("id") or "")
            if ev_id:
                live_events.add(ev_id)

    live_claim_subjects = live_containers | live_events
    diags: list[RuleDiagnostic] = []

    for anchor in snapshot.get("spatial_anchors") or []:
        if not isinstance(anchor, dict) or not _active(anchor):
            continue
        aid = str(anchor.get("anchor_id") or "")
        eid = str(anchor.get("entity_id") or "")
        cid = str(anchor.get("container_id") or "")
        if eid and eid not in live_entities:
            diags.append(
                RuleDiagnostic(
                    code="dangling_reference",
                    severity="warning",
                    message=f"Spatial anchor '{aid}' entity_id references missing or retired entity '{eid}'.",
                    entity_ids=[aid, eid] if aid else [eid],
                    rule_id="referential_integrity",
                )
            )
        if cid and cid not in live_containers:
            diags.append(
                RuleDiagnostic(
                    code="dangling_reference",
                    severity="warning",
                    message=f"Spatial anchor '{aid}' container_id references missing or retired container '{cid}'.",
                    entity_ids=[x for x in (aid, cid) if x],
                    rule_id="referential_integrity",
                )
            )

    for edge in snapshot.get("edges") or []:
        if not isinstance(edge, dict) or not _active(edge):
            continue
        edge_id = str(edge.get("edge_id") or "")
        for field_name in ("source_id", "target_id"):
            ref = str(edge.get(field_name) or "")
            if ref and ref not in live_entities:
                diags.append(
                    RuleDiagnostic(
                        code="dangling_reference",
                        severity="warning",
                        message=f"Edge '{edge_id}' {field_name} references missing or retired entity '{ref}'.",
                        entity_ids=[x for x in (edge_id, ref) if x],
                        rule_id="referential_integrity",
                    )
                )

    for ev in snapshot.get("events") or []:
        if not isinstance(ev, dict) or not _active(ev):
            continue
        ev_id = str(ev.get("event_id") or "")
        scope_eid = str(ev.get("scope_entity_id") or "")
        if scope_eid and scope_eid not in live_containers:
            diags.append(
                RuleDiagnostic(
                    code="dangling_reference",
                    severity="warning",
                    message=f"Event '{ev_id}' scope_entity_id references missing or retired entity '{scope_eid}'.",
                    entity_ids=[x for x in (ev_id, scope_eid) if x],
                    rule_id="referential_integrity",
                )
            )
        for pid in ev.get("participant_ids") or []:
            pid_str = str(pid or "")
            if pid_str and pid_str not in live_entities:
                diags.append(
                    RuleDiagnostic(
                        code="dangling_reference",
                        severity="warning",
                        message=f"Event '{ev_id}' participant_ids references missing or retired entity '{pid_str}'.",
                        entity_ids=[x for x in (ev_id, pid_str) if x],
                        rule_id="referential_integrity",
                    )
                )

    for claim in snapshot.get("claims") or []:
        if not isinstance(claim, dict) or not _active(claim):
            continue
        cid = str(claim.get("claim_id") or "")
        subj = str(claim.get("subject_id") or "")
        if subj and subj not in live_claim_subjects:
            diags.append(
                RuleDiagnostic(
                    code="dangling_reference",
                    severity="warning",
                    message=f"Claim '{cid}' subject_id references missing or retired subject '{subj}'.",
                    entity_ids=[x for x in (cid, subj) if x],
                    rule_id="referential_integrity",
                )
            )

    return diags


class EvaluatorPipeline:
    """Runs dynamic scoped pure-snapshot evaluators with hard budgets and arbitration."""

    def __init__(
        self,
        *,
        plugin_loader: Any = None,
        asp_runner: Callable[..., Any] | None = None,
    ) -> None:
        self._plugin_loader = plugin_loader
        self._asp_runner = asp_runner
        self._evaluators: dict[str, Any] = {}
        self._always_on: list[tuple[str, int, Any]] = []
        self._condition_evaluators: dict[str, Callable[..., bool]] = {}

    def register_evaluator(
        self,
        rule_profile_id: str,
        evaluator: Any,
        *,
        always_on: bool = False,
        priority: int = 100,
    ) -> None:
        rid = str(rule_profile_id)
        self._evaluators[rid] = evaluator
        if always_on:
            self._always_on = [item for item in self._always_on if item[0] != rid]
            self._always_on.append((rid, int(priority), evaluator))

    def unregister_evaluator(self, rule_profile_id: str) -> None:
        rid = str(rule_profile_id)
        self._evaluators.pop(rid, None)
        self._always_on = [item for item in self._always_on if item[0] != rid]

    def register_condition(self, name: str, fn: Callable[..., bool]) -> None:
        self._condition_evaluators[str(name)] = fn

    def set_asp_runner(self, runner: Callable[..., Any] | None) -> None:
        self._asp_runner = runner

    def _lookup_evaluator(
        self,
        rule_profile_id: str,
        *,
        sandbox_id: str | None = None,
    ) -> Any:
        if rule_profile_id in self._evaluators:
            return self._evaluators[rule_profile_id]
        if self._plugin_loader is not None:
            try:
                reg = self._plugin_loader.get_rule_evaluators(sandbox_id=sandbox_id)
            except TypeError:
                reg = self._plugin_loader.get_rule_evaluators()
            entry = reg.get(rule_profile_id)
            if entry is not None:
                return entry["evaluator"]
        return None

    def _collect_conditions(
        self,
        *,
        sandbox_id: str | None = None,
    ) -> dict[str, Callable[..., bool]]:
        conds = dict(self._condition_evaluators)
        if self._plugin_loader is not None:
            try:
                ops = self._plugin_loader.get_math_and_logic_operators(sandbox_id=sandbox_id)
            except TypeError:
                ops = self._plugin_loader.get_math_and_logic_operators()
            for name, impl in ops.items():
                if callable(impl) and name not in conds:
                    conds[name] = impl
        return conds

    def evaluate(
        self,
        snapshot: dict[str, Any],
        *,
        scope_ref: str = "global",
        t: float | None = None,
        branch_id: str = "main",
        revision_id: str | None = None,
        seed: int = 0,
        max_steps: int = 1000,
        time_budget_ms: float = 2000.0,
        conflict_policy: str | None = None,
        exemption_proofs: list[dict[str, Any]] | None = None,
        graph_index: Any = None,
        command_context: dict[str, Any] | None = None,
        extra_evaluators: list[tuple[str, int, Any]] | None = None,
        sandbox_id: str | None = None,
    ) -> tuple[list[RuleDiagnostic], list[RuleProposal], EvaluationReceipt]:
        """Run all active scoped evaluators under budget and arbitrate results."""
        eff_sandbox_id = (
            sandbox_id
            if sandbox_id is not None
            else (
                str(command_context["sandbox_id"])
                if isinstance(command_context, dict) and command_context.get("sandbox_id")
                else None
            )
        )
        eval_snapshot = _strip_chapter_prose(snapshot)
        budget = EvalBudget(max_steps=max_steps, time_budget_ms=time_budget_ms)
        rng = random.Random(int(seed))
        conds = self._collect_conditions(sandbox_id=eff_sandbox_id)

        active_laws = resolve_active_laws(
            snapshot,
            scope_ref=scope_ref,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
            graph_index=graph_index,
            condition_evaluators=conds,
        )
        active_math_structures = resolve_active_math_structures(
            snapshot,
            scope_ref=scope_ref,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
            graph_index=graph_index,
        )
        effective_temporal_regimes = resolve_effective_temporal_regimes(
            snapshot,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
        )

        # Rehydrate persisted declarative rule_evaluators from snapshot["plugins"]
        persisted_decl_evaluators: dict[str, dict[str, Any]] = {}
        persisted_superseded: set[str] = set()
        for p_rec in snapshot.get("plugins") or []:
            if not isinstance(p_rec, dict) or str(p_rec.get("status", "active")) != "active":
                continue
            raw_re = p_rec.get("rule_evaluators")
            if not isinstance(raw_re, dict):
                continue
            for rid_k, rspec in raw_re.items():
                if not isinstance(rspec, dict):
                    continue
                rid_s = str(rid_k)
                persisted_decl_evaluators[rid_s] = rspec
                for sup in rspec.get("supersedes") or []:
                    sup_s = str(sup).strip()
                    if sup_s:
                        persisted_superseded.add(sup_s)
        # Never allow hard_invariant declarative rules to be superseded
        for rid_s, rspec in list(persisted_decl_evaluators.items()):
            if rid_s in persisted_superseded and str(rspec.get("policy_class") or "") != "hard_invariant":
                persisted_decl_evaluators.pop(rid_s, None)

        # Assemble evaluator execution queue: (priority, profile_id, evaluator, binding_or_None)
        run_queue: list[tuple[int, str, Any, LawScopeBinding | None]] = []
        seen_runs: set[tuple[str, str | None]] = set()

        for binding in active_laws:
            ev = self._lookup_evaluator(binding.rule_profile_id, sandbox_id=eff_sandbox_id)
            if ev is None:
                ev = persisted_decl_evaluators.get(binding.rule_profile_id)
            if ev is not None:
                run_queue.append((binding.priority, binding.rule_profile_id, ev, binding))
                seen_runs.add((binding.rule_profile_id, binding.law_binding_id))

        for rid, prio, ev in self._always_on:
            if not any(item[1] == rid for item in run_queue):
                run_queue.append((prio, rid, ev, None))

        # Auto-attach persisted declarative evaluators marked always_on
        for rid_s, rspec in persisted_decl_evaluators.items():
            if rspec.get("always_on") and not any(item[1] == rid_s for item in run_queue):
                run_queue.append((int(rspec.get("priority", 100)), rid_s, rspec, None))

        for rid, prio, ev in (extra_evaluators or []):
            run_queue.append((int(prio), str(rid), ev, None))

        run_queue.sort(key=lambda item: (-item[0], item[1]))

        # Determine effective arbitration policy
        if conflict_policy is not None:
            effective_policy = conflict_policy
        else:
            policies = [b.conflict_policy for b in active_laws]
            if "strict_veto" in policies:
                effective_policy = "strict_veto"
            elif "branch_or_paraconsistent" in policies:
                effective_policy = "branch_or_paraconsistent"
            else:
                effective_policy = "priority_layered"

        diag_entries: list[tuple[int, str, list[RuleDiagnostic]]] = []
        all_proposals: list[RuleProposal] = []
        receipt = EvaluationReceipt(
            status="verified",
            details={
                "scope_ref": scope_ref,
                "t": t,
                "branch_id": branch_id,
                "revision_id": revision_id,
                "seed": int(seed),
                "active_law_ids": [b.law_binding_id for b in active_laws],
                "active_math_structure_ids": [
                    str(ms.get("structure_id") or "") for ms in active_math_structures
                ],
                "conflict_policy": effective_policy,
            },
        )

        # Surface any unmounted/absent plugins recorded in the snapshot
        for plug in snapshot.get("plugins", []):
            if isinstance(plug, dict) and plug.get("status") == "plugin_absent_opaque":
                pid = str(plug.get("plugin_id") or "")
                if pid:
                    receipt.add_absent_plugin(pid)

        budget_hit = False
        executed_profiles: list[str] = []

        for priority, profile_id, evaluator, binding in run_queue:
            try:
                budget.consume(1)
            except BudgetExceededError as exc:
                budget_hit = True
                receipt.elevate_status("budget_exceeded")
                receipt.add_assumption(str(exc))
                receipt.details["budget_exceeded"] = True
                break

            # Pure-snapshot isolation: pass deep copy so evaluators cannot mutate caller state
            snap_copy = copy.deepcopy(eval_snapshot)
            ctx: dict[str, Any] = {
                "scope_ref": scope_ref,
                "t": t,
                "branch_id": branch_id,
                "revision_id": revision_id,
                "seed": int(seed),
                "rng": rng,
                "budget": budget,
                "rule_profile_id": profile_id,
                "law_binding": binding.to_dict() if binding is not None else None,
                "parameters": copy.deepcopy(binding.parameters) if binding is not None else {},
                "active_laws": [b.to_dict() for b in active_laws],
                "active_math_structures": copy.deepcopy(active_math_structures),
                "effective_temporal_regimes": copy.deepcopy(effective_temporal_regimes),
                "graph": graph_index,
                "sandbox_id": eff_sandbox_id,
                "plugin_loader": self._plugin_loader,
                "command_context": copy.deepcopy(command_context) if command_context else {},
            }

            try:
                if hasattr(evaluator, "evaluate") and callable(evaluator.evaluate):
                    raw_res = evaluator.evaluate(snap_copy, ctx)
                elif callable(evaluator):
                    raw_res = evaluator(snap_copy, ctx)
                elif isinstance(evaluator, dict):
                    raw_res = _run_declarative_rule(evaluator, snap_copy, ctx)
                else:
                    continue
                budget.check_time()
            except BudgetExceededError as exc:
                budget_hit = True
                receipt.elevate_status("budget_exceeded")
                receipt.add_assumption(str(exc))
                receipt.details["budget_exceeded"] = True
                break

            ev_diags, ev_props, ev_receipt = _normalize_evaluator_result(raw_res, profile_id)
            executed_profiles.append(profile_id)
            diag_entries.append((priority, profile_id, ev_diags))
            all_proposals.extend(ev_props)
            receipt = receipt.merge(ev_receipt)

        # Optional declarative ASP rules from mounted plugins if asp_runner is attached
        if not budget_hit and self._asp_runner is not None:
            asp_sources: list[dict[str, Any]] = []
            if self._plugin_loader is not None:
                try:
                    asp_sources = list(self._plugin_loader.get_asp_rules(sandbox_id=eff_sandbox_id))
                except TypeError:
                    asp_sources = list(self._plugin_loader.get_asp_rules())
            seen_asp_plugins = {str(item.get("plugin_id") or "") for item in asp_sources}
            for p_rec in snapshot.get("plugins") or []:
                if not isinstance(p_rec, dict) or str(p_rec.get("status", "active")) != "active":
                    continue
                pid = str(p_rec.get("plugin_id") or "")
                if not pid or pid in seen_asp_plugins:
                    continue
                persisted_rules = p_rec.get("asp_rules") or []
                if isinstance(persisted_rules, list):
                    for idx, src in enumerate(persisted_rules):
                        if isinstance(src, str) and src.strip():
                            asp_sources.append({"plugin_id": pid, "index": idx, "source": src})
                    if persisted_rules:
                        seen_asp_plugins.add(pid)
            for item in asp_sources:
                try:
                    budget.consume(1)
                    raw_asp = self._asp_runner(
                        copy.deepcopy(eval_snapshot),
                        item["source"],
                        {
                            "plugin_id": item["plugin_id"],
                            "scope_ref": scope_ref,
                            "t": t,
                            "branch_id": branch_id,
                            "revision_id": revision_id,
                            "active_math_structures": copy.deepcopy(active_math_structures),
                            "effective_temporal_regimes": copy.deepcopy(effective_temporal_regimes),
                            "budget": budget,
                        },
                    )
                    budget.check_time()
                except BudgetExceededError as exc:
                    budget_hit = True
                    receipt.elevate_status("budget_exceeded")
                    receipt.add_assumption(str(exc))
                    receipt.details["budget_exceeded"] = True
                    break
                ev_diags, ev_props, ev_receipt = _normalize_evaluator_result(
                    raw_asp, f"asp:{item['plugin_id']}"
                )
                diag_entries.append((100, f"asp:{item['plugin_id']}", ev_diags))
                all_proposals.extend(ev_props)
                receipt = receipt.merge(ev_receipt)

        # Kernel grounding checks: symbolic_collections measures & morphism preservation obligations
        if not budget_hit:
            measure_diags, measure_receipt = _evaluate_symbolic_collection_measures(
                snapshot,
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
            )
            if measure_receipt is not None:
                receipt = receipt.merge(measure_receipt)
            if measure_diags:
                diag_entries.append((100, "symbolic_collection_measure", measure_diags))

            pres_diags, pres_receipt = _evaluate_preservation_obligations_bridge(
                snapshot,
                active_math_structures=active_math_structures,
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
            )
            if pres_receipt is not None:
                receipt = receipt.merge(pres_receipt)
            if pres_diags:
                diag_entries.append((100, "preservation_obligations", pres_diags))

            dangling_diags = _evaluate_dangling_references(
                eval_snapshot,
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
            )
            if dangling_diags:
                diag_entries.append((100, "referential_integrity", dangling_diags))

        # Collect hard_invariant rule IDs that cannot be exempted
        hard_invariant_ids: set[str] = {
            "apophatic_predication",
            "receptacle_immutability",
        }
        for _prio, _pid, ev, _binding in run_queue:
            if isinstance(ev, dict) and str(ev.get("policy_class") or "").strip().lower() == "hard_invariant":
                hard_invariant_ids.add(str(ev.get("rule_id") or _pid))
                if ev.get("code"):
                    hard_invariant_ids.add(str(ev.get("code")))

        # Apply explicit exemption proofs BEFORE arbitration so exempted errors are audited
        proofs = list(exemption_proofs or [])
        if proofs:
            for _prio, _pid, d_list in diag_entries:
                for diag in d_list:
                    for proof in proofs:
                        if isinstance(proof, dict) and _proof_matches_diagnostic(proof, diag):
                            if diag.rule_id in hard_invariant_ids or diag.code in hard_invariant_ids:
                                receipt.add_assumption(f"exemption_denied_hard_invariant:{diag.code}")
                                break
                            diag.exempted = True
                            label = str(proof.get("proof_id") or proof.get("reason") or "explicit_exemption")
                            receipt.add_assumption(f"exempted:{diag.code}:{label}")
                            break

        arbitrated_diags, arb_receipt = arbitrate_diagnostics(diag_entries, policy=effective_policy)
        receipt = receipt.merge(arb_receipt)
        if budget_hit:
            receipt.elevate_status("budget_exceeded")

        receipt.details["executed_profiles"] = executed_profiles
        receipt.details["steps_used"] = budget.steps_used
        receipt.details["elapsed_ms"] = round(budget.elapsed_ms(), 3)

        return arbitrated_diags, all_proposals, receipt
