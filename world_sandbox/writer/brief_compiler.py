"""Anti-spoiler Writing Brief compiler with HippoPPR, Codex Progressions, and Slot-5 adapters.

Zone A writer module (zero external LLM API dependencies, zero hardcoded IP/genre terms):
- Gracefully resolves `t=None` (max timeline time or chapter world_time or 0.0) and
  `revision_id=None` (latest branch revision or "rev_0") without ever crashing.
- Runs lightweight Personalized PageRank (`hippo_ppr`) over the entity/event/claim graph
  seeded by `observer_id` and `focus_entity_ids` to prioritize contextually relevant facts.
- Enforces strict anti-spoiler boundaries: temporal filtering, `received_at` latency
  filtering (`concealed_or_delayed_count`), `RedactionMask` stripping/masking for
  non-exempt observers, `ResidualScar` ghost-memory injection strictly for scarred
  observers, `EpistemicStance` (including `suspend`), uncollapsed `potential`/`superposed`
  warnings, `paraconsistent_both` preservation reminders, and `apophatic_only` guards.
- Builds dynamic Codex Progressions up to `t` and aggregates Slot-5 `BriefAdapterPort`
  outputs into a structured result dict + clean human-readable `prompt_text` + graded
  `EvaluationReceipt`.
"""

from __future__ import annotations

import copy
from typing import Any

from world_sandbox.kernel.epistemics import IndexedClaim, RedactionMask
from world_sandbox.kernel.grounding import (
    evaluate_derived_domains,
    evaluate_grounding_and_contagion,
)
from world_sandbox.kernel.laws import evaluate_law_cascade
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.temporal import is_active_at

_UNCOLLAPSED_MODALITIES = frozenset({"potential", "superposed"})
_BRAIDED_MERGE_POLICIES = frozenset({"paraconsistent_union", "braided_layers"})
_RESOLVED_OBLIGATION_STATUSES = frozenset(
    {
        "resolved",
        "fulfilled",
        "closed",
        "completed",
        "paid_off",
        "satisfied",
        "cancelled",
        "canceled",
        "voided",
    }
)


def _resolve_branch_chain(
    snapshot: dict[str, Any],
    branch_id: str,
) -> tuple[dict[str, int], dict[str, float | None]]:
    by_id = {
        str(b.get("branch_id", "main")): b
        for b in (snapshot.get("branches") or [])
        if isinstance(b, dict)
    }
    distances: dict[str, int] = {}
    cutoffs: dict[str, float | None] = {}
    cur: str | None = branch_id
    dist = 0
    cutoff: float | None = None
    while cur is not None and cur not in distances:
        distances[cur] = dist
        cutoffs[cur] = cutoff
        rec = by_id.get(cur)
        if rec is None:
            if cur != "main" and "main" not in distances:
                distances["main"] = dist + 1
                cutoffs["main"] = cutoff
            break
        ft = rec.get("fork_at_time")
        if ft is not None:
            ft_f = float(ft)
            cutoff = ft_f if cutoff is None else min(cutoff, ft_f)
        parent = rec.get("parent_branch_id")
        cur = str(parent) if parent is not None else None
        dist += 1
    return distances, cutoffs


def _resolve_revision(
    snapshot: dict[str, Any],
    branch_id: str,
    revision_id: str | None,
) -> tuple[str, dict[str, int]]:
    raw_revs = [r for r in (snapshot.get("revisions") or []) if isinstance(r, dict)]
    rev_by_id: dict[str, dict[str, Any]] = {}
    ordered: list[dict[str, Any]] = []
    for r in raw_revs:
        rid = str(r.get("revision_id") or "rev_0")
        if rid not in rev_by_id:
            ordered.append(r)
        rev_by_id[rid] = r

    if revision_id is not None and str(revision_id).strip():
        effective = str(revision_id).strip()
    else:
        branch_revs = [r for r in ordered if str(r.get("branch_id", "main")) == branch_id]
        pool = branch_revs if branch_revs else ordered
        effective = str(pool[-1].get("revision_id") or "rev_0") if pool else "rev_0"

    chain_desc: list[str] = []
    seen: set[str] = set()
    cur: str | None = effective
    while cur is not None and cur not in seen:
        seen.add(cur)
        chain_desc.append(cur)
        rec = rev_by_id.get(cur)
        parent = rec.get("parent_revision_id") if rec else None
        cur = str(parent) if parent is not None else None
    if "rev_0" not in seen:
        chain_desc.append("rev_0")
    chain_asc = list(reversed(chain_desc))
    rev_rank = {rid: idx for idx, rid in enumerate(chain_asc)}
    return effective, rev_rank


def _resolve_default_time(
    snapshot: dict[str, Any],
    *,
    branch_id: str,
    chapter_id: str | None = None,
) -> float:
    if chapter_id:
        for ch in snapshot.get("chapters") or []:
            if isinstance(ch, dict) and str(ch.get("chapter_id") or "") == chapter_id:
                if ch.get("world_time") is not None:
                    return float(ch["world_time"])
        for order in snapshot.get("order_structures") or []:
            if not isinstance(order, dict):
                continue
            for item in order.get("items") or []:
                if isinstance(item, dict) and str(item.get("chapter_id") or "") == chapter_id:
                    if item.get("world_time") is not None:
                        return float(item["world_time"])

    times: list[float] = []

    def _add(val: Any) -> None:
        if val is not None:
            try:
                times.append(float(val))
            except (TypeError, ValueError):
                pass

    for key, fields in (
        ("spatial_anchors", ("valid_from", "valid_to")),
        ("states", ("valid_from", "valid_to")),
        ("edges", ("valid_from", "valid_to")),
        ("hyperedges", ("valid_from", "valid_to")),
        ("events", ("occurred_at", "occurred_end")),
        ("claims", ("occurred_at", "valid_from", "valid_to")),
        ("proper_time_steps", ("world_time",)),
        ("revisions", ("at_time",)),
        ("branches", ("fork_at_time", "merge_at_time")),
        ("entities", ("valid_from", "valid_to")),
        ("obligations", ("valid_from", "valid_to", "introduced_at", "created_at", "resolved_at")),
    ):
        for rec in snapshot.get(key) or []:
            if not isinstance(rec, dict):
                continue
            if key not in ("branches", "revisions"):
                rb = str(rec.get("branch_id", "main"))
                if rb != branch_id and rb != "main":
                    continue
            for f in fields:
                _add(rec.get(f))
    return max(times) if times else 0.0


def _record_in_scope(
    rec: dict[str, Any],
    *,
    branch_distances: dict[str, int],
    fork_cutoffs: dict[str, float | None],
    rev_rank: dict[str, int],
    t: float | None,
    inclusive_end: bool = False,
) -> tuple[bool, int, int]:
    b = str(rec.get("branch_id", "main"))
    if b not in branch_distances:
        return False, 999, -1
    b_dist = branch_distances[b]

    r = str(rec.get("revision_id", "rev_0"))
    if r not in rev_rank:
        return False, b_dist, -1
    r_rank = rev_rank[r]

    vf = rec.get("valid_from")
    vt = rec.get("valid_to")
    vf_f = float(vf) if vf is not None else None
    vt_f = float(vt) if vt is not None else None

    if b_dist > 0:
        cutoff = fork_cutoffs.get(b)
        if cutoff is not None and vf_f is not None and vf_f > cutoff:
            return False, b_dist, r_rank

    if t is not None and not is_active_at(vf_f, vt_f, t, inclusive_end=inclusive_end):
        return False, b_dist, r_rank

    return True, b_dist, r_rank


