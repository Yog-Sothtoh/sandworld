"""Bounded fixedpoint and coinductive grounding solver for Layer 0."""

from __future__ import annotations

import copy
import math
from typing import Any, Callable, Iterable

from world_sandbox.kernel.handles import CardinalDescriptor, DerivedDomain, SymbolicCollection
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.relations import Morphism, RelationContract


def _find_sccs(nodes: list[str], deps: dict[str, list[str]]) -> list[list[str]]:
    """Tarjan strongly connected components algorithm (iterative-safe for moderate graphs)."""
    index = 0
    indices: dict[str, int] = {}
    lowlink: dict[str, int] = {}
    on_stack: set[str] = set()
    stack: list[str] = []
    sccs: list[list[str]] = []
    node_set = set(nodes)

    for start in nodes:
        if start in indices:
            continue
        # Iterative Tarjan traversal to avoid recursion limit on deep chains
        call_stack: list[tuple[str, int]] = [(start, 0)]
        indices[start] = index
        lowlink[start] = index
        index += 1
        stack.append(start)
        on_stack.add(start)

        while call_stack:
            v, next_idx = call_stack[-1]
            neighbors = [w for w in deps.get(v, []) if w in node_set]
            if next_idx < len(neighbors):
                call_stack[-1] = (v, next_idx + 1)
                w = neighbors[next_idx]
                if w not in indices:
                    indices[w] = index
                    lowlink[w] = index
                    index += 1
                    stack.append(w)
                    on_stack.add(w)
                    call_stack.append((w, 0))
                elif w in on_stack:
                    lowlink[v] = min(lowlink[v], indices[w])
            else:
                call_stack.pop()
                if call_stack:
                    parent = call_stack[-1][0]
                    lowlink[parent] = min(lowlink[parent], lowlink[v])
                if lowlink[v] == indices[v]:
                    comp: list[str] = []
                    while True:
                        w = stack.pop()
                        on_stack.remove(w)
                        comp.append(w)
                        if w == v:
                            break
                    sccs.append(sorted(comp))
    return sccs


class FixedpointSolver:
    """Finite-domain bounded fixedpoint and coinductive invariant solver.

    Distinguishes five canonical receipt statuses:
      - verified: well-founded convergence within iteration budget
      - coinductive_streaming: productive generative recursion/fractal streams
      - counterexample: forbidden cycle or oscillating paradox under strict/well_founded policy
      - cyclic_fixedpoint: non-well-founded cycle settled under cyclic/greatest policy
      - budget_exceeded: iteration budget exhausted prior to convergence
    """

    _STRICT_CYCLE_POLICIES: frozenset[str] = frozenset(
        {"strict", "acyclic", "forbid_cycles", "well_founded", "strict_well_founded"}
    )

    @classmethod
    def solve(
        cls,
        nodes: Iterable[str] | dict[str, Any],
        dependencies: dict[str, Iterable[str]] | Iterable[tuple[str, str]],
        policy: str = "well_founded",
        max_iterations: int = 256,
        *,
        initial_values: dict[str, Any] | None = None,
        transition_fn: Callable[[str, dict[str, Any], list[str]], Any] | None = None,
        coinductive_nodes: Iterable[str] | None = None,
        streaming_generators: Iterable[str] | None = None,
    ) -> tuple[dict[str, Any], EvaluationReceipt]:
        """Solve grounding or custom fixedpoint iterations under a strict budget."""
        if isinstance(nodes, dict):
            node_list = [str(k) for k in nodes.keys()]
            base_initial = dict(nodes)
        else:
            node_list = [str(n) for n in nodes]
            base_initial = {}

        if initial_values is not None:
            base_initial.update(initial_values)

        # Normalize dependencies to node -> list[dep]
        dep_map: dict[str, list[str]] = {n: [] for n in node_list}
        if isinstance(dependencies, dict):
            for k, vs in dependencies.items():
                ks = str(k)
                dep_list = [str(x) for x in (vs or [])]
                if ks not in dep_map:
                    node_list.append(ks)
                dep_map[ks] = dep_list
        else:
            for src, dst in dependencies:
                s, d = str(src), str(dst)
                dep_map.setdefault(s, []).append(d)
                if s not in node_list:
                    node_list.append(s)

        node_set = set(node_list)
        external_bases: list[str] = []
        for n in node_list:
            for d in dep_map.get(n, []):
                if d not in node_set and d not in external_bases:
                    external_bases.append(d)

        if not node_list:
            return {}, EvaluationReceipt(
                status="verified",
                details={"iterations": 0, "policy": policy, "node_count": 0},
            )

        if max_iterations <= 0:
            grounded = {n: False for n in node_list}
            return grounded, EvaluationReceipt(
                status="budget_exceeded",
                witness=node_list[:16],
                details={"iterations": 0, "max_iterations": max_iterations, "policy": policy},
            )

        # Custom iterative operator path
        if transition_fn is not None:
            state: dict[str, Any] = {n: base_initial.get(n, False) for n in node_list}
            seen_states: dict[tuple[tuple[str, str], ...], int] = {}
            for step in range(1, max_iterations + 1):
                sig = tuple((n, repr(state[n])) for n in sorted(node_list))
                if sig in seen_states:
                    period = step - seen_states[sig]
                    status = (
                        "counterexample"
                        if policy in cls._STRICT_CYCLE_POLICIES
                        else "cyclic_fixedpoint"
                    )
                    return state, EvaluationReceipt(
                        status=status,
                        witness=[{"oscillation_period": period, "step": step}],
                        details={
                            "iterations": step,
                            "policy": policy,
                            "oscillation_period": period,
                        },
                    )
                seen_states[sig] = step
                next_state = {
                    n: transition_fn(n, state, list(dep_map.get(n, []))) for n in node_list
                }
                if next_state == state:
                    return next_state, EvaluationReceipt(
                        status="verified",
                        details={"iterations": step, "policy": policy},
                    )
                state = next_state

            return state, EvaluationReceipt(
                status="budget_exceeded",
                witness=[{"last_state_keys": sorted(node_list)[:16]}],
                details={"iterations": max_iterations, "max_iterations": max_iterations, "policy": policy},
            )

        # Structural grounding fixedpoint path
        coinductive_set = set(str(x) for x in (coinductive_nodes or [])) | set(
            str(x) for x in (streaming_generators or [])
        )
        is_coinductive_policy = policy in (
            "coinductive",
            "coinductive_streaming",
            "generative_fractal",
        )

        # Detect all cyclic components via SCC
        sccs = _find_sccs(node_list, dep_map)
        cycles: list[list[str]] = []
        cyclic_nodes: set[str] = set()
        for comp in sccs:
            if len(comp) > 1:
                cycles.append(comp)
                cyclic_nodes.update(comp)
            elif len(comp) == 1:
                only = comp[0]
                if only in dep_map.get(only, []):
                    cycles.append(comp)
                    cyclic_nodes.add(only)

        # Least-fixedpoint bottom-up propagation within max_iterations
        grounded: dict[str, bool] = {n: False for n in node_list}
        for n in node_list:
            in_deps = [d for d in dep_map.get(n, []) if d in node_set]
            if not in_deps:
                grounded[n] = True

        iterations = 0
        converged = False
        for step in range(1, max_iterations + 1):
            iterations = step
            changed = False
            next_grounded = dict(grounded)
            for n in node_list:
                if grounded[n]:
                    continue
                in_deps = [d for d in dep_map.get(n, []) if d in node_set]
                if all(grounded[d] for d in in_deps):
                    next_grounded[n] = True
                    changed = True
            grounded = next_grounded
            if not changed:
                converged = True
                break

        ungrounded = [n for n in node_list if not grounded[n]]
        assumptions = [f"external_base_node:{ext}" for ext in external_bases]

        # If propagation was still making progress when max_iterations ran out
        if not converged and ungrounded:
            # Verify whether at least one ungrounded node is ready to ground on the next step
            still_progressing = any(
                all(grounded[d] for d in dep_map.get(n, []) if d in node_set)
                for n in ungrounded
            )
            if still_progressing or not cycles:
                return grounded, EvaluationReceipt(
                    status="budget_exceeded",
                    assumptions=assumptions,
                    witness=ungrounded[:32],
                    details={
                        "iterations": iterations,
                        "max_iterations": max_iterations,
                        "policy": policy,
                        "ungrounded_count": len(ungrounded),
                    },
                )

        if not ungrounded:
            return grounded, EvaluationReceipt(
                status="verified",
                assumptions=assumptions,
                details={
                    "iterations": iterations,
                    "policy": policy,
                    "node_count": len(node_list),
                },
            )

        # Cycles exist among ungrounded nodes (or nodes depending on cycles)
        all_cycles_coinductive = is_coinductive_policy or (
            bool(cyclic_nodes) and cyclic_nodes.issubset(coinductive_set)
        )
        if all_cycles_coinductive:
            stream_grounded = {n: True for n in node_list}
            return stream_grounded, EvaluationReceipt(
                status="coinductive_streaming",
                assumptions=[*assumptions, f"coinductive_policy:{policy}"],
                witness=cycles,
                details={
                    "iterations": iterations,
                    "policy": policy,
                    "streaming_nodes": sorted(ungrounded),
                    "cycles": cycles,
                },
            )

        if policy in cls._STRICT_CYCLE_POLICIES:
            return grounded, EvaluationReceipt(
                status="counterexample",
                assumptions=assumptions,
                witness=cycles if cycles else ungrounded,
                details={
                    "iterations": iterations,
                    "policy": policy,
                    "grounded_nodes": sorted(n for n, ok in grounded.items() if ok),
                    "ungrounded_nodes": sorted(ungrounded),
                    "cycles": cycles,
                },
            )

        if policy in ("greatest_fixedpoint", "non_well_founded", "gfp"):
            gfp_map = {n: True for n in node_list}
            return gfp_map, EvaluationReceipt(
                status="cyclic_fixedpoint",
                assumptions=[*assumptions, f"greatest_fixedpoint_policy:{policy}"],
                witness=cycles,
                details={
                    "iterations": iterations,
                    "policy": policy,
                    "cyclic_nodes": sorted(cyclic_nodes),
                    "cycles": cycles,
                },
            )

        # Fallback cyclic_fixedpoint / least_fixedpoint policies: preserve grounded vs ungrounded distinction
        return grounded, EvaluationReceipt(
            status="cyclic_fixedpoint",
            assumptions=assumptions,
            witness=cycles if cycles else ungrounded,
            details={
                "iterations": iterations,
                "policy": policy,
                "grounded_nodes": sorted(n for n, ok in grounded.items() if ok),
                "ungrounded_nodes": sorted(ungrounded),
                "cycles": cycles,
            },
        )


# ======================================================================
# Executable Layer 0 Solvers: Cardinals, DerivedDomains, Grounding/Contagion, Omnipresence
# ======================================================================

_CARDINAL_KIND_ORDER: dict[str, int] = {
    "finite": 0,
    "countable_infinite": 1,
    "uncountable": 2,
    "transfinite": 3,
}

INACTIVE_SOURCE_STATES: frozenset[str] = frozenset(
    {"deactivated", "destroyed", "severed", "inactive", "extinguished"}
)

SUSTAINING_CONTRACT_IDS: frozenset[str] = frozenset(
    {"powered_by", "grounding", "sustaining_grounding", "emanation", "participates_in"}
)

SUSTAINING_TRAITS: frozenset[str] = frozenset(
    {
        "sustaining_dependency",
        "requires_active_source",
        "sustaining_grounding",
        "archetype_instantiation",
    }
)

CONTAGION_TRAITS: frozenset[str] = frozenset(
    {
        "contagion_backprop",
        "sympathetic_shadow_reflection",
        "sympathetic_resonance",
        "trans_branch_coalesce",
    }
)

CONTAGION_CONTRACT_IDS: frozenset[str] = frozenset(
    {
        "shadow_contagion",
        "contagion_backprop",
        "sympathetic_resonance",
        "trans_branch_coalesce",
    }
)

CONTAGION_TRIGGER_STATES: frozenset[str] = frozenset(
    {"manipulated", "corrupted", "coalescing", "shattered", "distorted", "altered"}
)


def _normalize_cardinal(value: Any) -> dict[str, Any]:
    """Normalize int, float, CardinalDescriptor, or dict into a canonical descriptor."""
    if isinstance(value, bool) or value is None:
        return {"valid": False, "kind": "unknown", "value": None, "tier": None, "rank": None, "has_explicit_rank": False}

    if isinstance(value, (int, float)):
        if math.isnan(value):
            return {"valid": False, "kind": "unknown", "value": None, "tier": None, "rank": None, "has_explicit_rank": False}
        if math.isinf(value):
            return {
                "valid": True,
                "kind": "transfinite",
                "value": None,
                "tier": "inf" if value > 0 else "-inf",
                "rank": None,
                "has_explicit_rank": False,
                "raw_inf": True,
            }
        return {
            "valid": True,
            "kind": "finite",
            "value": value,
            "tier": None,
            "rank": value,
            "has_explicit_rank": True,
        }

    if isinstance(value, CardinalDescriptor):
        raw = value.to_dict()
        # Preserve explicit rank (including rank=0) while leaving default rank=None unranked
        has_rank = raw.get("rank") is not None
    elif isinstance(value, dict):
        raw = dict(value)
        has_rank = "rank" in raw and raw["rank"] is not None
    else:
        return {"valid": False, "kind": "unknown", "value": None, "tier": None, "rank": None, "has_explicit_rank": False}

    kind = str(raw.get("kind", "finite")).strip().lower()
    if kind not in _CARDINAL_KIND_ORDER:
        return {"valid": False, "kind": kind, "value": None, "tier": raw.get("tier"), "rank": None, "has_explicit_rank": False}

    tier = str(raw["tier"]) if raw.get("tier") is not None else None
    raw_val = raw.get("value")
    raw_rank = raw.get("rank")

    num_val: int | float | None = None
    if raw_val is not None and not isinstance(raw_val, bool):
        try:
            fv = float(raw_val)
            if math.isnan(fv):
                return {"valid": False, "kind": kind, "value": None, "tier": tier, "rank": None, "has_explicit_rank": False}
            num_val = int(raw_val) if isinstance(raw_val, int) else fv
        except (TypeError, ValueError):
            return {"valid": False, "kind": kind, "value": None, "tier": tier, "rank": None, "has_explicit_rank": False}

    num_rank: int | float | None = None
    if raw_rank is not None and not isinstance(raw_rank, bool):
        try:
            fr = float(raw_rank)
            if math.isnan(fr):
                return {"valid": False, "kind": kind, "value": num_val, "tier": tier, "rank": None, "has_explicit_rank": False}
            num_rank = int(raw_rank) if isinstance(raw_rank, int) else fr
        except (TypeError, ValueError):
            return {"valid": False, "kind": kind, "value": num_val, "tier": tier, "rank": None, "has_explicit_rank": False}

    if kind == "finite":
        finite_mag = num_val if num_val is not None else num_rank
        if finite_mag is None:
            return {"valid": False, "kind": kind, "value": None, "tier": tier, "rank": None, "has_explicit_rank": False}
        return {
            "valid": True,
            "kind": "finite",
            "value": finite_mag,
            "tier": tier,
            "rank": finite_mag,
            "has_explicit_rank": True,
        }

    return {
        "valid": True,
        "kind": kind,
        "value": num_val,
        "tier": tier,
        "rank": num_rank if has_rank else None,
        "has_explicit_rank": bool(has_rank and num_rank is not None),
    }


def compare_cardinals(a: Any, b: Any) -> dict[str, Any]:
    """Compare two finite or transfinite cardinal descriptors deterministically.

    Accepts `int`, `float`, `CardinalDescriptor`, or descriptor dicts with keys
    `kind`, `tier`, `rank`, `value`.
    """
    na = _normalize_cardinal(a)
    nb = _normalize_cardinal(b)

    if not na["valid"] or not nb["valid"]:
        return {
            "relation": "incomparable",
            "left_rank": na["rank"],
            "right_rank": nb["rank"],
            "left_kind": na["kind"],
            "right_kind": nb["kind"],
            "receipt_status": "approximate",
        }

    ka = _CARDINAL_KIND_ORDER[na["kind"]]
    kb = _CARDINAL_KIND_ORDER[nb["kind"]]

    # Case 1: Both finite
    if ka == 0 and kb == 0:
        va = float(na["value"])
        vb = float(nb["value"])
        if abs(va - vb) <= 1e-12:
            rel = "=="
        elif va < vb:
            rel = "<"
        else:
            rel = ">"
        return {
            "relation": rel,
            "left_rank": na["rank"],
            "right_rank": nb["rank"],
            "left_kind": "finite",
            "right_kind": "finite",
            "receipt_status": "exact",
        }

    # Case 2: Exactly one finite, one infinite
    if (ka == 0) != (kb == 0):
        rel = "<" if ka == 0 else ">"
        return {
            "relation": rel,
            "left_rank": na["rank"] if na["rank"] is not None else ka,
            "right_rank": nb["rank"] if nb["rank"] is not None else kb,
            "left_kind": na["kind"],
            "right_kind": nb["kind"],
            "receipt_status": "exact",
        }

    # Case 3: Both infinite
    ra = na["rank"]
    rb = nb["rank"]

    if na["has_explicit_rank"] and nb["has_explicit_rank"] and ra is not None and rb is not None:
        rfa, rfb = float(ra), float(rb)
        if abs(rfa - rfb) > 1e-12:
            rel = "<" if rfa < rfb else ">"
            # Check consistency with kind hierarchy
            contradicts_kind = (ka < kb and rel == ">") or (ka > kb and rel == "<")
            return {
                "relation": rel,
                "left_rank": ra,
                "right_rank": rb,
                "left_kind": na["kind"],
                "right_kind": nb["kind"],
                "receipt_status": "approximate" if contradicts_kind else "exact",
            }
        # Equal explicit ranks: check kind then tier
        if ka != kb:
            rel = "<" if ka < kb else ">"
            return {
                "relation": rel,
                "left_rank": ra,
                "right_rank": rb,
                "left_kind": na["kind"],
                "right_kind": nb["kind"],
                "receipt_status": "exact",
            }
        if na["tier"] is not None and nb["tier"] is not None and na["tier"] != nb["tier"]:
            return {
                "relation": "incomparable",
                "left_rank": ra,
                "right_rank": rb,
                "left_kind": na["kind"],
                "right_kind": nb["kind"],
                "receipt_status": "approximate",
            }
        return {
            "relation": "==",
            "left_rank": ra,
            "right_rank": rb,
            "left_kind": na["kind"],
            "right_kind": nb["kind"],
            "receipt_status": "exact",
        }

    # At least one lacks explicit rank: order by kind if distinct
    if ka != kb:
        rel = "<" if ka < kb else ">"
        return {
            "relation": rel,
            "left_rank": ra if ra is not None else ka,
            "right_rank": rb if rb is not None else kb,
            "left_kind": na["kind"],
            "right_kind": nb["kind"],
            "receipt_status": "exact",
        }

    # Same infinite kind, missing explicit rank on at least one side
    if na["kind"] == "countable_infinite":
        return {
            "relation": "==",
            "left_rank": ra if ra is not None else ka,
            "right_rank": rb if rb is not None else kb,
            "left_kind": na["kind"],
            "right_kind": nb["kind"],
            "receipt_status": "exact",
        }

    if na["tier"] is not None and nb["tier"] is not None and na["tier"] == nb["tier"]:
        return {
            "relation": "==",
            "left_rank": ra if ra is not None else ka,
            "right_rank": rb if rb is not None else kb,
            "left_kind": na["kind"],
            "right_kind": nb["kind"],
            "receipt_status": "approximate",
        }

    return {
        "relation": "incomparable",
        "left_rank": ra if ra is not None else ka,
        "right_rank": rb if rb is not None else kb,
        "left_kind": na["kind"],
        "right_kind": nb["kind"],
        "receipt_status": "approximate",
    }


def _normalize_states_map(states_by_entity: Any) -> dict[str, dict[str, str]]:
    """Normalize states into entity_id -> {machine_id: state_value_str}."""
    out: dict[str, dict[str, str]] = {}
    if isinstance(states_by_entity, dict):
        for eid_raw, val in states_by_entity.items():
            eid = str(eid_raw)
            if isinstance(val, dict):
                out[eid] = {str(mk): str(mv) for mk, mv in val.items() if mv is not None}
            elif isinstance(val, list):
                m_map: dict[str, str] = {}
                for rec in val:
                    if isinstance(rec, dict):
                        mk = str(rec.get("machine_id") or "state")
                        mv = rec.get("value")
                        if mv is not None:
                            m_map[mk] = str(mv)
                out[eid] = m_map
            elif val is not None:
                out[eid] = {"status": str(val)}
    elif isinstance(states_by_entity, list):
        for rec in states_by_entity:
            if not isinstance(rec, dict):
                continue
            eid = str(rec.get("entity_id") or "")
            if not eid:
                continue
            mk = str(rec.get("machine_id") or "state")
            mv = rec.get("value")
            if mv is not None:
                out.setdefault(eid, {})[mk] = str(mv)
    return out


def _normalize_contracts_map(relation_contracts: Any) -> dict[str, dict[str, Any]]:
    """Normalize relation contracts into contract_id -> dict."""
    out: dict[str, dict[str, Any]] = {}
    if isinstance(relation_contracts, dict):
        for k, v in relation_contracts.items():
            if isinstance(v, RelationContract):
                out[str(k)] = v.to_dict()
            elif isinstance(v, dict):
                cid = str(v.get("contract_id") or k)
                out[cid] = dict(v)
                out[str(k)] = dict(v)
    elif isinstance(relation_contracts, (list, tuple)):
        for item in relation_contracts:
            if isinstance(item, RelationContract):
                out[item.contract_id] = item.to_dict()
            elif isinstance(item, dict) and item.get("contract_id"):
                out[str(item["contract_id"])] = dict(item)
    return out