def hippo_ppr(
    snapshot: dict[str, Any],
    seed_ids: list[str] | set[str],
    *,
    damping: float = 0.85,
    iterations: int = 25,
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
    exclude_ids: set[str] | None = None,
    graph_index: Any = None,
) -> dict[str, float]:
    """Lightweight Personalized PageRank over the entity/event/claim association graph.

    Prioritizes contextually connected entities around the POV observer and focus set
    without requiring any external graph ML or LLM dependencies.
    """
    excluded = set(exclude_ids or ())
    adj: dict[str, dict[str, float]] = {}

    def _add_link(u: str, v: str, weight: float = 1.0) -> None:
        if not u or not v or u == v or u in excluded or v in excluded:
            return
        adj.setdefault(u, {})
        adj.setdefault(v, {})
        adj[u][v] = adj[u].get(v, 0.0) + weight
        adj[v][u] = adj[v].get(u, 0.0) + weight

    for ent in snapshot.get("entities") or []:
        if isinstance(ent, dict):
            eid = str(ent.get("entity_id") or "")
            if eid and eid not in excluded:
                adj.setdefault(eid, {})

    for anc in snapshot.get("spatial_anchors") or []:
        if not isinstance(anc, dict):
            continue
        if t is not None and not is_active_at(
            anc.get("valid_from"), anc.get("valid_to"), t, inclusive_end=True
        ):
            continue
        eid = str(anc.get("entity_id") or "")
        cid = anc.get("container_id")
        if eid and cid:
            _add_link(eid, str(cid), 1.4)

    for edge in snapshot.get("edges") or []:
        if not isinstance(edge, dict):
            continue
        if t is not None and not is_active_at(
            edge.get("valid_from"), edge.get("valid_to"), t, inclusive_end=True
        ):
            continue
        _add_link(str(edge.get("source_id") or ""), str(edge.get("target_id") or ""), 1.2)

    for ev in snapshot.get("events") or []:
        if not isinstance(ev, dict):
            continue
        if t is not None and ev.get("occurred_at") is not None and float(ev["occurred_at"]) > t:
            continue
        ev_node = f"event:{ev.get('event_id', '')}"
        scope = ev.get("scope_entity_id")
        if scope:
            _add_link(ev_node, str(scope), 1.0)
        parts = [str(p) for p in (ev.get("participant_ids") or []) if p]
        for p in parts:
            _add_link(ev_node, p, 1.0)
        for i in range(len(parts)):
            for j in range(i + 1, len(parts)):
                _add_link(parts[i], parts[j], 0.8)

    for cl in snapshot.get("claims") or []:
        if not isinstance(cl, dict):
            continue
        if t is not None and cl.get("occurred_at") is not None and float(cl["occurred_at"]) > t:
            continue
        subj = str(cl.get("subject_id") or "")
        src = str(cl.get("source_id") or "")
        if subj and src:
            _add_link(subj, src, 0.9)

    for lin in snapshot.get("lineages") or []:
        if not isinstance(lin, dict):
            continue
        for s in lin.get("source_ids") or []:
            for d in lin.get("target_ids") or []:
                _add_link(str(s), str(d), 1.3)

    for morph in snapshot.get("morphisms") or []:
        if isinstance(morph, dict) and morph.get("source_id") and morph.get("target_id"):
            _add_link(str(morph["source_id"]), str(morph["target_id"]), 1.1)

    for he in snapshot.get("hyperedges") or []:
        if not isinstance(he, dict):
            continue
        if t is not None and not is_active_at(
            he.get("valid_from"), he.get("valid_to"), t, inclusive_end=True
        ):
            continue
        raw_roles = he.get("role_bindings") or {}
        if not isinstance(raw_roles, dict):
            continue
        he_members: list[str] = []
        for raw_ms in raw_roles.values():
            if isinstance(raw_ms, (list, tuple, set)):
                he_members.extend(str(m) for m in raw_ms if m is not None and str(m))
            elif raw_ms is not None and str(raw_ms):
                he_members.append(str(raw_ms))
        uniq_members = sorted(set(he_members))
        for i in range(len(uniq_members)):
            for j in range(i + 1, len(uniq_members)):
                _add_link(uniq_members[i], uniq_members[j], 0.9)

    if graph_index is not None and hasattr(graph_index, "to_summary_dict"):
        try:
            for e in getattr(graph_index, "_edges", []):
                if isinstance(e, dict):
                    _add_link(str(e.get("source_id") or ""), str(e.get("target_id") or ""), 1.0)
        except Exception:
            pass

    nodes = sorted(adj.keys())
    if not nodes:
        return {}

    valid_seeds = [str(s) for s in seed_ids if str(s) in adj and str(s) not in excluded]
    if not valid_seeds:
        valid_seeds = list(nodes)

    teleport: dict[str, float] = {n: 0.0 for n in nodes}
    seed_weight = 1.0 / float(len(valid_seeds))
    for s in valid_seeds:
        teleport[s] += seed_weight

    rank = dict(teleport)
    alpha = max(0.05, min(0.99, float(damping)))

    for _ in range(max(1, int(iterations))):
        nxt = {n: (1.0 - alpha) * teleport[n] for n in nodes}
        dangling_mass = 0.0
        for u in nodes:
            nbrs = adj[u]
            total_w = sum(nbrs.values())
            if total_w <= 0.0:
                dangling_mass += rank[u]
                continue
            share = alpha * rank[u] / total_w
            for v, w in nbrs.items():
                nxt[v] += share * w
        if dangling_mass > 0.0:
            for s in valid_seeds:
                nxt[s] += alpha * dangling_mass * teleport[s]
        rank = nxt

    # Filter back to actual entity IDs (strip synthetic event:* nodes) and sort descending
    entity_scores = {
        nid: round(score, 6)
        for nid, score in rank.items()
        if not nid.startswith("event:")
    }
    return dict(sorted(entity_scores.items(), key=lambda kv: (-kv[1], kv[0])))


def _invoke_brief_adapter(
    adapter_entry: Any,
    snapshot: dict[str, Any],
    *,
    observer_id: str,
    t: float,
    branch_id: str,
    revision_id: str,
    focus_entity_ids: list[str],
) -> dict[str, Any] | None:
    plugin_id: str | None = None
    adapter = adapter_entry
    if isinstance(adapter_entry, dict) and "adapter" in adapter_entry:
        plugin_id = str(adapter_entry.get("plugin_id") or "")
        adapter = adapter_entry["adapter"]

    kwargs = {
        "observer_id": observer_id,
        "t": t,
        "branch_id": branch_id,
        "revision_id": revision_id,
        "focus_entity_ids": list(focus_entity_ids),
    }
    res: Any = None
    if hasattr(adapter, "summarize_for_brief") and callable(adapter.summarize_for_brief):
        res = adapter.summarize_for_brief(snapshot, **kwargs)
    elif callable(adapter):
        res = adapter(snapshot, **kwargs)
    elif isinstance(adapter, dict):
        res = copy.deepcopy(adapter)
    else:
        return None

    if isinstance(res, str):
        return {"plugin_id": plugin_id or "plugin", "summary": res, "notes": [], "constraints": []}
    if isinstance(res, dict):
        out = copy.deepcopy(res)
        if plugin_id and not out.get("plugin_id"):
            out["plugin_id"] = plugin_id
        out.setdefault("plugin_id", str(getattr(adapter, "adapter_id", "plugin")))
        out.setdefault("summary", "")
        out.setdefault("notes", [])
        out.setdefault("constraints", [])
        return out
    return None