def _normalize_containment_children(
    containment_map: dict[str, Any] | None,
    edges: Iterable[dict[str, Any]] | None,
) -> dict[str, list[str]]:
    """Normalize parent->children OR child->parent containment map plus containment edges."""
    children: dict[str, list[str]] = {}
    raw = containment_map or {}

    if raw:
        is_parent_to_children = any(isinstance(v, (list, tuple, set)) for v in raw.values())
        if is_parent_to_children:
            for p, chs in raw.items():
                ps = str(p)
                if isinstance(chs, (list, tuple, set)):
                    for c in chs:
                        cs = str(c)
                        if cs not in children.setdefault(ps, []):
                            children[ps].append(cs)
                elif chs is not None:
                    cs = str(chs)
                    if cs not in children.setdefault(ps, []):
                        children[ps].append(cs)
        else:
            for child, parent in raw.items():
                if parent is None:
                    continue
                ps, cs = str(parent), str(child)
                if cs not in children.setdefault(ps, []):
                    children[ps].append(cs)

    for raw_ed in edges or []:
        ed = raw_ed.to_dict() if hasattr(raw_ed, "to_dict") else dict(raw_ed)
        proj = str(ed.get("projection") or "").lower()
        cid = str(ed.get("contract_id") or "").lower()
        if proj != "containment" and cid not in ("contains", "contained_in", "member_of", "located_in", "inside"):
            continue
        src = str(ed.get("source_id") or ed.get("source") or "")
        dst = str(ed.get("target_id") or ed.get("target") or "")
        if not src or not dst:
            continue
        meta = ed.get("metadata") if isinstance(ed.get("metadata"), dict) else {}
        if meta.get("role") == "child_to_parent" or cid in ("contained_in", "member_of", "located_in", "inside"):
            parent_id, child_id = dst, src
        else:
            parent_id, child_id = src, dst
        if child_id not in children.setdefault(parent_id, []):
            children[parent_id].append(child_id)

    for k in children:
        children[k].sort()
    return children


def _entity_is_symbolic_or_infinite(ent: dict[str, Any] | None) -> bool:
    if not isinstance(ent, dict):
        return False
    mode = str(ent.get("ontological_mode") or "").lower()
    if mode in ("beyond_being", "symbolic_infinite", "coinductive"):
        return True
    attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
    if attrs.get("symbolic") is True or attrs.get("infinite") is True:
        return True
    card = attrs.get("cardinality") or attrs.get("cardinal")
    if isinstance(card, dict) and str(card.get("kind", "finite")).lower() != "finite":
        return True
    if isinstance(card, str) and card.lower() in ("infinite", "transfinite", "uncountable", "countable_infinite"):
        return True
    tier = attrs.get("cardinal_tier")
    if isinstance(tier, str) and ("∞" in tier or "aleph" in tier.lower() or "inf" in tier.lower()):
        return True
    return False


def evaluate_derived_domains(
    derived_domains: Iterable[DerivedDomain | dict[str, Any]],
    *,
    entities_by_id: dict[str, dict[str, Any]],
    containment_map: dict[str, Any] | None,
    edges: Iterable[dict[str, Any]] | None,
) -> dict[str, Any]:
    """Compute concrete membership, exclusions, missing references, and receipts for DerivedDomains."""
    norm_domains: list[dict[str, Any]] = []
    for item in derived_domains or []:
        if isinstance(item, DerivedDomain):
            norm_domains.append(item.to_dict())
        elif isinstance(item, dict):
            norm_domains.append(DerivedDomain.from_dict(item).to_dict())

    edge_list = [
        ed.to_dict() if hasattr(ed, "to_dict") else dict(ed)
        for ed in (edges or [])
        if isinstance(ed, dict) or hasattr(ed, "to_dict")
    ]
    children_of = _normalize_containment_children(containment_map, edge_list)

    # Directed edge adjacency for intersection & recursive_chain traversal
    edge_out: dict[str, list[str]] = {}
    for ed in edge_list:
        src = str(ed.get("source_id") or ed.get("source") or "")
        dst = str(ed.get("target_id") or ed.get("target") or "")
        if src and dst:
            edge_out.setdefault(src, []).append(dst)
    for k in edge_out:
        edge_out[k] = sorted(set(edge_out[k]))

    domain_ids_set = {d["domain_id"] for d in norm_domains if d.get("domain_id")}
    entities_by_domain: dict[str, set[str]] = {}
    for eid, ent in entities_by_id.items():
        if isinstance(ent, dict) and ent.get("domain_id"):
            did = str(ent["domain_id"])
            if did != eid:
                entities_by_domain.setdefault(did, set()).add(eid)

    known_refs: set[str] = (
        set(entities_by_id.keys())
        | domain_ids_set
        | set(children_of.keys())
        | set(entities_by_domain.keys())
    )

    def _descendants(root_ref: str, max_depth: int = 32) -> tuple[set[str], bool]:
        visited: set[str] = set()
        queue: list[tuple[str, int]] = [(root_ref, 0)]
        bounded = False
        while queue:
            cur, depth = queue.pop(0)
            for ch in children_of.get(cur, []):
                if ch == root_ref:
                    bounded = True
                    continue
                if ch not in visited:
                    if depth + 1 > max_depth:
                        bounded = True
                        continue
                    visited.add(ch)
                    queue.append((ch, depth + 1))
        return visited, bounded

    evaluated_members: dict[str, set[str]] = {}

    def _resolve_ref_members(ref: str) -> tuple[set[str], bool]:
        desc, bounded = _descendants(ref)
        members = set(desc)
        members.update(entities_by_domain.get(ref, set()))
        if ref in evaluated_members:
            members.update(evaluated_members[ref])
        members.discard(ref)
        return members, bounded

    # Up to 3 fixedpoint passes so derived domains referencing other derived domains settle cleanly
    domain_results: dict[str, dict[str, Any]] = {}
    max_passes = max(1, min(len(norm_domains) + 1, 8))

    for _pass in range(max_passes):
        changed = False
        for dd in norm_domains:
            did = dd["domain_id"]
            op = str(dd.get("op") or "union").strip().lower()
            operands = [str(x) for x in (dd.get("operands") or [])]
            host_ref = str(dd["host_ref"]) if dd.get("host_ref") is not None else None
            minus_refs = [str(x) for x in (dd.get("minus_refs") or [])]

            missing_refs: list[str] = []
            assumptions: list[str] = []
            omissions: list[str] = []
            is_bounded = False

            refs_to_check: list[str] = []
            if op == "complement":
                if host_ref is not None:
                    refs_to_check.append(host_ref)
                refs_to_check.extend(minus_refs)
            else:
                refs_to_check.extend(operands)
                if host_ref is not None:
                    refs_to_check.append(host_ref)

            for r in refs_to_check:
                if r not in known_refs:
                    if r not in missing_refs:
                        missing_refs.append(r)
                elif _entity_is_symbolic_or_infinite(entities_by_id.get(r)):
                    is_bounded = True
                    assumptions.append(f"symbolic_or_infinite_ref:{r}")

            if _entity_is_symbolic_or_infinite(entities_by_id.get(did)):
                is_bounded = True
                assumptions.append(f"symbolic_or_infinite_domain:{did}")

            if missing_refs:
                is_bounded = True
                for mr in missing_refs:
                    omissions.append(f"missing_ref:{mr}")

            derived_set: set[str] = set()
            excluded_set: set[str] = set()

            if op == "union":
                for op_ref in operands:
                    mset, bnd = _resolve_ref_members(op_ref)
                    derived_set.update(mset)
                    if bnd:
                        is_bounded = True
                self_m, self_b = _resolve_ref_members(did)
                derived_set.update(self_m)
                if self_b:
                    is_bounded = True
                derived_set.discard(did)

            elif op == "intersection":
                per_op_contained: list[set[str]] = []
                per_op_edges: list[set[str]] = []
                for op_ref in operands:
                    mset, bnd = _resolve_ref_members(op_ref)
                    per_op_contained.append(mset)
                    per_op_edges.append(set(edge_out.get(op_ref, [])))
                    if bnd:
                        is_bounded = True
                if per_op_contained:
                    derived_set.update(set.intersection(*per_op_contained))
                if per_op_edges:
                    derived_set.update(set.intersection(*per_op_edges))
                self_m, self_b = _resolve_ref_members(did)
                derived_set.update(self_m)
                if self_b:
                    is_bounded = True
                derived_set.difference_update(operands)
                derived_set.discard(did)

            elif op == "complement":
                host_members: set[str] = set()
                if host_ref is not None:
                    hm, hb = _resolve_ref_members(host_ref)
                    host_members.update(hm)
                    if hb:
                        is_bounded = True
                self_m, self_b = _resolve_ref_members(did)
                host_members.update(self_m)
                if self_b:
                    is_bounded = True

                for mref in minus_refs:
                    if mref in entities_by_id or mref in host_members:
                        excluded_set.add(mref)
                    sub_m, sub_b = _resolve_ref_members(mref)
                    excluded_set.update(sub_m)
                    if sub_b:
                        is_bounded = True

                derived_set = set(host_members) - excluded_set
                derived_set.discard(did)
                if host_ref is not None:
                    derived_set.discard(host_ref)

            elif op == "recursive_chain":
                is_bounded = True
                assumptions.append(f"recursive_chain_bounded_traversal:{did}")
                seeds = list(operands)
                if host_ref is not None and host_ref not in seeds:
                    seeds.append(host_ref)
                visited_chain: set[str] = set()
                cycle_hit = False
                max_chain_depth = 32
                q: list[tuple[str, int]] = [(s, 0) for s in seeds if s in known_refs]
                while q:
                    cur, depth = q.pop(0)
                    if cur in visited_chain:
                        cycle_hit = True
                        continue
                    visited_chain.add(cur)
                    if depth >= max_chain_depth:
                        omissions.append(f"recursive_chain_depth_limit:{max_chain_depth}")
                        continue
                    next_nodes = sorted(set(children_of.get(cur, [])) | set(edge_out.get(cur, [])))
                    for nxt in next_nodes:
                        if nxt in visited_chain:
                            cycle_hit = True
                        elif nxt in entities_by_id:
                            q.append((nxt, depth + 1))
                if cycle_hit:
                    assumptions.append(f"recursive_chain_cycle_detected:{did}")
                derived_set = {x for x in visited_chain if x in entities_by_id}

            else:
                is_bounded = True
                assumptions.append(f"unknown_derived_domain_op:{op}")
                for op_ref in operands:
                    mset, _ = _resolve_ref_members(op_ref)
                    derived_set.update(mset)

            prev = evaluated_members.get(did)
            if prev != derived_set:
                evaluated_members[did] = set(derived_set)
                changed = True

            receipt = EvaluationReceipt(
                status="bounded" if is_bounded else "exact",
                assumptions=assumptions,
                lossy_omissions=omissions,
                details={
                    "domain_id": did,
                    "op": op,
                    "member_count": len(derived_set),
                    "excluded_count": len(excluded_set),
                    "missing_ref_count": len(missing_refs),
                },
            )
            domain_results[did] = {
                "domain_id": did,
                "op": op,
                "operands": list(operands),
                "host_ref": host_ref,
                "minus_refs": list(minus_refs),
                "missing_refs": sorted(missing_refs),
                "derived_members": sorted(derived_set),
                "excluded_members": sorted(excluded_set),
                "member_count": len(derived_set),
                "receipt": receipt.to_dict(),
            }
        if not changed:
            break

    # Build entity_memberships reverse index
    entity_memberships: dict[str, list[dict[str, str]]] = {}

    def _add_membership(eid: str, domain_id: str, op: str, role: str) -> None:
        entry = {"domain_id": domain_id, "op": op, "role": role}
        bucket = entity_memberships.setdefault(eid, [])
        if entry not in bucket:
            bucket.append(entry)

    all_missing: set[str] = set()
    any_bounded = False
    all_assumptions: list[str] = []
    all_omissions: list[str] = []

    for did, res in domain_results.items():
        op = res["op"]
        all_missing.update(res["missing_refs"])
        if res["receipt"]["status"] != "exact":
            any_bounded = True
        for a in res["receipt"].get("assumptions", []):
            if a not in all_assumptions:
                all_assumptions.append(a)
        for o in res["receipt"].get("lossy_omissions", []):
            if o not in all_omissions:
                all_omissions.append(o)

        if res["host_ref"] is not None:
            _add_membership(res["host_ref"], did, op, "host")
        for op_ref in res["operands"]:
            _add_membership(op_ref, did, op, "operand")
        for ex_id in res["excluded_members"]:
            _add_membership(ex_id, did, op, "excluded")
        for mem_id in res["derived_members"]:
            _add_membership(mem_id, did, op, "member")

    overall_receipt = EvaluationReceipt(
        status="bounded" if any_bounded else "exact",
        assumptions=all_assumptions,
        lossy_omissions=all_omissions,
        details={
            "domain_count": len(domain_results),
            "missing_refs_count": len(all_missing),
        },
    )
    return {
        "domains": domain_results,
        "entity_memberships": entity_memberships,
        "missing_refs_total": sorted(all_missing),
        "receipt": overall_receipt.to_dict(),
    }