def compile_writing_brief(
    snapshot: dict[str, Any],
    *,
    observer_id: str = "omniscient",
    t: float | None = None,
    branch_id: str = "main",
    revision_id: str | None = None,
    focus_entity_ids: list[str] | None = None,
    chapter_id: str | None = None,
    brief_adapters: list[Any] | None = None,
    graph_index: Any = None,
    plugin_loader: Any = None,
    target_container_id: str | None = None,
    vector_hits: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Compile a POV-safe, anti-spoiler writing brief with Codex Progressions & receipt."""
    sandbox_id = str(snapshot.get("sandbox_id") or "")
    eff_observer = str(observer_id or "omniscient")
    eff_branch = str(branch_id or "main")
    eff_revision, rev_rank = _resolve_revision(snapshot, eff_branch, revision_id)
    eff_t = (
        float(t)
        if t is not None
        else _resolve_default_time(snapshot, branch_id=eff_branch, chapter_id=chapter_id)
    )
    branch_distances, fork_cutoffs = _resolve_branch_chain(snapshot, eff_branch)

    receipt = EvaluationReceipt(
        status="verified",
        details={
            "observer_id": eff_observer,
            "t": eff_t,
            "branch_id": eff_branch,
            "revision_id": eff_revision,
        },
    )

    # Surface any unmounted/absent plugins in the receipt honestly
    for plug in snapshot.get("plugins") or []:
        if isinstance(plug, dict) and plug.get("status") == "plugin_absent_opaque":
            pid = str(plug.get("plugin_id") or "")
            if pid:
                receipt.add_absent_plugin(pid)

    def _plane_visible_to_observer(rec: dict[str, Any]) -> bool:
        """Isolate non-objective plane records (e.g. hallucination/dream) to their owning observer."""
        if eff_observer == "omniscient":
            return True
        plane = str(rec.get("plane_id") or "objective")
        if plane == "objective":
            return True
        owner = rec.get("observer_id") or rec.get("owner_observer_id")
        if owner is not None and str(owner) == eff_observer:
            return True
        vis_list = rec.get("visible_to_observers")
        if isinstance(vis_list, (list, tuple, set)) and eff_observer in {str(x) for x in vis_list}:
            return True
        if owner is None and rec.get("source_id") is not None and str(rec.get("source_id")) == eff_observer:
            return True
        return False

    # 1. Resolve active entities at (eff_t, eff_branch, eff_revision)
    chosen_entities: dict[str, tuple[tuple[int, int, float, int], dict[str, Any]]] = {}
    concealed_or_delayed_count = 0
    for idx, ent in enumerate(snapshot.get("entities") or []):
        if not isinstance(ent, dict):
            continue
        eid = str(ent.get("entity_id") or "")
        if not eid:
            continue
        vf = ent.get("valid_from")
        if vf is not None and float(vf) > eff_t and eff_observer != "omniscient":
            concealed_or_delayed_count += 1
            continue
        vis, b_dist, r_rank = _record_in_scope(
            ent,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eff_t,
            inclusive_end=True,
        )
        if not vis:
            continue
        if not _plane_visible_to_observer(ent):
            concealed_or_delayed_count += 1
            continue
        vf_key = float(vf) if vf is not None else float("-inf")
        score = (-b_dist, r_rank, vf_key, idx)
        if eid not in chosen_entities or score > chosen_entities[eid][0]:
            chosen_entities[eid] = (score, ent)

    entities_by_id: dict[str, dict[str, Any]] = {
        eid: pair[1] for eid, pair in chosen_entities.items()
    }

    obs_ent = entities_by_id.get(eff_observer)
    obs_class = (
        "omniscient"
        if eff_observer == "omniscient"
        else (
            str(obs_ent.get("observer_class") or obs_ent.get("entity_type"))
            if obs_ent is not None
            else None
        )
    )

    # 2. Evaluate active RedactionMasks for eff_observer
    active_redaction_masks: list[RedactionMask] = []
    redacted_target_ids: set[str] = set()
    redaction_mode_by_target: dict[str, str] = {}
    audit_redaction_notes: list[str] = []

    for raw_m in snapshot.get("redactions") or []:
        if not isinstance(raw_m, dict):
            continue
        vis, _, _ = _record_in_scope(
            raw_m,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eff_t,
            inclusive_end=True,
        )
        if not vis:
            continue
        mask = RedactionMask.from_dict(raw_m)
        if mask.applies_to(eff_observer, obs_class):
            active_redaction_masks.append(mask)
            for tid in mask.target_ids:
                redacted_target_ids.add(tid)
                redaction_mode_by_target[tid] = mask.mode
            receipt.elevate_status("approximate")
            receipt.add_omission(f"redaction_mask:{mask.mask_id}:{mask.mode}")
        elif eff_observer == "omniscient":
            audit_redaction_notes.append(
                f"[Author Audit] RedactionMask '{mask.mask_id}' ({mask.mode}) conceals "
                f"{', '.join(mask.target_ids)} from non-exempt observers."
            )

    # 3. Resolve chapter bindings if chapter_id supplied
    chapter_record: dict[str, Any] | None = None
    if chapter_id:
        for ch in snapshot.get("chapters") or []:
            if isinstance(ch, dict) and str(ch.get("chapter_id") or "") == chapter_id:
                chapter_record = ch
                break

    # 4. Seed & run HippoPPR (excluding redacted targets for non-exempt observers!)
    seeds: list[str] = []
    if eff_observer != "omniscient" and eff_observer not in redacted_target_ids:
        seeds.append(eff_observer)
    for fid in focus_entity_ids or []:
        if str(fid) not in redacted_target_ids:
            seeds.append(str(fid))
    if target_container_id and str(target_container_id) not in redacted_target_ids:
        seeds.append(str(target_container_id))
    if chapter_record:
        for ceid in chapter_record.get("entity_ids") or []:
            if str(ceid) not in redacted_target_ids:
                seeds.append(str(ceid))
    if not seeds:
        for eid, ent in entities_by_id.items():
            if eid in redacted_target_ids:
                continue
            if str(ent.get("focus_tier") or "") in ("protagonist", "major"):
                seeds.append(eid)

    ppr_scores = hippo_ppr(
        snapshot,
        seeds,
        t=eff_t,
        branch_id=eff_branch,
        revision_id=eff_revision,
        exclude_ids=redacted_target_ids,
        graph_index=graph_index,
    )

    # Determine focused entities ordered by explicit focus + PPR relevance
    ordered_visible_ids = [
        eid for eid in ppr_scores.keys() if eid in entities_by_id and eid not in redacted_target_ids
    ]
    for eid in sorted(entities_by_id.keys()):
        if eid not in redacted_target_ids and eid not in ordered_visible_ids:
            ordered_visible_ids.append(eid)

    focus_list: list[str] = []
    for fid in (focus_entity_ids or []):
        fs = str(fid)
        if fs in entities_by_id and fs not in redacted_target_ids and fs not in focus_list:
            focus_list.append(fs)
    if eff_observer in entities_by_id and eff_observer not in redacted_target_ids and eff_observer not in focus_list:
        focus_list.insert(0, eff_observer)
    for eid in ordered_visible_ids:
        if len(focus_list) >= 12:
            break
        if eid not in focus_list:
            focus_list.append(eid)

    # 5. Collect active anchors and states up to eff_t for Codex Progressions & current facts
    anchors_history: dict[str, list[dict[str, Any]]] = {}
    current_anchor: dict[str, dict[str, Any]] = {}
    for anc in snapshot.get("spatial_anchors") or []:
        if not isinstance(anc, dict):
            continue
        eid = str(anc.get("entity_id") or "")
        if not eid or eid in redacted_target_ids:
            continue
        vis_past, b_dist, r_rank = _record_in_scope(
            anc,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=None,
        )
        if not vis_past:
            continue
        vf = anc.get("valid_from")
        if vf is not None and float(vf) > eff_t:
            if eff_observer != "omniscient":
                concealed_or_delayed_count += 1
            continue
        anchors_history.setdefault(eid, []).append(anc)
        if is_active_at(
            float(vf) if vf is not None else None,
            float(anc["valid_to"]) if anc.get("valid_to") is not None else None,
            eff_t,
            inclusive_end=True,
        ):
            prev = current_anchor.get(eid)
            cur_vf = float(vf) if vf is not None else float("-inf")
            prev_vf = (
                float(prev["valid_from"])
                if prev is not None and prev.get("valid_from") is not None
                else float("-inf")
            )
            if prev is None or cur_vf >= prev_vf:
                current_anchor[eid] = anc

    states_history: dict[str, list[dict[str, Any]]] = {}
    current_states: dict[str, dict[str, dict[str, Any]]] = {}
    uncollapsed_modalities: list[dict[str, Any]] = []
    paraconsistent_facts: list[dict[str, Any]] = []

    for st in snapshot.get("states") or []:
        if not isinstance(st, dict):
            continue
        eid = str(st.get("entity_id") or "")
        mid = str(st.get("machine_id") or "")
        if not eid or not mid or eid in redacted_target_ids:
            continue
        vis_past, _, _ = _record_in_scope(
            st,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=None,
        )
        if not vis_past:
            continue
        vf = st.get("valid_from")
        if vf is not None and float(vf) > eff_t:
            if eff_observer != "omniscient":
                concealed_or_delayed_count += 1
            continue
        states_history.setdefault(eid, []).append(st)
        if is_active_at(
            float(vf) if vf is not None else None,
            float(st["valid_to"]) if st.get("valid_to") is not None else None,
            eff_t,
            inclusive_end=True,
        ):
            by_m = current_states.setdefault(eid, {})
            prev = by_m.get(mid)
            cur_vf = float(vf) if vf is not None else float("-inf")
            prev_vf = (
                float(prev["valid_from"])
                if prev is not None and prev.get("valid_from") is not None
                else float("-inf")
            )
            if prev is None or cur_vf >= prev_vf:
                by_m[mid] = st
            mod = str(st.get("modality") or "actual")
            if mod in _UNCOLLAPSED_MODALITIES:
                uncollapsed_modalities.append(
                    {
                        "kind": "state",
                        "entity_id": eid,
                        "machine_id": mid,
                        "value": st.get("value"),
                        "modality": mod,
                    }
                )
            elif mod == "paraconsistent_both":
                paraconsistent_facts.append(
                    {
                        "kind": "state",
                        "entity_id": eid,
                        "machine_id": mid,
                        "value": st.get("value"),
                        "modality": mod,
                    }
                )

    # 6. Claims: strictly enforce valid window, received_at latency, and redaction mask
    known_facts: list[dict[str, Any]] = []
    delayed_claim_count = 0
    redacted_claim_count = 0

    for raw_c in snapshot.get("claims") or []:
        if not isinstance(raw_c, dict):
            continue
        vis, _, _ = _record_in_scope(
            raw_c,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eff_t,
            inclusive_end=True,
        )
        if not vis:
            # Future claim check
            vf = raw_c.get("valid_from")
            if vf is not None and float(vf) > eff_t and eff_observer != "omniscient":
                concealed_or_delayed_count += 1
            continue
        if not _plane_visible_to_observer(raw_c):
            concealed_or_delayed_count += 1
            continue
        claim = IndexedClaim.from_dict(raw_c)
        if claim.occurred_at is not None and float(claim.occurred_at) > eff_t and eff_observer != "omniscient":
            delayed_claim_count += 1
            concealed_or_delayed_count += 1
            continue
        if claim.subject_id in redacted_target_ids or claim.source_id in redacted_target_ids:
            redacted_claim_count += 1
            concealed_or_delayed_count += 1
            continue
        if not claim.is_received_by(eff_observer, eff_t):
            delayed_claim_count += 1
            concealed_or_delayed_count += 1
            continue

        subj_name = str((entities_by_id.get(claim.subject_id) or {}).get("name") or claim.subject_id)
        fact_entry = {
            "claim_id": claim.claim_id,
            "subject_id": claim.subject_id,
            "subject_name": subj_name,
            "predicate": claim.predicate,
            "value": claim.value,
            "truth_value": claim.truth_value,
            "modality": claim.modality,
            "claim_kind": claim.claim_kind,
            "source_id": claim.source_id,
            "reliability": claim.reliability,
            "summary": (
                f"{subj_name}.{claim.predicate} = {claim.value!r} "
                f"[{claim.truth_value}, {claim.modality}, via {claim.source_id}]"
            ),
        }
        known_facts.append(fact_entry)

        if claim.modality in _UNCOLLAPSED_MODALITIES:
            uncollapsed_modalities.append(
                {
                    "kind": "claim",
                    "claim_id": claim.claim_id,
                    "entity_id": claim.subject_id,
                    "predicate": claim.predicate,
                    "value": claim.value,
                    "modality": claim.modality,
                }
            )
        elif claim.modality == "paraconsistent_both":
            paraconsistent_facts.append(
                {
                    "kind": "claim",
                    "claim_id": claim.claim_id,
                    "entity_id": claim.subject_id,
                    "predicate": claim.predicate,
                    "value": claim.value,
                    "modality": claim.modality,
                }
            )

    if delayed_claim_count:
        receipt.add_omission(f"delayed_claims_concealed:{delayed_claim_count}")
        receipt.details["delayed_claim_count"] = delayed_claim_count
    if redacted_claim_count:
        receipt.add_omission(f"redacted_claims_concealed:{redacted_claim_count}")

    # Sort known_facts by subject PPR relevance
    known_facts.sort(
        key=lambda f: (-ppr_scores.get(str(f["subject_id"]), 0.0), str(f["claim_id"]))
    )

    # 7. Active TemporalEvents up to eff_t (excluding redacted targets)
    recent_events: list[dict[str, Any]] = []
    for ev in snapshot.get("events") or []:
        if not isinstance(ev, dict):
            continue
        vis, _, _ = _record_in_scope(
            ev,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=None,
        )
        if not vis:
            continue
        if not _plane_visible_to_observer(ev):
            concealed_or_delayed_count += 1
            continue
        oa = ev.get("occurred_at")
        if oa is not None and float(oa) > eff_t:
            if eff_observer != "omniscient":
                concealed_or_delayed_count += 1
            continue
        scope_e = str(ev.get("scope_entity_id") or "")
        parts = [str(p) for p in (ev.get("participant_ids") or [])]
        if scope_e in redacted_target_ids or any(p in redacted_target_ids for p in parts):
            concealed_or_delayed_count += 1
            continue
        recent_events.append(
            {
                "event_id": str(ev.get("event_id") or ""),
                "label": str(ev.get("label") or ev.get("event_id") or ""),
                "description": str(ev.get("description") or ""),
                "occurred_at": float(oa) if oa is not None else None,
                "modality": str(ev.get("modality") or "actual"),
                "participant_ids": parts,
            }
        )
    recent_events.sort(
        key=lambda e: (
            e["occurred_at"] if e["occurred_at"] is not None else float("-inf"),
            e["event_id"],
        )
    )

    # 8. EpistemicStances (explicitly surfacing `suspend`)
    epistemic_stances: list[dict[str, Any]] = []
    suspended_stances: list[dict[str, Any]] = []
    for raw_s in snapshot.get("stances") or []:
        if not isinstance(raw_s, dict):
            continue
        vis, _, _ = _record_in_scope(
            raw_s,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eff_t,
            inclusive_end=True,
        )
        if not vis:
            continue
        at_t = raw_s.get("at_time")
        if at_t is not None and float(at_t) > eff_t and eff_observer != "omniscient":
            continue
        s_obs = str(raw_s.get("observer_id") or "")
        s_tgt = str(raw_s.get("target_id") or "")
        if eff_observer != "omniscient" and s_obs != eff_observer:
            continue
        if s_tgt in redacted_target_ids:
            continue
        entry = {
            "stance_id": str(raw_s.get("stance_id") or ""),
            "observer_id": s_obs,
            "target_id": s_tgt,
            "stance": str(raw_s.get("stance") or "believes"),
            "summary": str(raw_s.get("summary") or ""),
        }
        epistemic_stances.append(entry)
        if entry["stance"].lower() == "suspend":
            suspended_stances.append(entry)

    # 9. ResidualScars — inject ONLY for the scarred observer (or omniscient audit)
    residual_scars: list[dict[str, Any]] = []
    for raw_sc in snapshot.get("scars") or []:
        if not isinstance(raw_sc, dict):
            continue
        if str(raw_sc.get("branch_id", "main")) not in branch_distances:
            continue
        if not is_active_at(raw_sc.get("valid_from"), raw_sc.get("valid_to"), eff_t, inclusive_end=True):
            continue
        sc_obs = str(raw_sc.get("observer_id") or "")
        if eff_observer != "omniscient" and sc_obs != eff_observer:
            continue
        sc_targets = [str(x) for x in (raw_sc.get("target_ids") or [])]
        if eff_observer != "omniscient" and any(tid in redacted_target_ids for tid in sc_targets):
            sc_targets = ["[REDACTED]" if tid in redacted_target_ids else tid for tid in sc_targets]
        residual_scars.append(
            {
                "scar_id": str(raw_sc.get("scar_id") or ""),
                "observer_id": sc_obs,
                "from_revision_id": str(raw_sc.get("from_revision_id") or "rev_0"),
                "to_revision_id": raw_sc.get("to_revision_id"),
                "target_ids": sc_targets,
                "decay_mode": str(raw_sc.get("decay_mode") or "gradual"),
                "summary": str(raw_sc.get("summary") or "Retained cross-revision memory trace"),
            }
        )

    # 10. Apophatic-only visible handles
    apophatic_handles: list[dict[str, Any]] = []
    for eid in ordered_visible_ids:
        ent = entities_by_id[eid]
        if str(ent.get("predication_policy") or "normal") == "apophatic_only":
            apophatic_handles.append(
                {
                    "entity_id": eid,
                    "name": str(ent.get("name") or eid),
                    "predication_policy": "apophatic_only",
                }
            )

    # 11. Braided / paraconsistent branch merges
    braided_merges: list[dict[str, Any]] = []
    for br in snapshot.get("branches") or []:
        if not isinstance(br, dict):
            continue
        pol = str(br.get("merge_policy") or "")
        if pol in _BRAIDED_MERGE_POLICIES:
            mt = br.get("merge_at_time")
            if mt is None or float(mt) <= eff_t:
                braided_merges.append(
                    {
                        "branch_id": str(br.get("branch_id") or ""),
                        "target_branch_id": str(br.get("merge_target_branch_id") or "main"),
                        "merge_policy": pol,
                    }
                )

    # 11b. Executable Layer 0 kernel solvers: Grounding/Contagion, Law Cascade, DerivedDomains
    # Respect strict anti-spoiler boundaries (filter redacted_target_ids for non-omniscient POVs).
    active_edges_brief: list[dict[str, Any]] = []
    for raw_ed in snapshot.get("edges") or []:
        if not isinstance(raw_ed, dict):
            continue
        vis, _, _ = _record_in_scope(
            raw_ed,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eff_t,
            inclusive_end=True,
        )
        if vis:
            active_edges_brief.append(raw_ed)

    caps_brief: dict[str, list[dict[str, Any]]] = {eid: [] for eid in entities_by_id}
    for raw_cap in snapshot.get("capabilities") or []:
        if not isinstance(raw_cap, dict):
            continue
        vis, _, _ = _record_in_scope(
            raw_cap,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eff_t,
            inclusive_end=True,
        )
        if vis and raw_cap.get("entity_id"):
            caps_brief.setdefault(str(raw_cap["entity_id"]), []).append(raw_cap)

    flat_states_brief: dict[str, dict[str, Any]] = {
        eid: {mid: rec.get("value") for mid, rec in m_map.items()}
        for eid, m_map in current_states.items()
    }
    relation_contracts_brief: dict[str, dict[str, Any]] = {}
    reg_rc_brief = (snapshot.get("registries") or {}).get("relation_contracts") or {}
    if isinstance(reg_rc_brief, dict):
        for k, v in reg_rc_brief.items():
            if isinstance(v, dict):
                relation_contracts_brief[str(k)] = v
    for rc in snapshot.get("relation_contracts") or []:
        if isinstance(rc, dict) and rc.get("contract_id"):
            relation_contracts_brief[str(rc["contract_id"])] = rc

    rule_profiles_brief = (snapshot.get("registries") or {}).get("rule_profiles") or {}
    base_regimes_brief: dict[str, dict[str, Any]] = {}
    for tr in snapshot.get("temporal_regimes") or []:
        if not isinstance(tr, dict) or not tr.get("domain_id"):
            continue
        vis, _, _ = _record_in_scope(
            tr,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eff_t,
            inclusive_end=True,
        )
        if vis:
            base_regimes_brief[str(tr["domain_id"])] = copy.deepcopy(tr)

    law_bindings_brief: list[dict[str, Any]] = []
    for lb in snapshot.get("law_bindings") or []:
        if not isinstance(lb, dict):
            continue
        vis, _, _ = _record_in_scope(
            lb,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eff_t,
            inclusive_end=True,
        )
        if vis:
            law_bindings_brief.append(lb)

    grounding_res = evaluate_grounding_and_contagion(
        entities_by_id=entities_by_id,
        states_by_entity=flat_states_brief,
        edges=active_edges_brief,
        relation_contracts=relation_contracts_brief,
        branches=snapshot.get("branches"),
    )
    eff_states_brief = copy.deepcopy(flat_states_brief)
    for dep_id, overrides in (grounding_res.get("effective_states_override") or {}).items():
        if isinstance(overrides, dict):
            eff_states_brief.setdefault(dep_id, {}).update(overrides)
            if dep_id in current_states and dep_id not in redacted_target_ids:
                for mk, mv in overrides.items():
                    cur_rec = copy.deepcopy(current_states[dep_id].get(mk) or {"machine_id": mk})
                    cur_rec["value"] = mv
                    current_states[dep_id][mk] = cur_rec

    law_cascade_res = evaluate_law_cascade(
        law_bindings=law_bindings_brief,
        rule_profiles=rule_profiles_brief,
        entities_by_id=entities_by_id,
        states_by_entity=eff_states_brief,
        caps_by_entity=caps_brief,
        grounding_result=grounding_res,
        base_temporal_regimes=base_regimes_brief,
    )

    containment_brief: dict[str, list[str]] = {}
    for eid_c, anc_c in current_anchor.items():
        cid_c = anc_c.get("container_id")
        if cid_c:
            containment_brief.setdefault(str(cid_c), []).append(eid_c)
    derived_eval_raw = evaluate_derived_domains(
        snapshot.get("derived_domains") or [],
        entities_by_id=entities_by_id,
        containment_map=containment_brief,
        edges=active_edges_brief,
    )

    # Anti-spoiler redaction filter on kernel outputs for non-omniscient POVs
    def _is_redacted_id(x: Any) -> bool:
        return eff_observer != "omniscient" and x is not None and str(x) in redacted_target_ids

    effective_temporal_regimes: dict[str, dict[str, Any]] = {
        did: copy.deepcopy(rspec)
        for did, rspec in (law_cascade_res.get("effective_temporal_regimes") or {}).items()
        if not _is_redacted_id(did)
    }
    law_cascade_effects: list[dict[str, Any]] = [
        copy.deepcopy(tr)
        for tr in (law_cascade_res.get("cascade_trace") or [])
        if (tr.get("status") == "active" or tr.get("grounding_status") == "ungrounded_cascade")
        and not _is_redacted_id(tr.get("source_handle_id"))
        and not _is_redacted_id(tr.get("scope_ref"))
    ]
    active_domain_effects: dict[str, dict[str, Any]] = {
        scope: copy.deepcopy(deff)
        for scope, deff in (law_cascade_res.get("active_domain_effects") or {}).items()
        if not _is_redacted_id(scope)
    }

    contagion_effects_brief: dict[str, list[dict[str, Any]]] = {}
    for tgt_id, eff_list in (grounding_res.get("contagion_effects") or {}).items():
        if _is_redacted_id(tgt_id):
            continue
        safe_items = [
            copy.deepcopy(item)
            for item in eff_list
            if not _is_redacted_id(item.get("source_id")) and not _is_redacted_id(item.get("via_id"))
        ]
        if safe_items:
            contagion_effects_brief[tgt_id] = safe_items

    grounding_cascades_brief: list[dict[str, Any]] = []
    for dep_id, gstat in sorted((grounding_res.get("grounding_status") or {}).items()):
        if gstat != "ungrounded_cascade" or _is_redacted_id(dep_id):
            continue
        safe_broken = [
            copy.deepcopy(b)
            for b in (grounding_res.get("broken_dependencies") or {}).get(dep_id, [])
            if not _is_redacted_id(b.get("source_id"))
        ]
        grounding_cascades_brief.append(
            {
                "entity_id": dep_id,
                "name": str((entities_by_id.get(dep_id) or {}).get("name") or dep_id),
                "grounding_status": gstat,
                "broken_dependencies": safe_broken,
                "effective_states_override": copy.deepcopy(
                    (grounding_res.get("effective_states_override") or {}).get(dep_id, {})
                ),
            }
        )

    derived_domains_filtered: dict[str, dict[str, Any]] = {}
    for dd_id, dd_info in (derived_eval_raw.get("domains") or {}).items():
        if _is_redacted_id(dd_id):
            continue
        info_copy = copy.deepcopy(dd_info)
        if eff_observer != "omniscient":
            info_copy["derived_members"] = [
                m for m in info_copy.get("derived_members") or [] if not _is_redacted_id(m)
            ]
            info_copy["excluded_members"] = [
                m for m in info_copy.get("excluded_members") or [] if not _is_redacted_id(m)
            ]
            info_copy["member_count"] = len(info_copy["derived_members"])
        derived_domains_filtered[dd_id] = info_copy

    derived_memberships_filtered: dict[str, list[dict[str, str]]] = {
        eid_m: copy.deepcopy(mlist)
        for eid_m, mlist in (derived_eval_raw.get("entity_memberships") or {}).items()
        if not _is_redacted_id(eid_m)
    }
    derived_domain_evaluations_brief: dict[str, Any] = {
        "domains": derived_domains_filtered,
        "entity_memberships": derived_memberships_filtered,
        "missing_refs_total": [
            r for r in (derived_eval_raw.get("missing_refs_total") or []) if not _is_redacted_id(r)
        ],
        "receipt": copy.deepcopy(derived_eval_raw.get("receipt") or {}),
    }

    # 11c. Active Hyperedges involving present/focus entities (time-window + RedactionMask safe)
    relevant_hyperedge_entities: set[str] = set(focus_list)
    if target_container_id and str(target_container_id) not in redacted_target_ids:
        tc_id = str(target_container_id)
        relevant_hyperedge_entities.add(tc_id)
        for eid_a, anc_a in current_anchor.items():
            if str(anc_a.get("container_id") or "") == tc_id and eid_a not in redacted_target_ids:
                relevant_hyperedge_entities.add(eid_a)

    active_hyperedges: list[dict[str, Any]] = []
    for raw_he in snapshot.get("hyperedges") or []:
        if not isinstance(raw_he, dict):
            continue
        vis, _, _ = _record_in_scope(
            raw_he,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eff_t,
            inclusive_end=True,
        )
        if not vis:
            vf = raw_he.get("valid_from")
            if vf is not None and float(vf) > eff_t and eff_observer != "omniscient":
                concealed_or_delayed_count += 1
            continue
        hid = str(raw_he.get("hyperedge_id") or "")
        if not hid:
            continue
        raw_roles = raw_he.get("role_bindings") or {}
        role_bindings: dict[str, list[str]] = {}
        all_members: list[str] = []
        if isinstance(raw_roles, dict):
            for role_name, raw_ms in raw_roles.items():
                rname = str(role_name)
                if isinstance(raw_ms, (list, tuple, set)):
                    ms = [str(m) for m in raw_ms if m is not None and str(m)]
                elif raw_ms is not None and str(raw_ms):
                    ms = [str(raw_ms)]
                else:
                    ms = []
                role_bindings[rname] = ms
                all_members.extend(ms)
        if hid in redacted_target_ids or any(m in redacted_target_ids for m in all_members):
            concealed_or_delayed_count += 1
            continue
        if relevant_hyperedge_entities and not any(m in relevant_hyperedge_entities for m in all_members):
            continue
        contract_id = str(raw_he.get("contract_id") or "hyperrelation")
        role_parts = [
            f"{r}=[{', '.join(str((entities_by_id.get(m) or {}).get('name') or m) for m in ms)}]"
            for r, ms in sorted(role_bindings.items())
            if ms
        ]
        active_hyperedges.append(
            {
                "hyperedge_id": hid,
                "contract_id": contract_id,
                "projection": str(raw_he.get("projection") or "relation"),
                "role_bindings": role_bindings,
                "participant_ids": sorted(set(all_members)),
                "metadata": copy.deepcopy(dict(raw_he.get("metadata") or {})),
                "summary": f"{hid} [{contract_id}]: {'; '.join(role_parts)}" if role_parts else f"{hid} [{contract_id}]",
            }
        )
    active_hyperedges.sort(
        key=lambda h: (
            -max((ppr_scores.get(m, 0.0) for m in h["participant_ids"]), default=0.0),
            h["hyperedge_id"],
        )
    )

    # 11d. Narrative Obligations (foreshadowing / promises / payoffs)
    # Compatible with snapshot["obligations"] as well as events/claims/entities marked with
    # kind=="obligation", attrs.obligation_status, or metadata.obligation.
    obligations_by_id: dict[str, dict[str, Any]] = {}

    def _to_float_or_none(val: Any) -> float | None:
        if val is None:
            return None
        try:
            return float(val)
        except (TypeError, ValueError):
            return None

    def _collect_related_ids(*sources: Any) -> list[str]:
        out: list[str] = []
        for src in sources:
            if isinstance(src, (list, tuple, set)):
                for item in src:
                    if item is not None and str(item).strip():
                        s = str(item).strip()
                        if s not in out:
                            out.append(s)
            elif src is not None and str(src).strip():
                s = str(src).strip()
                if s not in out:
                    out.append(s)
        return out

    def _register_obligation(
        *,
        ob_id: str,
        title: str,
        summary: str,
        raw_status: Any,
        source_kind: str,
        related_ids: list[str],
        introduced_at: float | None,
        due_at: float | None,
        resolved_at: float | None,
    ) -> None:
        nonlocal concealed_or_delayed_count
        if eff_observer != "omniscient":
            if ob_id in redacted_target_ids or any(rid in redacted_target_ids for rid in related_ids):
                concealed_or_delayed_count += 1
                return

        status_str = str(raw_status or "open").strip().lower()
        is_resolved = status_str in _RESOLVED_OBLIGATION_STATUSES
        eff_resolved_at = resolved_at
        if resolved_at is not None:
            if resolved_at <= eff_t:
                is_resolved = True
                if status_str not in _RESOLVED_OBLIGATION_STATUSES:
                    status_str = "resolved"
            else:
                # Future resolution must not leak at eff_t
                is_resolved = False
                eff_resolved_at = None
                if status_str in _RESOLVED_OBLIGATION_STATUSES:
                    status_str = "open"

        entry = {
            "obligation_id": ob_id,
            "title": title or ob_id,
            "summary": summary or title or ob_id,
            "status": status_str if is_resolved else (status_str or "open"),
            "is_resolved": is_resolved,
            "source_kind": source_kind,
            "entity_ids": related_ids,
            "introduced_at": introduced_at,
            "due_at": due_at,
            "resolved_at": eff_resolved_at if is_resolved else None,
        }
        prev = obligations_by_id.get(ob_id)
        if prev is None or (entry["is_resolved"] and not prev["is_resolved"]):
            obligations_by_id[ob_id] = entry

    # Source A: snapshot["obligations"]
    for idx_ob, raw_ob in enumerate(snapshot.get("obligations") or []):
        if not isinstance(raw_ob, dict):
            continue
        vis, _, _ = _record_in_scope(
            raw_ob,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=None,
        )
        if not vis:
            continue
        intro_t = _to_float_or_none(
            raw_ob.get("introduced_at", raw_ob.get("created_at", raw_ob.get("valid_from")))
        )
        if intro_t is not None and intro_t > eff_t:
            if eff_observer != "omniscient":
                concealed_or_delayed_count += 1
            continue
        vt_ob = _to_float_or_none(raw_ob.get("valid_to"))
        if vt_ob is not None and vt_ob < eff_t:
            continue
        ob_id = str(raw_ob.get("obligation_id") or raw_ob.get("id") or f"obligation:{idx_ob}")
        ob_meta = raw_ob.get("metadata") if isinstance(raw_ob.get("metadata"), dict) else {}
        ob_title = str(raw_ob.get("title") or raw_ob.get("label") or ob_id)
        ob_summary = str(raw_ob.get("summary") or raw_ob.get("description") or ob_title)
        ob_status = raw_ob.get("status", raw_ob.get("obligation_status", ob_meta.get("obligation_status")))
        ob_due = _to_float_or_none(raw_ob.get("due_at", raw_ob.get("deadline", raw_ob.get("payoff_by"))))
        ob_res = _to_float_or_none(raw_ob.get("resolved_at", raw_ob.get("fulfilled_at")))
        rel_ids = _collect_related_ids(
            raw_ob.get("entity_ids"),
            raw_ob.get("target_ids"),
            raw_ob.get("participant_ids"),
            raw_ob.get("entity_id"),
            raw_ob.get("subject_id"),
            raw_ob.get("source_id"),
            raw_ob.get("owner_id"),
        )
        _register_obligation(
            ob_id=ob_id,
            title=ob_title,
            summary=ob_summary,
            raw_status=ob_status,
            source_kind="obligation",
            related_ids=rel_ids,
            introduced_at=intro_t,
            due_at=ob_due,
            resolved_at=ob_res,
        )

    # Source B: events marked as obligations
    for idx_ev, ev in enumerate(snapshot.get("events") or []):
        if not isinstance(ev, dict):
            continue
        vis, _, _ = _record_in_scope(
            ev,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=None,
        )
        if not vis:
            continue
        oa = _to_float_or_none(ev.get("occurred_at"))
        if oa is not None and oa > eff_t:
            continue
        ev_meta = ev.get("metadata") if isinstance(ev.get("metadata"), dict) else {}
        ob_cfg = ev_meta.get("obligation")
        is_ob_ev = (
            str(ev.get("kind") or "").strip().lower() == "obligation"
            or str(ev_meta.get("kind") or "").strip().lower() == "obligation"
            or bool(ob_cfg)
            or ev_meta.get("obligation_status") is not None
            or ev.get("obligation_status") is not None
        )
        if not is_ob_ev:
            continue
        ob_dict = ob_cfg if isinstance(ob_cfg, dict) else {}
        ob_id = str(
            ob_dict.get("obligation_id")
            or ev_meta.get("obligation_id")
            or ev.get("event_id")
            or f"event_ob:{idx_ev}"
        )
        ob_title = str(ob_dict.get("title") or ev.get("label") or ob_id)
        ob_summary = str(ob_dict.get("summary") or ev.get("description") or ob_title)
        ob_status = (
            ob_dict.get("status")
            or ev_meta.get("obligation_status")
            or ev.get("obligation_status")
            or "open"
        )
        ob_due = _to_float_or_none(
            ob_dict.get("due_at", ev_meta.get("due_at", ev.get("due_at")))
        )
        ob_res = _to_float_or_none(
            ob_dict.get("resolved_at", ev_meta.get("resolved_at", ev.get("resolved_at")))
        )
        rel_ids = _collect_related_ids(
            ob_dict.get("entity_ids"),
            ob_dict.get("target_ids"),
            ev.get("scope_entity_id"),
            ev.get("participant_ids"),
        )
        _register_obligation(
            ob_id=ob_id,
            title=ob_title,
            summary=ob_summary,
            raw_status=ob_status,
            source_kind="event",
            related_ids=rel_ids,
            introduced_at=oa,
            due_at=ob_due,
            resolved_at=ob_res,
        )

    # Source C: claims marked as obligations (respecting received_at latency)
    for idx_cl, raw_c in enumerate(snapshot.get("claims") or []):
        if not isinstance(raw_c, dict):
            continue
        vis, _, _ = _record_in_scope(
            raw_c,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=eff_t,
            inclusive_end=True,
        )
        if not vis:
            continue
        cl_obj = IndexedClaim.from_dict(raw_c)
        if cl_obj.occurred_at is not None and float(cl_obj.occurred_at) > eff_t and eff_observer != "omniscient":
            continue
        if not cl_obj.is_received_by(eff_observer, eff_t):
            continue
        cl_meta = cl_obj.metadata if isinstance(cl_obj.metadata, dict) else {}
        ob_cfg = cl_meta.get("obligation")
        is_ob_cl = (
            str(raw_c.get("kind") or "").strip().lower() == "obligation"
            or str(cl_obj.claim_kind or "").strip().lower() == "obligation"
            or str(cl_meta.get("kind") or "").strip().lower() == "obligation"
            or bool(ob_cfg)
            or cl_meta.get("obligation_status") is not None
            or raw_c.get("obligation_status") is not None
        )
        if not is_ob_cl:
            continue
        ob_dict = ob_cfg if isinstance(ob_cfg, dict) else {}
        ob_id = str(
            ob_dict.get("obligation_id")
            or cl_meta.get("obligation_id")
            or cl_obj.claim_id
            or f"claim_ob:{idx_cl}"
        )
        subj_name = str((entities_by_id.get(cl_obj.subject_id) or {}).get("name") or cl_obj.subject_id)
        ob_title = str(ob_dict.get("title") or f"{subj_name}.{cl_obj.predicate}")
        ob_summary = str(
            ob_dict.get("summary")
            or f"{subj_name}.{cl_obj.predicate} = {cl_obj.value!r}"
        )
        ob_status = (
            ob_dict.get("status")
            or cl_meta.get("obligation_status")
            or raw_c.get("obligation_status")
            or "open"
        )
        ob_due = _to_float_or_none(ob_dict.get("due_at", cl_meta.get("due_at")))
        ob_res = _to_float_or_none(ob_dict.get("resolved_at", cl_meta.get("resolved_at")))
        rel_ids = _collect_related_ids(
            ob_dict.get("entity_ids"),
            cl_obj.subject_id,
            cl_obj.source_id,
        )
        _register_obligation(
            ob_id=ob_id,
            title=ob_title,
            summary=ob_summary,
            raw_status=ob_status,
            source_kind="claim",
            related_ids=rel_ids,
            introduced_at=_to_float_or_none(cl_obj.occurred_at if cl_obj.occurred_at is not None else cl_obj.valid_from),
            due_at=ob_due,
            resolved_at=ob_res,
        )

    # Source D: entities marked as obligations
    for eid, ent in sorted(entities_by_id.items()):
        ent_attrs = ent.get("attrs") if isinstance(ent.get("attrs"), dict) else {}
        ent_meta = ent.get("metadata") if isinstance(ent.get("metadata"), dict) else {}
        ob_cfg = ent_meta.get("obligation") if ent_meta.get("obligation") is not None else ent_attrs.get("obligation")
        is_ob_ent = (
            str(ent.get("kind") or "").strip().lower() == "obligation"
            or str(ent.get("entity_type") or "").strip().lower() == "obligation"
            or ent_attrs.get("obligation_status") is not None
            or ent_meta.get("obligation_status") is not None
            or bool(ob_cfg)
        )
        if not is_ob_ent:
            continue
        ob_dict = ob_cfg if isinstance(ob_cfg, dict) else {}
        ob_id = str(ob_dict.get("obligation_id") or ent_attrs.get("obligation_id") or eid)
        ob_title = str(ob_dict.get("title") or ent.get("name") or eid)
        ob_summary = str(
            ob_dict.get("summary")
            or ent_attrs.get("obligation_summary")
            or ent_attrs.get("description")
            or ob_title
        )
        ob_status = (
            ob_dict.get("status")
            or ent_attrs.get("obligation_status")
            or ent_meta.get("obligation_status")
            or "open"
        )
        ob_due = _to_float_or_none(
            ob_dict.get("due_at", ent_attrs.get("due_at", ent_attrs.get("obligation_due_at")))
        )
        ob_res = _to_float_or_none(
            ob_dict.get("resolved_at", ent_attrs.get("resolved_at", ent_attrs.get("obligation_resolved_at")))
        )
        rel_ids = _collect_related_ids(
            eid,
            ob_dict.get("entity_ids"),
            ent_attrs.get("obligation_entity_ids"),
        )
        _register_obligation(
            ob_id=ob_id,
            title=ob_title,
            summary=ob_summary,
            raw_status=ob_status,
            source_kind="entity",
            related_ids=rel_ids,
            introduced_at=_to_float_or_none(ent.get("valid_from")),
            due_at=ob_due,
            resolved_at=ob_res,
        )

    def _ob_sort_key(item: dict[str, Any]) -> tuple[float, float, str]:
        return (
            item["due_at"] if item.get("due_at") is not None else float("inf"),
            item["introduced_at"] if item.get("introduced_at") is not None else float("-inf"),
            str(item.get("obligation_id") or ""),
        )

    open_obligations = sorted(
        [
            {k: v for k, v in ob.items() if k != "is_resolved"}
            for ob in obligations_by_id.values()
            if not ob["is_resolved"]
        ],
        key=_ob_sort_key,
    )
    resolved_obligations = sorted(
        [
            {k: v for k, v in ob.items() if k != "is_resolved"}
            for ob in obligations_by_id.values()
            if ob["is_resolved"]
        ],
        key=_ob_sort_key,
    )

    # 12. Dynamic Codex Progressions (how each focused entity's location & states evolved up to eff_t)
    codex_progressions: list[dict[str, Any]] = []
    participants: list[dict[str, Any]] = []

    for eid in focus_list:
        ent = entities_by_id.get(eid)
        if ent is None or eid in redacted_target_ids:
            continue
        name = str(ent.get("name") or eid)
        anc_hist = sorted(
            anchors_history.get(eid, []),
            key=lambda a: float(a["valid_from"]) if a.get("valid_from") is not None else float("-inf"),
        )
        loc_steps: list[dict[str, Any]] = []
        for a in anc_hist:
            cid = a.get("container_id")
            if cid and str(cid) in redacted_target_ids:
                cid_label = "[REDACTED]"
            elif cid:
                cid_label = str((entities_by_id.get(str(cid)) or {}).get("name") or cid)
            else:
                cid_label = "unanchored"
            loc_steps.append(
                {
                    "at": a.get("valid_from"),
                    "container_id": "[REDACTED]" if (cid and str(cid) in redacted_target_ids) else cid,
                    "container_name": cid_label,
                    "precision": str(a.get("precision") or "exact"),
                }
            )

        st_hist = sorted(
            states_history.get(eid, []),
            key=lambda s: float(s["valid_from"]) if s.get("valid_from") is not None else float("-inf"),
        )
        state_steps = [
            {
                "at": s.get("valid_from"),
                "machine_id": str(s.get("machine_id") or ""),
                "value": s.get("value"),
                "modality": str(s.get("modality") or "actual"),
            }
            for s in st_hist
        ]

        cur_anc = current_anchor.get(eid)
        cur_cid = cur_anc.get("container_id") if cur_anc else None
        if cur_cid and str(cur_cid) in redacted_target_ids:
            cur_loc = "[REDACTED]"
        elif cur_cid:
            cur_loc = str((entities_by_id.get(str(cur_cid)) or {}).get("name") or cur_cid)
        else:
            cur_loc = "unanchored"

        cur_state_map = {
            mid: rec.get("value") for mid, rec in (current_states.get(eid) or {}).items()
        }

        prog_summary_parts = [f"{name} ({ent.get('entity_type', 'generic')}) @ {cur_loc}"]
        if cur_state_map:
            st_txt = ", ".join(f"{k}={v}" for k, v in sorted(cur_state_map.items()))
            prog_summary_parts.append(f"states: {st_txt}")
        if not ent.get("in_world_exists", True):
            prog_summary_parts.append(f"mode: non-existent ({ent.get('ontological_mode', 'non_existent_active')})")
        if len(loc_steps) > 1:
            trail = " -> ".join(step["container_name"] for step in loc_steps[-4:])
            prog_summary_parts.append(f"path: {trail}")

        entry = {
            "entity_id": eid,
            "name": name,
            "entity_type": str(ent.get("entity_type") or "generic"),
            "focus_tier": str(ent.get("focus_tier") or "standard"),
            "in_world_exists": bool(ent.get("in_world_exists", True)),
            "ontological_mode": str(ent.get("ontological_mode") or "existent"),
            "predication_policy": str(ent.get("predication_policy") or "normal"),
            "ppr_score": ppr_scores.get(eid, 0.0),
            "current_location": cur_loc,
            "current_states": cur_state_map,
            "location_progression": loc_steps,
            "state_progression": state_steps,
            "summary": " | ".join(prog_summary_parts),
        }
        codex_progressions.append(entry)
        participants.append(
            {
                "entity_id": eid,
                "name": name,
                "entity_type": entry["entity_type"],
                "location": cur_loc,
                "states": cur_state_map,
                "ppr_score": entry["ppr_score"],
                "summary": entry["summary"],
            }
        )

    # 13. Build anti-spoiler guards & epistemic/modal constraints
    anti_spoiler_guards: list[str] = []
    constraints: list[str] = []

    if eff_observer != "omniscient":
        anti_spoiler_guards.append(
            f"POV Strict Boundary: write strictly from '{eff_observer}' at t={eff_t:.2f} "
            f"(branch={eff_branch}, revision={eff_revision}); do not leak future events or unseen facts."
        )
    if delayed_claim_count > 0:
        anti_spoiler_guards.append(
            f"Information Latency Guard: {delayed_claim_count} claim(s) have NOT yet arrived for "
            f"'{eff_observer}' by t={eff_t:.2f}; keep them completely unknown to this POV."
        )
    if active_redaction_masks:
        anti_spoiler_guards.append(
            f"RedactionMask Active: {len(redacted_target_ids)} target(s) are redacted from "
            f"'{eff_observer}' across {len(active_redaction_masks)} mask(s); do not mention, hint at, "
            f"or allow perception of redacted targets."
        )
    if audit_redaction_notes:
        constraints.extend(audit_redaction_notes)

    for st_item in suspended_stances:
        anti_spoiler_guards.append(
            f"Epistemic Suspension (suspend): '{st_item['observer_id']}' actively suspends judgment "
            f"on '{st_item['target_id']}' ({st_item['summary'] or 'no commitment'}); do not force belief or denial."
        )

    if uncollapsed_modalities:
        constraints.append(
            f"Modal Preservation Warning: {len(uncollapsed_modalities)} fact(s) remain uncollapsed "
            f"(potential/superposed). DO NOT collapse them into 'actual' prematurely without an observation event."
        )
        receipt.elevate_status("assumed_by_axiom")
        receipt.add_assumption(f"uncollapsed_modalities_preserved:{len(uncollapsed_modalities)}")

    if paraconsistent_facts or braided_merges:
        constraints.append(
            f"Dual-Truth / Braided History Reminder: {len(paraconsistent_facts)} paraconsistent_both "
            f"fact(s) and {len(braided_merges)} braided branch merge(s) are active. DO NOT erase or "
            f"flatten coexisting dual truths into a single exclusive timeline."
        )
        receipt.elevate_status("assumed_by_axiom")
        receipt.add_assumption("paraconsistent_dual_truth_active")

    for ah in apophatic_handles:
        constraints.append(
            f"Apophatic Predication Guard: handle '{ah['name']}' ({ah['entity_id']}) has "
            f"predication_policy='apophatic_only'. DO NOT assert positive literal attributes; "
            f"express only via negation, contrast, or indirect effects."
        )

    for gc in grounding_cascades_brief:
        constraints.append(
            f"Grounding Cascade Active: '{gc['name']}' ({gc['entity_id']}) is ungrounded "
            f"(effective states overridden to {gc['effective_states_override']})."
        )
    for tgt_id, eff_list in sorted(contagion_effects_brief.items()):
        tgt_name = str((entities_by_id.get(tgt_id) or {}).get("name") or tgt_id)
        for eff_item in eff_list[:2]:
            constraints.append(
                f"Contagion Back-Propagation on '{tgt_name}': {eff_item.get('summary', '')}"
            )

    # 14. Aggregate Slot-5 plugin brief_adapters
    adapter_entries: list[Any] = list(brief_adapters or [])
    if plugin_loader is not None and hasattr(plugin_loader, "get_brief_adapters"):
        adapter_entries.extend(plugin_loader.get_brief_adapters())

    plugin_summaries: list[dict[str, Any]] = []
    for entry in adapter_entries:
        result = _invoke_brief_adapter(
            entry,
            snapshot,
            observer_id=eff_observer,
            t=eff_t,
            branch_id=eff_branch,
            revision_id=eff_revision,
            focus_entity_ids=focus_list,
        )
        if result is None:
            continue
        plugin_summaries.append(result)
        for ctext in result.get("constraints") or []:
            if str(ctext) not in constraints:
                constraints.append(str(ctext))

    # 15. Compile clean human-readable prompt_text
    summary_line = (
        f"Writing Brief for POV='{eff_observer}' at t={eff_t:.2f} "
        f"[branch={eff_branch}, rev={eff_revision}]: "
        f"{len(participants)} focused entity(ies), {len(known_facts)} known claim(s), "
        f"{concealed_or_delayed_count} concealed/delayed item(s), "
        f"{len(residual_scars)} scar memory(ies), {len(plugin_summaries)} plugin adapter(s)."
    )

    lines: list[str] = [
        f"# WorldSandbox Writing Brief ({sandbox_id or 'sandbox'})",
        f"- POV Observer: {eff_observer}",
        f"- World Time (t): {eff_t:.2f}",
        f"- Branch / Revision: {eff_branch} / {eff_revision}",
    ]
    if chapter_id:
        lines.append(f"- Chapter ID: {chapter_id}")
    lines.append(f"- Receipt Status: {receipt.status}")
    lines.append("")

    if anti_spoiler_guards:
        lines.append("## Anti-Spoiler & Epistemic Guards")
        for g in anti_spoiler_guards:
            lines.append(f"- {g}")
        lines.append("")

    if constraints:
        lines.append("## World, Modal & Predication Constraints")
        for c in constraints:
            lines.append(f"- {c}")
        lines.append("")

    if codex_progressions:
        lines.append("## Dynamic Codex Progressions (up to t)")
        for cp in codex_progressions:
            lines.append(f"- {cp['summary']}")
        lines.append("")

    if known_facts:
        lines.append("## Known Verified & Indexed Claims")
        for f in known_facts[:24]:
            lines.append(f"- {f['summary']}")
        lines.append("")

    if active_hyperedges:
        lines.append("## Active Multi-Party Hyperedges")
        for he in active_hyperedges[:16]:
            lines.append(f"- {he['summary']}")
        lines.append("")

    if recent_events:
        lines.append("## Active & Prior Events (up to t)")
        for ev in recent_events[-12:]:
            ts = f"t={ev['occurred_at']:.2f}" if ev["occurred_at"] is not None else "atemporal"
            desc = f" — {ev['description']}" if ev["description"] else ""
            lines.append(f"- [{ts} | {ev['modality']}] {ev['label']}{desc}")
        lines.append("")

    if epistemic_stances:
        lines.append("## Observer Epistemic Stances")
        for st in epistemic_stances:
            detail = f" ({st['summary']})" if st["summary"] else ""
            lines.append(f"- {st['observer_id']} -> {st['target_id']}: {st['stance']}{detail}")
        lines.append("")

    if open_obligations:
        lines.append("## Open Narrative Obligations")
        for ob in open_obligations:
            due_txt = f" | due<=t={ob['due_at']:.2f}" if ob.get("due_at") is not None else ""
            ents_txt = f" | entities={', '.join(ob['entity_ids'])}" if ob.get("entity_ids") else ""
            lines.append(
                f"- [{ob['obligation_id']} | {ob['status']}{due_txt}{ents_txt}] {ob['summary']}"
            )
        lines.append("")

    if residual_scars:
        lines.append("## Residual Scar Memories (Cross-Revision Traces)")
        for sc in residual_scars:
            lines.append(
                f"- [{sc['scar_id']} | from {sc['from_revision_id']} | {sc['decay_mode']}] {sc['summary']}"
            )
        lines.append("")

    if plugin_summaries:
        lines.append("## Plugin Brief Adapter Summaries")
        for ps in plugin_summaries:
            lines.append(f"- [{ps.get('plugin_id', 'plugin')}] {ps.get('summary', '')}")
            for note in ps.get("notes") or []:
                lines.append(f"  * {note}")
        lines.append("")

    if effective_temporal_regimes or law_cascade_effects:
        lines.append("## Effective Temporal Regimes & Law Cascades")
        for did, rspec in sorted(effective_temporal_regimes.items()):
            ov = rspec.get("overridden_by_law_id")
            ov_txt = f" (overridden by {ov})" if ov else ""
            lines.append(f"- Domain '{did}': regime={rspec.get('regime', 'linear')}{ov_txt}")
        for lce in law_cascade_effects:
            lines.append(
                f"- Law '{lce.get('law_binding_id')}' [{lce.get('status')}] "
                f"scope={lce.get('scope_ref')} profile={lce.get('rule_profile_id')} ({lce.get('reason')})"
            )
        lines.append("")

    if grounding_cascades_brief or contagion_effects_brief:
        lines.append("## Grounding Cascades & Sympathetic Contagion")
        for gc in grounding_cascades_brief:
            lines.append(
                f"- [ungrounded_cascade] {gc['name']} ({gc['entity_id']}): "
                f"overrides={gc['effective_states_override']}"
            )
        for tgt_id, eff_list in sorted(contagion_effects_brief.items()):
            for eff_item in eff_list:
                lines.append(f"- [contagion] {eff_item.get('summary', '')}")
        lines.append("")

    if derived_domains_filtered:
        lines.append("## Derived Domain Evaluations")
        for dd_id, dd_info in sorted(derived_domains_filtered.items()):
            lines.append(
                f"- {dd_id} ({dd_info.get('op')}): {dd_info.get('member_count', 0)} member(s), "
                f"receipt={dd_info.get('receipt', {}).get('status', 'exact')}"
            )
        lines.append("")

    # Narrative arcs & scene transitions (continuity / arc-boundary guards)
    narrative_arcs_brief: list[dict[str, Any]] = []
    for arc in snapshot.get("narrative_arcs") or []:
        if not isinstance(arc, dict):
            continue
        vis, _, _ = _record_in_scope(
            arc,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=None,
        )
        if not vis or not _plane_visible_to_observer(arc):
            continue
        narrative_arcs_brief.append(copy.deepcopy(arc))
    narrative_arcs_brief.sort(key=lambda a: (float(a.get("order_key") or 0.0), str(a.get("arc_id") or "")))

    scene_transitions_brief: list[dict[str, Any]] = []
    for tr in snapshot.get("scene_transitions") or []:
        if not isinstance(tr, dict):
            continue
        vis, _, _ = _record_in_scope(
            tr,
            branch_distances=branch_distances,
            fork_cutoffs=fork_cutoffs,
            rev_rank=rev_rank,
            t=None,
        )
        if not vis or not _plane_visible_to_observer(tr):
            continue
        scene_transitions_brief.append(copy.deepcopy(tr))
        t_kind = str(tr.get("transition_kind") or "")
        from_sc = str(tr.get("from_scene_id") or "")
        to_sc = str(tr.get("to_scene_id") or "")
        from_role = str(tr.get("from_role") or "")
        to_role = str(tr.get("to_role") or "")
        if t_kind == "seamless_next":
            msg = (
                f"[scene_transition:seamless_next] Maintain unbroken spatial/action continuity "
                f"from '{from_sc}' to '{to_sc}'."
            )
            if msg not in constraints:
                constraints.append(msg)
        if from_role == "arc_terminus" and to_role == "arc_opening":
            guard_msg = (
                f"[arc_boundary] '{from_sc}' (arc_terminus) -> '{to_sc}' (arc_opening): "
                f"enforce temporal/flashback boundary guard across arc switch."
            )
            if guard_msg not in anti_spoiler_guards:
                anti_spoiler_guards.append(guard_msg)
            if guard_msg not in constraints:
                constraints.append(guard_msg)
    scene_transitions_brief.sort(key=lambda x: str(x.get("transition_id") or ""))

    if narrative_arcs_brief:
        lines.append("## Narrative Arcs")
        for arc in narrative_arcs_brief:
            lines.append(
                f"- {arc.get('arc_id')}: {arc.get('title') or arc.get('arc_id')} "
                f"(status={arc.get('status', 'active')})"
            )
        lines.append("")

    if scene_transitions_brief:
        lines.append("## Scene Transitions")
        for tr in scene_transitions_brief:
            lines.append(
                f"- {tr.get('transition_id')}: {tr.get('from_scene_id')} ({tr.get('from_role', 'body')}) "
                f"-> {tr.get('to_scene_id')} ({tr.get('to_role', 'body')}) "
                f"[{tr.get('transition_kind', 'cut')}]"
            )
        lines.append("")

    if eff_observer == "omniscient":
        vector_hits_out = [
            copy.deepcopy(vh)
            for vh in (vector_hits or [])
            if isinstance(vh, dict) and str(vh.get("record_id") or "") not in redacted_target_ids
        ]
    else:
        visible_vector_ids: set[str] = set()
        for eid in entities_by_id.keys():
            if eid not in redacted_target_ids:
                visible_vector_ids.add(str(eid))
        for kf in known_facts:
            cid = str(kf.get("claim_id") or "")
            if cid:
                visible_vector_ids.add(cid)
        for ev in recent_events:
            ev_id = str(ev.get("event_id") or "")
            if ev_id:
                visible_vector_ids.add(ev_id)
        for arc in narrative_arcs_brief:
            aid = str(arc.get("arc_id") or "")
            if aid:
                visible_vector_ids.add(aid)
        for tr in scene_transitions_brief:
            tid = str(tr.get("transition_id") or "")
            if tid:
                visible_vector_ids.add(tid)
        if chapter_record and chapter_record.get("chapter_id"):
            visible_vector_ids.add(str(chapter_record["chapter_id"]))
        vector_hits_out = [
            copy.deepcopy(vh)
            for vh in (vector_hits or [])
            if isinstance(vh, dict)
            and str(vh.get("record_id") or "") not in redacted_target_ids
            and str(vh.get("record_id") or "") in visible_vector_ids
        ]
    if vector_hits_out:
        lines.append("## Semantic Vector Hits")
        for vh in vector_hits_out[:10]:
            lines.append(
                f"- [{vh.get('kind')}] {vh.get('record_id')} (score={vh.get('score')})"
            )
        lines.append("")

    prompt_text = "\n".join(lines).strip() + "\n"

    # Never leak actual redacted target IDs list to non-exempt callers in prompt_text;
    # keep redacted_target_ids in structured metadata ONLY for omniscient or count-safe audit
    exposed_redacted_ids = (
        sorted(redacted_target_ids)
        if eff_observer == "omniscient"
        else [f"[REDACTED:{idx}]" for idx in range(len(redacted_target_ids))]
    )

    return {
        "sandbox_id": sandbox_id,
        "observer_id": eff_observer,
        "pov_observer_id": eff_observer,
        "t": eff_t,
        "branch_id": eff_branch,
        "revision_id": eff_revision,
        "chapter_id": chapter_id,
        "summary": summary_line,
        "prompt_text": prompt_text,
        "known_facts": known_facts,
        "recent_events": recent_events,
        "active_hyperedges": active_hyperedges,
        "anti_spoiler_guards": anti_spoiler_guards,
        "constraints": constraints,
        "participants": participants,
        "codex_progressions": codex_progressions,
        "epistemic_stances": epistemic_stances,
        "residual_scars": residual_scars,
        "concealed_or_delayed_count": concealed_or_delayed_count,
        "delayed_claim_count": delayed_claim_count,
        "redacted_count": len(redacted_target_ids),
        "redacted_target_ids": exposed_redacted_ids,
        "uncollapsed_modalities": uncollapsed_modalities,
        "paraconsistent_facts": paraconsistent_facts,
        "apophatic_handles": apophatic_handles,
        "open_obligations": open_obligations,
        "resolved_obligations": resolved_obligations,
        "effective_temporal_regimes": effective_temporal_regimes,
        "rigidity_map": copy.deepcopy(law_cascade_res.get("rigidity_map") or {}) if isinstance(law_cascade_res, dict) else {},
        "temporal_anomalies": copy.deepcopy(law_cascade_res.get("temporal_anomalies") or []) if isinstance(law_cascade_res, dict) else [],
        "law_cascade_effects": law_cascade_effects,
        "active_domain_effects": active_domain_effects,
        "contagion_effects": contagion_effects_brief,
        "grounding_cascades": grounding_cascades_brief,
        "derived_domain_evaluations": derived_domain_evaluations_brief,
        "narrative_arcs": narrative_arcs_brief,
        "scene_transitions": scene_transitions_brief,
        "vector_hits": vector_hits_out,
        "plugin_summaries": plugin_summaries,
        "ppr_scores": ppr_scores,
        "receipt": receipt.to_dict(),
    }