def evaluate_grounding_and_contagion(
    *,
    entities_by_id: dict[str, dict[str, Any]],
    states_by_entity: dict[str, Any] | list[dict[str, Any]],
    edges: Iterable[dict[str, Any]],
    relation_contracts: dict[str, Any] | list[dict[str, Any]],
    branches: Iterable[dict[str, Any]] | dict[str, Any] | None = None,
    anchors_by_entity: dict[str, dict[str, Any]] | None = None,
    law_rigidity_map: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Evaluate sustaining grounding cascades and sympathetic contagion back-propagation.

    100% pure, deterministic, cycle-safe, bounded-hop Layer 0 solver.
    """
    norm_states = _normalize_states_map(states_by_entity)
    contracts_map = _normalize_contracts_map(relation_contracts)
    edge_list = [
        ed.to_dict() if hasattr(ed, "to_dict") else dict(ed)
        for ed in (edges or [])
        if isinstance(ed, dict) or hasattr(ed, "to_dict")
    ]

    # Collect all known entity IDs
    all_eids: set[str] = set(entities_by_id.keys()) | set(norm_states.keys())
    for ed in edge_list:
        s = str(ed.get("source_id") or ed.get("source") or "")
        t = str(ed.get("target_id") or ed.get("target") or "")
        if s:
            all_eids.add(s)
        if t:
            all_eids.add(t)

    # Normalize optional branches map
    branch_labels: dict[str, str] = {}
    if isinstance(branches, dict):
        for bk, bv in branches.items():
            if isinstance(bv, dict):
                branch_labels[str(bk)] = str(bv.get("label") or bk)
            else:
                branch_labels[str(bk)] = str(bk)
    elif isinstance(branches, (list, tuple)):
        for b in branches:
            if isinstance(b, dict) and b.get("branch_id"):
                branch_labels[str(b["branch_id"])] = str(b.get("label") or b["branch_id"])

    # ------------------------------------------------------------------
    # Part 1: Sustaining Grounding Cascade (cycle-safe fixedpoint)
    # ------------------------------------------------------------------
    # Edge direction: source sustains target (unless metadata/contract reverses direction)
    sustaining_edges_by_dep: dict[str, list[dict[str, Any]]] = {}
    sustaining_dependents: set[str] = set()

    for ed in edge_list:
        cid = str(ed.get("contract_id") or "").strip().lower()
        proj = str(ed.get("projection") or "").strip().lower()
        role = str(ed.get("explanatory_role") or "").strip().lower()
        meta = ed.get("metadata") if isinstance(ed.get("metadata"), dict) else {}
        rc = contracts_map.get(str(ed.get("contract_id") or "")) or contracts_map.get(cid) or {}
        traits = {str(t).strip().lower() for t in (rc.get("traits") or [])}
        separability = str(rc.get("separability") or "").strip().lower()

        is_sustaining = (
            cid in SUSTAINING_CONTRACT_IDS
            or proj in SUSTAINING_CONTRACT_IDS
            or role in ("atemporal_grounding", "sustaining_grounding")
            or bool(traits & SUSTAINING_TRAITS)
            or separability == "source_independent_target_dependent"
            or bool(meta.get("sustaining"))
        )
        if not is_sustaining:
            continue

        src = str(ed.get("source_id") or ed.get("source") or "")
        dst = str(ed.get("target_id") or ed.get("target") or "")
        if not src or not dst or src == dst:
            continue

        roles_spec = rc.get("roles") if isinstance(rc.get("roles"), dict) else {}
        if meta.get("direction") == "dependent_to_source" or roles_spec.get("direction") == "dependent_to_source":
            source_id, dependent_id = dst, src
        else:
            source_id, dependent_id = src, dst

        weights_spec = rc.get("weights_spec") if isinstance(rc.get("weights_spec"), dict) else {}
        cascade_state = str(
            meta.get("cascade_state")
            or weights_spec.get("cascade_state")
            or roles_spec.get("cascade_state")
            or "deactivated"
        )
        cascade_machine_id = meta.get("cascade_machine_id") or weights_spec.get("cascade_machine_id")
        custom_inactive = meta.get("inactive_states") or weights_spec.get("inactive_states")
        inactive_set = (
            {str(x).strip().lower() for x in custom_inactive}
            if isinstance(custom_inactive, (list, tuple, set))
            else set(INACTIVE_SOURCE_STATES)
        )

        sustaining_dependents.add(dependent_id)
        sustaining_edges_by_dep.setdefault(dependent_id, []).append(
            {
                "edge_id": str(ed.get("edge_id") or f"sustain:{source_id}->{dependent_id}"),
                "contract_id": str(ed.get("contract_id") or proj or "grounding"),
                "source_id": source_id,
                "dependent_id": dependent_id,
                "edge_status": str(ed.get("status") or "open").strip().lower(),
                "cascade_state": cascade_state,
                "cascade_machine_id": str(cascade_machine_id) if cascade_machine_id is not None else None,
                "inactive_states": inactive_set,
            }
        )

    def _direct_source_failure_reason(eid: str, inactive_set: set[str]) -> str | None:
        ent = entities_by_id.get(eid)
        if isinstance(ent, dict) and ent.get("in_world_exists") is False:
            ont_mode = str(ent.get("ontological_mode") or "").strip().lower()
            if ont_mode != "non_existent_active":
                return "source_in_world_exists_false"
        for mid, val in sorted(norm_states.get(eid, {}).items()):
            if str(val).strip().lower() in inactive_set:
                return f"source_state:{mid}={val}"
        return None

    # Fixedpoint propagation for sustaining grounding
    broken_dependencies: dict[str, list[dict[str, Any]]] = {}
    ungrounded_cascade_set: set[str] = set()
    first_chain_by_entity: dict[str, list[str]] = {}
    cascade_state_choice: dict[str, tuple[str, str | None]] = {}

    max_iters = max(2, len(all_eids) + 2)
    for _ in range(max_iters):
        changed = False
        for dep_id in sorted(sustaining_edges_by_dep.keys()):
            for link in sustaining_edges_by_dep[dep_id]:
                src_id = link["source_id"]
                reason: str | None = None
                chain: list[str] | None = None

                if link["edge_status"] in ("severed", "broken", "closed", "inactive"):
                    reason = f"edge_status:{link['edge_status']}"
                    chain = [src_id, dep_id]
                else:
                    direct_reason = _direct_source_failure_reason(src_id, link["inactive_states"])
                    if direct_reason is not None:
                        reason = direct_reason
                        chain = [src_id, dep_id]
                    elif src_id in ungrounded_cascade_set:
                        prev_chain = first_chain_by_entity.get(src_id, [src_id])
                        if dep_id not in prev_chain:
                            reason = f"upstream_ungrounded_cascade:{src_id}"
                            chain = [*prev_chain, dep_id]

                if reason is not None and chain is not None:
                    entry = {
                        "source_id": src_id,
                        "edge_id": link["edge_id"],
                        "contract_id": link["contract_id"],
                        "reason": reason,
                        "chain": chain,
                    }
                    bucket = broken_dependencies.setdefault(dep_id, [])
                    if not any(b["edge_id"] == entry["edge_id"] and b["source_id"] == src_id for b in bucket):
                        bucket.append(entry)
                        changed = True
                    if dep_id not in ungrounded_cascade_set:
                        ungrounded_cascade_set.add(dep_id)
                        first_chain_by_entity[dep_id] = chain
                        cascade_state_choice[dep_id] = (
                            link["cascade_state"],
                            link["cascade_machine_id"],
                        )
                        changed = True
        if not changed:
            break

    # Compute grounding_status and effective_states_override
    grounding_status: dict[str, str] = {}
    effective_states_override: dict[str, dict[str, str]] = {}
    effective_states: dict[str, dict[str, str]] = {
        eid: dict(m_map) for eid, m_map in norm_states.items()
    }

    for eid in sorted(all_eids):
        if eid in ungrounded_cascade_set:
            grounding_status[eid] = "ungrounded_cascade"
            c_state, c_mid = cascade_state_choice.get(eid, ("deactivated", None))
            overrides: dict[str, str] = {}
            existing_machines = norm_states.get(eid, {})
            if c_mid is not None:
                overrides[c_mid] = c_state
            elif existing_machines:
                for mid, cur_val in sorted(existing_machines.items()):
                    if str(cur_val).strip().lower() not in INACTIVE_SOURCE_STATES:
                        overrides[mid] = c_state
                if not overrides:
                    # All machines already inactive; still record override on first machine for clarity
                    first_mid = sorted(existing_machines.keys())[0]
                    overrides[first_mid] = c_state
            else:
                overrides["status"] = c_state
            effective_states_override[eid] = overrides
            effective_states.setdefault(eid, {}).update(overrides)
        elif _direct_source_failure_reason(eid, set(INACTIVE_SOURCE_STATES)) is not None:
            grounding_status[eid] = "source_inactive"
        else:
            grounding_status[eid] = "grounded"

    # ------------------------------------------------------------------
    # Part 2: Sympathetic Contagion Back-Propagation (cycle-safe, bounded hops)
    # ------------------------------------------------------------------
    contagion_adj: dict[str, list[dict[str, Any]]] = {}
    for ed in edge_list:
        cid_raw = str(ed.get("contract_id") or "")
        cid = cid_raw.strip().lower()
        meta = ed.get("metadata") if isinstance(ed.get("metadata"), dict) else {}
        rc = contracts_map.get(cid_raw) or contracts_map.get(cid) or {}
        traits = {str(t).strip().lower() for t in (rc.get("traits") or [])}

        is_contagion = (
            bool(traits & CONTAGION_TRAITS)
            or cid in CONTAGION_CONTRACT_IDS
            or bool(meta.get("contagion"))
        )
        if not is_contagion:
            continue

        src = str(ed.get("source_id") or ed.get("source") or "")
        dst = str(ed.get("target_id") or ed.get("target") or "")
        if not src or not dst or src == dst:
            continue

        weight_val = ed.get("weight")
        edge_weight = float(weight_val) if weight_val is not None else 1.0
        weights_spec = rc.get("weights_spec") if isinstance(rc.get("weights_spec"), dict) else {}
        roles_spec = rc.get("roles") if isinstance(rc.get("roles"), dict) else {}
        bidirectional = bool(
            meta.get("bidirectional")
            or weights_spec.get("bidirectional")
            or roles_spec.get("bidirectional")
        )
        link_info = {
            "edge_id": str(ed.get("edge_id") or f"contagion:{src}->{dst}"),
            "contract_id": cid_raw or "contagion",
            "traits": traits,
            "weight": edge_weight,
            "metadata": meta,
            "weights_spec": weights_spec,
            "source_branch_id": ed.get("source_branch_id"),
            "target_branch_id": ed.get("target_branch_id"),
        }
        contagion_adj.setdefault(src, []).append({**link_info, "target": dst})
        if bidirectional:
            contagion_adj.setdefault(dst, []).append({**link_info, "target": src})

    # Detect directly triggered contagion sources
    triggered_sources: list[tuple[str, str, float]] = []
    for eid in sorted(all_eids):
        trigger_state: str | None = None
        for mid, val in sorted(effective_states.get(eid, {}).items()):
            v_low = str(val).strip().lower()
            if v_low in CONTAGION_TRIGGER_STATES:
                trigger_state = v_low
                break
        ent = entities_by_id.get(eid) or {}
        attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
        if trigger_state is None and (attrs.get("contagion_delta") or attrs.get("contagion_active") is True):
            delta_val = attrs.get("contagion_delta")
            trigger_state = str(delta_val) if isinstance(delta_val, str) and delta_val.strip() else "contagion_delta"

        if trigger_state is not None:
            raw_int = attrs.get("contagion_intensity", 1.0)
            try:
                base_intensity = float(raw_int)
            except (TypeError, ValueError):
                base_intensity = 1.0
            triggered_sources.append((eid, trigger_state, max(0.0, base_intensity)))

    max_contagion_hops = 4
    hop_limit_reached = False
    contagion_effects: dict[str, list[dict[str, Any]]] = {}

    for orig_src, trigger_state, base_intensity in triggered_sources:
        visited_for_src: set[str] = {orig_src}
        queue: list[tuple[str, int, float]] = [(orig_src, 0, base_intensity)]
        while queue:
            cur_node, hop, cur_intensity = queue.pop(0)
            out_links = contagion_adj.get(cur_node, [])
            if hop >= max_contagion_hops:
                if out_links:
                    hop_limit_reached = True
                continue
            for link in out_links:
                tgt = link["target"]
                if tgt in visited_for_src:
                    continue
                visited_for_src.add(tgt)

                w_coherence = 1.0
                if isinstance(anchors_by_entity, dict):
                    a_src = anchors_by_entity.get(cur_node)
                    a_tgt = anchors_by_entity.get(tgt)
                    w_src = a_src.get("w_coords") if isinstance(a_src, dict) else None
                    w_tgt = a_tgt.get("w_coords") if isinstance(a_tgt, dict) else None
                    if isinstance(w_src, (list, tuple)) and isinstance(w_tgt, (list, tuple)) and w_src and w_tgt:
                        dim_w = min(len(w_src), len(w_tgt))
                        dw2 = sum((float(w_src[i]) - float(w_tgt[i])) ** 2 for i in range(dim_w))
                        lam = float(link["weights_spec"].get("w_coherence_scale", 1.0))
                        w_coherence = math.exp(-dw2 / max(1e-6, 2.0 * lam * lam))
                rig_boost = 1.0
                if isinstance(law_rigidity_map, dict):
                    tgt_dom = str((entities_by_id.get(tgt) or {}).get("domain_id") or "default")
                    sig = law_rigidity_map.get(tgt_dom, law_rigidity_map.get("global", 1.0))
                    rig_boost = 1.0 + max(0.0, 1.0 - float(sig))
                next_intensity = round(cur_intensity * link["weight"] * (0.7 ** hop) * w_coherence * rig_boost, 4)
                traits = link["traits"]
                cid_low = link["contract_id"].strip().lower()
                if (
                    "trans_branch_coalesce" in traits
                    or cid_low == "trans_branch_coalesce"
                    or trigger_state == "coalescing"
                ):
                    effect_kind = "trans_branch_coalesce"
                elif (
                    "contagion_backprop" in traits
                    or "sympathetic_shadow_reflection" in traits
                    or cid_low == "shadow_contagion"
                ):
                    effect_kind = "contagion_backprop"
                else:
                    effect_kind = "sympathetic_resonance"

                prop_state = str(
                    link["metadata"].get("propagated_state")
                    or link["weights_spec"].get("propagated_state")
                    or f"contagion_{trigger_state}"
                )
                src_name = str((entities_by_id.get(orig_src) or {}).get("name") or orig_src)
                tgt_name = str((entities_by_id.get(tgt) or {}).get("name") or tgt)
                branch_note = ""
                if link.get("source_branch_id") and link.get("target_branch_id"):
                    sb = branch_labels.get(str(link["source_branch_id"]), str(link["source_branch_id"]))
                    tb = branch_labels.get(str(link["target_branch_id"]), str(link["target_branch_id"]))
                    branch_note = f" [{sb} -> {tb}]"
                summary = (
                    f"{src_name} ({trigger_state}) -> {tgt_name} via {link['contract_id']} "
                    f"[{effect_kind}, intensity={next_intensity:g}]{branch_note}"
                )
                contagion_effects.setdefault(tgt, []).append(
                    {
                        "source_id": orig_src,
                        "via_id": cur_node,
                        "edge_id": link["edge_id"],
                        "contract_id": link["contract_id"],
                        "effect_kind": effect_kind,
                        "intensity": next_intensity,
                        "hop": hop + 1,
                        "trigger_state": trigger_state,
                        "propagated_state": prop_state,
                        "summary": summary,
                    }
                )
                queue.append((tgt, hop + 1, next_intensity))

    for tgt in contagion_effects:
        contagion_effects[tgt].sort(
            key=lambda item: (item["hop"], -item["intensity"], item["source_id"], item["edge_id"])
        )

    receipt = EvaluationReceipt(
        status="bounded" if hop_limit_reached else "verified",
        assumptions=[f"contagion_max_hops:{max_contagion_hops}"] if hop_limit_reached else [],
        details={
            "ungrounded_cascade_count": len(ungrounded_cascade_set),
            "contagion_source_count": len(triggered_sources),
            "contagion_target_count": len(contagion_effects),
        },
    )

    active_contagion_sources = [src for src, _, _ in triggered_sources]
    return {
        "grounding_status": grounding_status,
        "broken_dependencies": broken_dependencies,
        "effective_states_override": effective_states_override,
        "effective_states": effective_states,
        "contagion_effects": contagion_effects,
        "active_contagion_sources": active_contagion_sources,
        "summary": {
            "ungrounded_count": len(ungrounded_cascade_set),
            "ungrounded_ids": sorted(ungrounded_cascade_set),
            "contagion_target_count": len(contagion_effects),
            "contagion_target_ids": sorted(contagion_effects.keys()),
            "active_contagion_sources": active_contagion_sources,
        },
        "receipt": receipt.to_dict(),
    }


def evaluate_omnipresent_sync(
    *,
    morphisms: Iterable[Morphism | dict[str, Any]],
    entities_by_id: dict[str, dict[str, Any]],
    states_by_entity: dict[str, Any] | list[dict[str, Any]],
    domains_by_id: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute synchronized targets and honest receipts for omnipresent_anchor morphisms."""
    norm_states = _normalize_states_map(states_by_entity)
    domains_map = dict(domains_by_id or {})

    anchors_out: list[dict[str, Any]] = []
    by_source: dict[str, list[dict[str, Any]]] = {}
    by_target: dict[str, list[dict[str, Any]]] = {}
    any_bounded = False
    all_assumptions: list[str] = []
    all_omissions: list[str] = []

    for raw_m in morphisms or []:
        m_dict = raw_m.to_dict() if isinstance(raw_m, Morphism) else dict(raw_m)
        kind = str(m_dict.get("kind") or "").strip().lower()
        payload = m_dict.get("payload") if isinstance(m_dict.get("payload"), dict) else {}
        propagation = str(payload.get("propagation") or "").strip().lower()
        sync_mode = str(payload.get("sync_mode") or "").strip().lower()
        is_sync_propagation = (
            propagation == "sync_on_change"
            or propagation.startswith("sync_on_")
            or sync_mode in ("omnipresent", "sync_on_change", "immediate")
        )

        if kind != "omnipresent_anchor" and not is_sync_propagation:
            continue

        mid = str(m_dict.get("morphism_id") or "")
        src_id = str(m_dict.get("source_id") or "")
        tgt_id = str(m_dict["target_id"]) if m_dict.get("target_id") is not None else None
        tgt_domain = str(m_dict["target_domain"]) if m_dict.get("target_domain") is not None else None
        fidelity = str(m_dict.get("fidelity") or "lossy").strip().lower()
        obs = m_dict.get("preservation_obligations") or []

        src_ent = entities_by_id.get(src_id)
        src_exists = isinstance(src_ent, dict) and src_ent.get("in_world_exists", True) is True
        src_states = dict(norm_states.get(src_id, {}))

        # Determine effective status of the omnipresent anchor
        if not src_exists:
            effective_status = "inactive"
        elif any(str(v).strip().lower() in INACTIVE_SOURCE_STATES for v in src_states.values()):
            effective_status = "deactivated"
        elif src_states:
            first_key = sorted(src_states.keys())[0]
            effective_status = src_states[first_key]
        else:
            effective_status = "active"

        synced: set[str] = set()
        assumptions: list[str] = []
        omissions: list[str] = []
        is_bounded = False

        if tgt_id is not None:
            synced.add(tgt_id)
            if tgt_id not in entities_by_id and tgt_id not in domains_map:
                is_bounded = True
                omissions.append(f"unmaterialized_target:{tgt_id}")
            # Include concrete entities belonging to target_id as domain/container
            for eid, ent in entities_by_id.items():
                if eid == src_id or not isinstance(ent, dict):
                    continue
                if str(ent.get("domain_id") or "") == tgt_id:
                    synced.add(eid)
            if tgt_id in domains_map and isinstance(domains_map[tgt_id], dict):
                for dm in domains_map[tgt_id].get("derived_members") or []:
                    synced.add(str(dm))

        if tgt_domain is not None:
            synced.add(tgt_domain)
            matched_domain_ent = False
            for eid, ent in entities_by_id.items():
                if eid == src_id or not isinstance(ent, dict):
                    continue
                if str(ent.get("domain_id") or "") == tgt_domain:
                    synced.add(eid)
                    matched_domain_ent = True
            if tgt_domain in domains_map and isinstance(domains_map[tgt_domain], dict):
                for dm in domains_map[tgt_domain].get("derived_members") or []:
                    synced.add(str(dm))
                    matched_domain_ent = True
            if not matched_domain_ent:
                is_bounded = True
                assumptions.append(f"symbolic_target_domain:{tgt_domain}")

        for extra_key in ("target_ids", "target_domains", "branches"):
            extra_vals = payload.get(extra_key)
            if isinstance(extra_vals, (list, tuple)):
                for item in extra_vals:
                    s_item = str(item)
                    if s_item and s_item != src_id:
                        synced.add(s_item)

        synced.discard(src_id)

        if not src_exists:
            is_bounded = True
            omissions.append(f"missing_or_nonexistent_source:{src_id}")
        if fidelity != "exact":
            is_bounded = True
            omissions.append(f"morphism_fidelity:{fidelity}")
        if payload.get("infinite_scope") is True:
            is_bounded = True
            assumptions.append(f"infinite_omnipresent_scope:{mid}")
        for ob in obs:
            ob_d = ob.to_dict() if hasattr(ob, "to_dict") else (dict(ob) if isinstance(ob, dict) else {})
            vmode = str(ob_d.get("verification_mode") or "").lower()
            if vmode in ("assumed_by_axiom", "sampled"):
                is_bounded = True
                assumptions.append(
                    f"obligation_{vmode}:{ob_d.get('structure_name', 'unnamed')}@{ob_d.get('scope', 'local')}"
                )

        if is_bounded:
            any_bounded = True
        for a in assumptions:
            if a not in all_assumptions:
                all_assumptions.append(a)
        for o in omissions:
            if o not in all_omissions:
                all_omissions.append(o)

        sorted_targets = sorted(synced)
        anchor_receipt = EvaluationReceipt(
            status="bounded" if is_bounded else "exact",
            assumptions=assumptions,
            lossy_omissions=omissions,
            details={
                "morphism_id": mid,
                "source_id": src_id,
                "synced_target_count": len(sorted_targets),
                "propagation": propagation or "omnipresent_anchor",
            },
        )
        anchor_entry = {
            "morphism_id": mid,
            "source_id": src_id,
            "source_exists": src_exists,
            "source_states": src_states,
            "propagation": propagation or "omnipresent_anchor",
            "target_id": tgt_id,
            "target_domain": tgt_domain,
            "synced_targets": sorted_targets,
            "synced_target_count": len(sorted_targets),
            "effective_status": effective_status,
            "receipt": anchor_receipt.to_dict(),
        }
        anchors_out.append(anchor_entry)
        by_source.setdefault(src_id, []).append(anchor_entry)

        for tid in sorted_targets:
            by_target.setdefault(tid, []).append(
                {
                    "morphism_id": mid,
                    "source_id": src_id,
                    "propagation": anchor_entry["propagation"],
                    "source_states": dict(src_states),
                    "effective_status": effective_status,
                    "receipt_status": anchor_receipt.status,
                }
            )

    overall_receipt = EvaluationReceipt(
        status="bounded" if any_bounded else "exact",
        assumptions=all_assumptions,
        lossy_omissions=all_omissions,
        details={
            "anchor_count": len(anchors_out),
            "synced_target_total": len(by_target),
        },
    )
    return {
        "anchors": anchors_out,
        "by_source": by_source,
        "by_target": by_target,
        "receipt": overall_receipt.to_dict(),
    }


_INFINITE_CARDINALITIES: frozenset[str] = frozenset(
    {"infinite", "countable_infinite", "uncountable", "transfinite", "coinductive", "unbounded"}
)
_COINDUCTIVE_COLLECTION_KINDS: frozenset[str] = frozenset(
    {"fractal_recursion", "coinductive_stream", "generative_fractal"}
)
_DEFAULT_SHARE_KEYS: tuple[str, ...] = (
    "measure",
    "share",
    "weight",
    "fraction",
    "proportion",
    "value",
)


def _extract_numeric_share(entry: Any, share_keys: tuple[str, ...]) -> tuple[bool, float | None]:
    """Extract a numeric share from an override dict or scalar. Returns (found, float_or_none)."""
    if isinstance(entry, bool) or entry is None:
        return False, None
    if isinstance(entry, (int, float)):
        val = float(entry)
        return True, val
    if isinstance(entry, dict):
        for key in share_keys:
            if key in entry and entry[key] is not None and not isinstance(entry[key], bool):
                try:
                    return True, float(entry[key])
                except (TypeError, ValueError):
                    return True, None
    return False, None


def evaluate_symbolic_collection_measure(
    collection: SymbolicCollection | dict[str, Any],
) -> dict[str, Any]:
    """Pure-stdlib measure verification for SymbolicCollection.measure_spec.

    Validates:
    (a) `strictly_positive_lower_bound`: any override/member share <= 0 (or below an
        explicit numeric lower bound) yields `counterexample`.
    (b) `total_measure` / `additive`: checks whether the sum of known shares exceeds
        `total_measure` (returning `counterexample` if exceeded). Infinite collections
        honestly return `coinductive_streaming` (for generative/fractal streams) or
        `bounded`; finite exact collections return `verified`.
    """
    if isinstance(collection, SymbolicCollection):
        col = collection.to_dict()
    elif isinstance(collection, dict):
        col = SymbolicCollection.from_dict(collection).to_dict()
    else:
        receipt = EvaluationReceipt(
            status="unsupported",
            witness=["collection must be SymbolicCollection or dict"],
        )
        return {"ok": False, "violations": [{"code": "INVALID_COLLECTION"}], "receipt": receipt.to_dict()}

    cid = str(col.get("collection_id") or "")
    kind = str(col.get("kind") or "flat_set").strip().lower()
    cardinality = str(col.get("cardinality") or "exact").strip().lower()
    count_hint = col.get("count_hint")
    measure_spec = col.get("measure_spec") if isinstance(col.get("measure_spec"), dict) else {}
    sparse_overrides = col.get("sparse_overrides") if isinstance(col.get("sparse_overrides"), dict) else {}
    member_template = col.get("member_template") if isinstance(col.get("member_template"), dict) else {}
    generator_spec = col.get("generator_spec") if isinstance(col.get("generator_spec"), dict) else {}
    materialized_ids = list(col.get("materialized_ids") or [])

    is_coinductive = kind in _COINDUCTIVE_COLLECTION_KINDS or bool(generator_spec) or cardinality == "coinductive"
    is_infinite = cardinality in _INFINITE_CARDINALITIES or is_coinductive or kind == "infinite_series"
    is_finite_exact = (not is_infinite) and cardinality in ("exact", "finite")

    raw_tol = measure_spec.get("tolerance", 1e-9)
    try:
        eps = max(0.0, float(raw_tol))
    except (TypeError, ValueError):
        eps = 1e-9

    custom_field = measure_spec.get("share_field")
    share_keys = (
        (str(custom_field), *_DEFAULT_SHARE_KEYS)
        if custom_field is not None and str(custom_field).strip()
        else _DEFAULT_SHARE_KEYS
    )

    known_shares: dict[str, float] = {}
    violations: list[dict[str, Any]] = []

    for path, ov in sorted(sparse_overrides.items()):
        found, val = _extract_numeric_share(ov, share_keys)
        if not found:
            continue
        if val is None or math.isnan(val) or math.isinf(val):
            violations.append(
                {
                    "code": "INVALID_SHARE_VALUE",
                    "path": str(path),
                    "value": ov,
                    "message": f"Non-finite or non-numeric share at '{path}'.",
                }
            )
            continue
        known_shares[str(path)] = val

    raw_spec_shares = measure_spec.get("shares")
    if isinstance(raw_spec_shares, dict):
        for sk, sv in sorted(raw_spec_shares.items()):
            sk_s = str(sk)
            if sk_s in known_shares:
                continue
            found, val = _extract_numeric_share(sv, share_keys)
            if not found:
                continue
            if val is None or math.isnan(val) or math.isinf(val):
                violations.append(
                    {
                        "code": "INVALID_SHARE_VALUE",
                        "path": sk_s,
                        "value": sv,
                        "message": f"Non-finite or non-numeric share at '{sk_s}'.",
                    }
                )
                continue
            known_shares[sk_s] = val

    # Optional template default share for un-overridden finite members
    tpl_found, tpl_val = _extract_numeric_share(member_template, share_keys)
    default_share: float | None = (
        tpl_val if (tpl_found and tpl_val is not None and not math.isnan(tpl_val) and not math.isinf(tpl_val)) else None
    )
    unoverridden_count = 0
    implicit_sum = 0.0
    if not is_infinite and default_share is not None:
        if count_hint is not None and int(count_hint) >= len(known_shares):
            expected_count = int(count_hint)
        elif materialized_ids:
            expected_count = max(len(set(materialized_ids)), len(known_shares))
        else:
            expected_count = len(known_shares)
        unoverridden_count = max(0, expected_count - len(known_shares))
        implicit_sum = unoverridden_count * default_share

    # (a) strictly_positive_lower_bound check
    raw_pos = measure_spec.get("strictly_positive_lower_bound")
    check_positive = False
    numeric_lb: float | None = None
    if raw_pos is True:
        check_positive = True
    elif isinstance(raw_pos, (int, float)) and not isinstance(raw_pos, bool):
        check_positive = True
        numeric_lb = float(raw_pos)

    if check_positive:
        for path, val in sorted(known_shares.items()):
            if val <= 0.0 or (numeric_lb is not None and val < numeric_lb - eps):
                violations.append(
                    {
                        "code": "NON_POSITIVE_MEASURE_SHARE",
                        "path": path,
                        "share": val,
                        "lower_bound": numeric_lb if numeric_lb is not None else 0.0,
                        "message": (
                            f"Share at '{path}' ({val}) violates strictly_positive_lower_bound "
                            f"({numeric_lb if numeric_lb is not None else '> 0'})."
                        ),
                    }
                )
        if default_share is not None and (unoverridden_count > 0 or is_infinite):
            if default_share <= 0.0 or (numeric_lb is not None and default_share < numeric_lb - eps):
                violations.append(
                    {
                        "code": "NON_POSITIVE_TEMPLATE_SHARE",
                        "path": "member_template",
                        "share": default_share,
                        "lower_bound": numeric_lb if numeric_lb is not None else 0.0,
                        "message": f"Template share ({default_share}) violates strictly_positive_lower_bound.",
                    }
                )

    # (b) total_measure / additive bound check
    raw_total = measure_spec.get("total_measure")
    total_measure: float | None = None
    if raw_total is not None and not isinstance(raw_total, bool):
        try:
            tm_f = float(raw_total)
            if not math.isnan(tm_f) and not math.isinf(tm_f):
                total_measure = tm_f
        except (TypeError, ValueError):
            total_measure = None

    additive = bool(measure_spec.get("additive", total_measure is not None))
    require_exact_sum = bool(measure_spec.get("require_exact_sum", False))
    known_sum = sum(known_shares.values())
    effective_sum = known_sum + implicit_sum

    if total_measure is not None:
        if total_measure < 0.0:
            violations.append(
                {
                    "code": "NEGATIVE_TOTAL_MEASURE",
                    "total_measure": total_measure,
                    "message": f"total_measure ({total_measure}) cannot be negative.",
                }
            )
        elif additive:
            if effective_sum > total_measure + eps:
                violations.append(
                    {
                        "code": "TOTAL_MEASURE_EXCEEDED",
                        "known_measure_sum": round(known_sum, 12),
                        "effective_measure_sum": round(effective_sum, 12),
                        "total_measure": total_measure,
                        "excess": round(effective_sum - total_measure, 12),
                        "message": (
                            f"Additive measure sum ({effective_sum:.6g}) exceeds "
                            f"total_measure ({total_measure:.6g})."
                        ),
                    }
                )
            elif require_exact_sum and is_finite_exact and abs(effective_sum - total_measure) > eps:
                violations.append(
                    {
                        "code": "TOTAL_MEASURE_EXACT_MISMATCH",
                        "effective_measure_sum": round(effective_sum, 12),
                        "total_measure": total_measure,
                        "message": (
                            f"Finite exact collection measure sum ({effective_sum:.6g}) != "
                            f"required total_measure ({total_measure:.6g})."
                        ),
                    }
                )

    assumptions: list[str] = []
    omissions: list[str] = []
    if violations:
        status = "counterexample"
    elif is_infinite:
        if is_coinductive:
            status = "coinductive_streaming"
            assumptions.append(f"coinductive_infinite_measure_stream:{cid}")
        else:
            status = "bounded"
            assumptions.append(f"bounded_infinite_measure_check:{cid}")
        omissions.append("unmaterialized_infinite_tail_not_exhaustively_summed")
    elif not is_finite_exact:
        status = "bounded"
        assumptions.append(f"non_exact_cardinality:{cardinality}")
    else:
        status = "verified"

    receipt = EvaluationReceipt(
        status=status,
        assumptions=assumptions,
        lossy_omissions=omissions,
        witness=list(violations),
        details={
            "collection_id": cid,
            "kind": kind,
            "cardinality": cardinality,
            "is_infinite": is_infinite,
            "known_share_count": len(known_shares),
            "known_measure_sum": round(known_sum, 12),
            "effective_measure_sum": round(effective_sum, 12),
            "total_measure": total_measure,
            "additive": additive,
            "violation_count": len(violations),
        },
    )
    return {
        "collection_id": cid,
        "kind": kind,
        "cardinality": cardinality,
        "is_infinite": is_infinite,
        "ok": len(violations) == 0,
        "known_share_count": len(known_shares),
        "known_shares": dict(known_shares),
        "known_measure_sum": round(known_sum, 12),
        "effective_measure_sum": round(effective_sum, 12),
        "total_measure": total_measure,
        "remaining_measure": (
            round(total_measure - effective_sum, 12) if total_measure is not None else None
        ),
        "additive": additive,
        "strictly_positive_lower_bound": raw_pos,
        "violations": violations,
        "receipt": receipt.to_dict(),
    }


_INFINITE_OR_UNKNOWN_SCOPES: frozenset[str] = frozenset(
    {
        "infinite",
        "unbounded",
        "unknown",
        "transfinite",
        "all_realities",
        "all_branches",
        "all_worlds",
        "all_domains",
        "global_infinite",
        "symbolic",
        "unmaterialized",
        "*",
    }
)


def _resolve_grounding_revision_ancestors(
    revision_id: str | None,
    revisions: Iterable[dict[str, Any]] | None,
    *,
    branch_id: str | None = None,
) -> set[str]:
    """Resolve revision ancestor chain along parent_revision_id (cycle-safe)."""
    if revision_id is None:
        return set()
    target = str(revision_id)
    ancestors: set[str] = {target, "rev_0"}
    all_parents: dict[str, str] = {}
    branch_parents: dict[str, str] = {}
    for raw_r in revisions or []:
        if not isinstance(raw_r, dict):
            continue
        rid = raw_r.get("revision_id")
        parent = raw_r.get("parent_revision_id")
        if not rid or parent is None or not str(parent):
            continue
        rid_s, parent_s = str(rid), str(parent)
        all_parents[rid_s] = parent_s
        rb = raw_r.get("branch_id")
        if branch_id is None or rb is None or str(rb) in (branch_id, "*"):
            branch_parents[rid_s] = parent_s

    cur = target
    visited: set[str] = {cur}
    while True:
        nxt = branch_parents.get(cur) or all_parents.get(cur)
        if not nxt:
            break
        ancestors.add(nxt)
        if nxt in visited:
            break
        visited.add(nxt)
        cur = nxt
    return ancestors


def _matches_snapshot_slice(
    rec: dict[str, Any],
    *,
    branch_id: str | None = None,
    revision_id: str | None = None,
    allowed_revisions: set[str] | None = None,
    t: float | None = None,
) -> bool:
    """Check whether a snapshot record is active at (branch_id, revision_id, t)."""
    if branch_id is not None:
        rb = rec.get("branch_id")
        if rb is not None and str(rb) not in (branch_id, "*"):
            return False
    if revision_id is not None:
        rr = rec.get("revision_id")
        if rr is not None:
            valid = allowed_revisions if allowed_revisions is not None else {str(revision_id), "rev_0"}
            if str(rr) not in valid:
                return False
    if t is not None:
        tf = float(t)
        vf = rec.get("valid_from")
        vt = rec.get("valid_to")
        if vf is not None and tf < float(vf):
            return False
        if vt is not None and tf > float(vt):
            return False
    return True


def _is_infinite_or_unknown_scope(scope: str, ob_dict: dict[str, Any], payload: dict[str, Any]) -> bool:
    """Return True when an obligation scope is infinite, unbounded, symbolic, or unknown."""
    scope_l = str(scope or "").strip().lower()
    if not scope_l or scope_l in _INFINITE_OR_UNKNOWN_SCOPES:
        return True
    if any(tok in scope_l for tok in ("infinite", "unbounded", "unknown", "transfinite", "all_")):
        return True
    if ob_dict.get("infinite_scope") is True or payload.get("infinite_scope") is True:
        return True
    return False


def _extract_preserved_property_keys(
    ob_dict: dict[str, Any],
    payload: dict[str, Any],
    structure_name: str,
) -> tuple[list[str], list[str], list[str]]:
    """Extract (state_keys, attr_keys, generic_keys) from an obligation or morphism payload."""
    state_keys: list[str] = []
    attr_keys: list[str] = []
    generic_keys: list[str] = []

    raw_pp = ob_dict.get("preserved_properties")
    if raw_pp is None and isinstance(payload, dict):
        raw_pp = payload.get("preserved_properties")
        if raw_pp is None and isinstance(payload.get("obligations"), dict):
            ob_meta = payload["obligations"].get(structure_name)
            if isinstance(ob_meta, dict):
                raw_pp = ob_meta.get("preserved_properties")

    if isinstance(raw_pp, dict):
        for k in raw_pp.get("state_keys") or []:
            ks = str(k).strip()
            if ks and ks not in state_keys:
                state_keys.append(ks)
        for k in raw_pp.get("attr_keys") or []:
            ks = str(k).strip()
            if ks and ks not in attr_keys:
                attr_keys.append(ks)
        for k in raw_pp.get("keys") or []:
            ks = str(k).strip()
            if ks and ks not in generic_keys:
                generic_keys.append(ks)
    elif isinstance(raw_pp, (list, tuple, set)):
        for k in raw_pp:
            ks = str(k).strip()
            if ks and ks not in generic_keys:
                generic_keys.append(ks)

    for k in ob_dict.get("state_keys") or []:
        ks = str(k).strip()
        if ks and ks not in state_keys:
            state_keys.append(ks)
    for k in ob_dict.get("attr_keys") or []:
        ks = str(k).strip()
        if ks and ks not in attr_keys:
            attr_keys.append(ks)

    return state_keys, attr_keys, generic_keys


def _lookup_entity_attr(ent: dict[str, Any], key: str) -> tuple[bool, Any]:
    """Look up an attribute in entity['attrs'] with top-level fallback."""
    attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
    if key in attrs:
        return True, attrs[key]
    if key in ent:
        return True, ent[key]
    return False, None


def evaluate_preservation_obligations(
    snapshot: dict[str, Any],
    *,
    branch_id: str | None = "main",
    revision_id: str | None = None,
    t: float | None = None,
) -> dict[str, Any]:
    """Runtime Layer 0 validator for `Morphism.preservation_obligations`.

    Honest receipt rules:
      - If an obligation declares `verification_mode == 'assumed_by_axiom'` or involves
        an infinite/unknown/unmaterialized scope, returns `assumed_by_axiom` (never
        impersonating `verified`).
      - If an obligation declares `preserved_properties` (`state_keys`, `attr_keys`, or
        property key list) and source/target values contradict or are missing in the
        snapshot slice, records structured violations and returns `counterexample`.
      - If all obligations are satisfied on concrete finite targets, returns `verified`.
    """
    snap = snapshot if isinstance(snapshot, dict) else {}
    revisions = [r for r in (snap.get("revisions") or []) if isinstance(r, dict)]
    allowed_revisions = _resolve_grounding_revision_ancestors(
        revision_id,
        revisions,
        branch_id=branch_id,
    )

    def _matches(rec: dict[str, Any]) -> bool:
        return _matches_snapshot_slice(
            rec,
            branch_id=branch_id,
            revision_id=revision_id,
            allowed_revisions=allowed_revisions,
            t=t,
        )

    # Index entities active in this slice
    entities_by_id: dict[str, dict[str, Any]] = {}
    raw_entities = snap.get("entities") or []
    if isinstance(raw_entities, dict):
        for eid_k, ent in raw_entities.items():
            if isinstance(ent, dict) and _matches(ent):
                eid = str(ent.get("entity_id") or eid_k)
                if eid:
                    entities_by_id[eid] = ent
    else:
        for ent in raw_entities:
            if isinstance(ent, dict) and _matches(ent):
                eid = str(ent.get("entity_id") or ent.get("handle_id") or ent.get("id") or "")
                if eid:
                    entities_by_id[eid] = ent

    # Normalize states active in this slice
    raw_states = snap.get("states") or []
    if isinstance(raw_states, list):
        filtered_states = [s for s in raw_states if isinstance(s, dict) and _matches(s)]
        states_map = _normalize_states_map(filtered_states)
    else:
        states_map = _normalize_states_map(raw_states)

    raw_morphisms = snap.get("morphisms") or []
    obligation_results: list[dict[str, Any]] = []
    all_violations: list[dict[str, Any]] = []
    ob_receipts: list[EvaluationReceipt] = []
    checked_morphisms = 0

    for raw_m in raw_morphisms:
        if isinstance(raw_m, Morphism):
            m_dict = raw_m.to_dict()
        elif isinstance(raw_m, dict):
            m_dict = dict(raw_m)
        else:
            continue

        if not _matches(m_dict):
            continue

        obs = m_dict.get("preservation_obligations") or []
        if not obs:
            continue

        checked_morphisms += 1
        mid = str(m_dict.get("morphism_id") or "")
        src_id = str(m_dict.get("source_id") or "")
        tgt_id = str(m_dict["target_id"]) if m_dict.get("target_id") is not None else None
        tgt_domain = str(m_dict["target_domain"]) if m_dict.get("target_domain") is not None else None
        payload = m_dict.get("payload") if isinstance(m_dict.get("payload"), dict) else {}

        src_ent = entities_by_id.get(src_id)
        src_states = states_map.get(src_id, {})

        # Resolve concrete target entity IDs
        target_ids: list[str] = []
        if tgt_id is not None:
            target_ids.append(tgt_id)
        if tgt_domain is not None:
            for eid, ent in sorted(entities_by_id.items()):
                if eid != src_id and str(ent.get("domain_id") or "") == tgt_domain:
                    if eid not in target_ids:
                        target_ids.append(eid)

        for raw_ob in obs:
            if hasattr(raw_ob, "to_dict"):
                ob_dict = raw_ob.to_dict()
            elif isinstance(raw_ob, dict):
                ob_dict = dict(raw_ob)
            else:
                continue

            structure_name = str(ob_dict.get("structure_name") or "unnamed")
            scope = str(ob_dict.get("scope") or "local")
            vmode = str(ob_dict.get("verification_mode") or "checked").strip().lower()
            state_keys, attr_keys, generic_keys = _extract_preserved_property_keys(
                ob_dict, payload, structure_name
            )
            has_declared_props = bool(state_keys or attr_keys or generic_keys)

            ob_violations: list[dict[str, Any]] = []
            ob_assumptions: list[str] = []
            ob_omissions: list[str] = []

            # Explicit assumed_by_axiom mode never pretends to be verified
            if vmode == "assumed_by_axiom":
                ob_assumptions.append(
                    f"obligation_assumed_by_axiom:{mid}:{structure_name}@{scope}"
                )
                ob_receipt = EvaluationReceipt(
                    status="assumed_by_axiom",
                    assumptions=ob_assumptions,
                    details={
                        "morphism_id": mid,
                        "structure_name": structure_name,
                        "scope": scope,
                        "verification_mode": vmode,
                    },
                )
                ob_receipts.append(ob_receipt)
                obligation_results.append(
                    {
                        "morphism_id": mid,
                        "source_id": src_id,
                        "target_id": tgt_id,
                        "target_domain": tgt_domain,
                        "structure_name": structure_name,
                        "scope": scope,
                        "verification_mode": vmode,
                        "status": ob_receipt.status,
                        "violations": [],
                        "receipt": ob_receipt.to_dict(),
                    }
                )
                continue

            scope_infinite_or_unknown = _is_infinite_or_unknown_scope(scope, ob_dict, payload)
            if not target_ids:
                scope_infinite_or_unknown = True
                ob_assumptions.append(f"unmaterialized_or_unknown_targets:{mid}:{structure_name}")
            if _entity_is_symbolic_or_infinite(src_ent):
                scope_infinite_or_unknown = True
                ob_assumptions.append(f"symbolic_or_infinite_source:{src_id}")

            # Validate declared preserved_properties against concrete entities
            if has_declared_props:
                if src_ent is None:
                    ob_violations.append(
                        {
                            "code": "PRESERVATION_SOURCE_MISSING",
                            "morphism_id": mid,
                            "structure_name": structure_name,
                            "source_id": src_id,
                            "message": (
                                f"Preservation obligation '{structure_name}' on morphism '{mid}' "
                                f"cannot verify properties: source entity '{src_id}' is missing."
                            ),
                        }
                    )
                else:
                    for resolved_tid in target_ids:
                        tgt_ent = entities_by_id.get(resolved_tid)
                        if tgt_ent is None:
                            ob_violations.append(
                                {
                                    "code": "PRESERVATION_TARGET_MISSING",
                                    "morphism_id": mid,
                                    "structure_name": structure_name,
                                    "source_id": src_id,
                                    "target_id": resolved_tid,
                                    "message": (
                                        f"Preservation obligation '{structure_name}' on morphism '{mid}' "
                                        f"cannot verify properties: target entity '{resolved_tid}' is missing."
                                    ),
                                }
                            )
                            continue
                        if _entity_is_symbolic_or_infinite(tgt_ent):
                            scope_infinite_or_unknown = True
                            ob_assumptions.append(f"symbolic_or_infinite_target:{resolved_tid}")

                        tgt_states = states_map.get(resolved_tid, {})

                        for sk in state_keys:
                            s_has = sk in src_states
                            t_has = sk in tgt_states
                            if not s_has or not t_has:
                                ob_violations.append(
                                    {
                                        "code": "PRESERVED_STATE_MISSING",
                                        "morphism_id": mid,
                                        "structure_name": structure_name,
                                        "source_id": src_id,
                                        "target_id": resolved_tid,
                                        "property_kind": "state",
                                        "property_key": sk,
                                        "source_value": src_states.get(sk),
                                        "target_value": tgt_states.get(sk),
                                        "message": (
                                            f"Preserved state '{sk}' missing across '{src_id}' -> '{resolved_tid}' "
                                            f"(morphism '{mid}', obligation '{structure_name}')."
                                        ),
                                    }
                                )
                            elif src_states[sk] != tgt_states[sk]:
                                ob_violations.append(
                                    {
                                        "code": "PRESERVED_STATE_MISMATCH",
                                        "morphism_id": mid,
                                        "structure_name": structure_name,
                                        "source_id": src_id,
                                        "target_id": resolved_tid,
                                        "property_kind": "state",
                                        "property_key": sk,
                                        "source_value": src_states[sk],
                                        "target_value": tgt_states[sk],
                                        "message": (
                                            f"Preserved state '{sk}' mismatch: source '{src_id}'={src_states[sk]!r} "
                                            f"!= target '{resolved_tid}'={tgt_states[sk]!r} "
                                            f"(morphism '{mid}', obligation '{structure_name}')."
                                        ),
                                    }
                                )

                        for ak in attr_keys:
                            s_has, s_val = _lookup_entity_attr(src_ent, ak)
                            t_has, t_val = _lookup_entity_attr(tgt_ent, ak)
                            if not s_has or not t_has:
                                ob_violations.append(
                                    {
                                        "code": "PRESERVED_ATTR_MISSING",
                                        "morphism_id": mid,
                                        "structure_name": structure_name,
                                        "source_id": src_id,
                                        "target_id": resolved_tid,
                                        "property_kind": "attr",
                                        "property_key": ak,
                                        "source_value": s_val if s_has else None,
                                        "target_value": t_val if t_has else None,
                                        "message": (
                                            f"Preserved attribute '{ak}' missing across '{src_id}' -> '{resolved_tid}' "
                                            f"(morphism '{mid}', obligation '{structure_name}')."
                                        ),
                                    }
                                )
                            elif s_val != t_val:
                                ob_violations.append(
                                    {
                                        "code": "PRESERVED_ATTR_MISMATCH",
                                        "morphism_id": mid,
                                        "structure_name": structure_name,
                                        "source_id": src_id,
                                        "target_id": resolved_tid,
                                        "property_kind": "attr",
                                        "property_key": ak,
                                        "source_value": s_val,
                                        "target_value": t_val,
                                        "message": (
                                            f"Preserved attribute '{ak}' mismatch: source '{src_id}'={s_val!r} "
                                            f"!= target '{resolved_tid}'={t_val!r} "
                                            f"(morphism '{mid}', obligation '{structure_name}')."
                                        ),
                                    }
                                )

                        for gk in generic_keys:
                            in_states = (gk in src_states) or (gk in tgt_states)
                            if in_states:
                                s_has = gk in src_states
                                t_has = gk in tgt_states
                                s_val = src_states.get(gk)
                                t_val = tgt_states.get(gk)
                                prop_kind = "state"
                            else:
                                s_has, s_val = _lookup_entity_attr(src_ent, gk)
                                t_has, t_val = _lookup_entity_attr(tgt_ent, gk)
                                prop_kind = "attr"

                            if not s_has or not t_has:
                                ob_violations.append(
                                    {
                                        "code": "PRESERVED_PROPERTY_MISSING",
                                        "morphism_id": mid,
                                        "structure_name": structure_name,
                                        "source_id": src_id,
                                        "target_id": resolved_tid,
                                        "property_kind": prop_kind,
                                        "property_key": gk,
                                        "source_value": s_val if s_has else None,
                                        "target_value": t_val if t_has else None,
                                        "message": (
                                            f"Preserved property '{gk}' missing across '{src_id}' -> '{resolved_tid}' "
                                            f"(morphism '{mid}', obligation '{structure_name}')."
                                        ),
                                    }
                                )
                            elif s_val != t_val:
                                ob_violations.append(
                                    {
                                        "code": "PRESERVED_PROPERTY_MISMATCH",
                                        "morphism_id": mid,
                                        "structure_name": structure_name,
                                        "source_id": src_id,
                                        "target_id": resolved_tid,
                                        "property_kind": prop_kind,
                                        "property_key": gk,
                                        "source_value": s_val,
                                        "target_value": t_val,
                                        "message": (
                                            f"Preserved property '{gk}' mismatch: source '{src_id}'={s_val!r} "
                                            f"!= target '{resolved_tid}'={t_val!r} "
                                            f"(morphism '{mid}', obligation '{structure_name}')."
                                        ),
                                    }
                                )

            if ob_violations:
                ob_status = "counterexample"
                all_violations.extend(ob_violations)
            elif scope_infinite_or_unknown:
                ob_status = "assumed_by_axiom"
                ob_assumptions.append(f"infinite_or_unknown_scope:{mid}:{structure_name}@{scope}")
                ob_omissions.append(f"unexhausted_scope:{scope}")
            elif vmode == "checked" and not has_declared_props:
                ob_status = "assumed_by_axiom"
                ob_assumptions.append(f"no_preserved_properties_declared:{mid}:{structure_name}")
                ob_omissions.append(f"unchecked_obligation_without_properties:{mid}:{structure_name}")
            elif vmode == "sampled":
                ob_status = "bounded"
                ob_assumptions.append(f"sampled_verification:{mid}:{structure_name}@{scope}")
            else:
                ob_status = "verified"

            ob_receipt = EvaluationReceipt(
                status=ob_status,
                assumptions=ob_assumptions,
                lossy_omissions=ob_omissions,
                witness=list(ob_violations),
                details={
                    "morphism_id": mid,
                    "structure_name": structure_name,
                    "scope": scope,
                    "verification_mode": vmode,
                    "checked_targets": list(target_ids),
                    "violation_count": len(ob_violations),
                },
            )
            ob_receipts.append(ob_receipt)
            obligation_results.append(
                {
                    "morphism_id": mid,
                    "source_id": src_id,
                    "target_id": tgt_id,
                    "target_domain": tgt_domain,
                    "structure_name": structure_name,
                    "scope": scope,
                    "verification_mode": vmode,
                    "status": ob_receipt.status,
                    "violations": ob_violations,
                    "receipt": ob_receipt.to_dict(),
                }
            )

    overall_receipt = (
        EvaluationReceipt.merge_all(ob_receipts)
        if ob_receipts
        else EvaluationReceipt(status="verified")
    )
    overall_receipt.details.update(
        {
            "branch_id": branch_id,
            "revision_id": revision_id,
            "t": t,
            "morphism_count": checked_morphisms,
            "obligation_count": len(obligation_results),
            "violation_count": len(all_violations),
        }
    )

    return {
        "branch_id": branch_id,
        "revision_id": revision_id,
        "t": t,
        "ok": len(all_violations) == 0,
        "morphism_count": checked_morphisms,
        "obligation_count": len(obligation_results),
        "obligations": obligation_results,
        "violations": all_violations,
        "receipt": overall_receipt.to_dict(),
    }
