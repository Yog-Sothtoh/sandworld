"""Rebuildable multi-projection cycle-safe rustworkx graph index for WorldSandbox V3.

Zone A infrastructure adapter:
- Projects a normalized WorldSnapshot into a rustworkx.PyDiGraph multi-projection index.
- Cycle-safe on non-well-founded containment graphs (A -> B -> A, self-loops), tracking
  back-edges explicitly without ever looping infinitely.
- Computes bounded ancestors/descendants, shortest path across open traversal/passage
  edges, and layered causal/explanatory ripple impact with graded EvaluationReceipt.
"""

from __future__ import annotations

import heapq
import threading
from collections import OrderedDict, deque
from typing import Any, Callable

try:
    import rustworkx as rx  # type: ignore[import-not-found]
    HAS_RUSTWORKX = True
except ImportError:
    rx = None  # type: ignore[assignment]
    HAS_RUSTWORKX = False

from world_sandbox.kernel.ports import GraphEnginePort
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.runtime.evaluator_pipeline import (
    branch_lineage_rank,
    matches_branch_revision,
    resolve_branch_ancestors,
    resolve_revision_ancestors,
    revision_lineage_rank,
)


class _FallbackPyDiGraph:
    """Pure-Python multigraph adjacency-list fallback when rustworkx is not installed."""

    def __init__(self, *, multigraph: bool = True) -> None:
        self._multigraph = multigraph
        self._nodes: list[Any] = []
        self._out: dict[int, list[tuple[int, int, Any]]] = {}
        self._in: dict[int, list[tuple[int, int, Any]]] = {}
        self._edge_count: int = 0

    def add_node(self, data: Any) -> int:
        idx = len(self._nodes)
        self._nodes.append(data)
        self._out[idx] = []
        self._in[idx] = []
        return idx

    def __getitem__(self, idx: int) -> Any:
        return self._nodes[idx]

    def __setitem__(self, idx: int, data: Any) -> None:
        self._nodes[idx] = data

    def add_edge(self, u: int, v: int, data: Any) -> int:
        self._out.setdefault(u, []).append((u, v, data))
        self._in.setdefault(v, []).append((u, v, data))
        eid = self._edge_count
        self._edge_count += 1
        return eid

    def out_edges(self, u: int) -> list[tuple[int, int, Any]]:
        return list(self._out.get(u, ()))

    def in_edges(self, u: int) -> list[tuple[int, int, Any]]:
        return list(self._in.get(u, ()))

    def get_all_edge_data(self, u: int, v: int) -> list[Any]:
        return [d for (_s, dst, d) in self._out.get(u, ()) if dst == v]

    def num_nodes(self) -> int:
        return len(self._nodes)

    def num_edges(self) -> int:
        return self._edge_count


def _new_digraph() -> Any:
    if HAS_RUSTWORKX and rx is not None:
        return rx.PyDiGraph(multigraph=True)
    return _FallbackPyDiGraph(multigraph=True)


def _fallback_is_dag(graph: _FallbackPyDiGraph) -> bool:
    """Iterative Kahn's algorithm cycle check on _FallbackPyDiGraph."""
    n = graph.num_nodes()
    if n == 0 or graph.num_edges() == 0:
        return True
    indeg: dict[int, int] = {i: 0 for i in range(n)}
    for u in range(n):
        for _s, v, _d in graph.out_edges(u):
            if u == v:
                return False
            indeg[v] = indeg.get(v, 0) + 1
    q: deque[int] = deque(i for i, deg in indeg.items() if deg == 0)
    visited = 0
    while q:
        u = q.popleft()
        visited += 1
        for _s, v, _d in graph.out_edges(u):
            indeg[v] -= 1
            if indeg[v] == 0:
                q.append(v)
    return visited == n


def _fallback_simple_cycles(graph: _FallbackPyDiGraph, *, limit: int = 128) -> list[list[int]]:
    """Bounded elementary cycle finder on _FallbackPyDiGraph."""
    n = graph.num_nodes()
    if n == 0 or graph.num_edges() == 0:
        return []
    adj: dict[int, list[int]] = {}
    for u in range(n):
        seen_nbrs: list[int] = []
        seen_set: set[int] = set()
        for _s, v, _d in graph.out_edges(u):
            if v not in seen_set:
                seen_set.add(v)
                seen_nbrs.append(v)
        seen_nbrs.sort()
        adj[u] = seen_nbrs

    cycles: list[list[int]] = []
    max_c = max(1, int(limit))
    for start in range(n):
        if len(cycles) >= max_c:
            break
        # Self-loop check
        if start in adj[start]:
            cycles.append([start])
            if len(cycles) >= max_c:
                break
        # Iterative DFS restricted to nodes >= start to avoid duplicate cycle rotations
        stack: list[tuple[int, int]] = [(start, 0)]
        path: list[int] = [start]
        on_path: set[int] = {start}
        while stack and len(cycles) < max_c:
            cur, pos = stack[-1]
            nbrs = adj[cur]
            if pos < len(nbrs):
                stack[-1] = (cur, pos + 1)
                nxt = nbrs[pos]
                if nxt < start:
                    continue
                if nxt == start and len(path) > 1:
                    cycles.append(list(path))
                elif nxt not in on_path:
                    on_path.add(nxt)
                    path.append(nxt)
                    stack.append((nxt, 0))
            else:
                stack.pop()
                popped = path.pop()
                on_path.discard(popped)
    return cycles


def _fallback_dijkstra_shortest_paths(
    graph: _FallbackPyDiGraph,
    source: int,
    *,
    target: int | None = None,
    weight_fn: Callable[[Any], float] | None = None,
) -> dict[int, list[int]]:
    """Standard Dijkstra shortest path on _FallbackPyDiGraph."""
    dist: dict[int, float] = {source: 0.0}
    prev: dict[int, int] = {}
    heap: list[tuple[float, int]] = [(0.0, source)]
    settled: set[int] = set()

    while heap:
        d_u, u = heapq.heappop(heap)
        if u in settled:
            continue
        settled.add(u)
        if target is not None and u == target:
            break
        for _s, v, edata in graph.out_edges(u):
            w = float(weight_fn(edata)) if weight_fn is not None else 1.0
            if w < 0.0:
                w = 0.0
            nd = d_u + w
            if v not in dist or nd < dist[v]:
                dist[v] = nd
                prev[v] = u
                heapq.heappush(heap, (nd, v))

    def _reconstruct(node: int) -> list[int]:
        path = [node]
        cur = node
        while cur != source and cur in prev:
            cur = prev[cur]
            path.append(cur)
        path.reverse()
        return path

    if target is not None:
        if target not in dist:
            return {}
        return {target: _reconstruct(target)}
    return {node: _reconstruct(node) for node in dist}


def _make_receipt(
    *,
    status: str = "verified",
    assumptions: list[str] | None = None,
    lossy_omissions: list[str] | None = None,
    absent_plugins: list[str] | None = None,
    witness: list[Any] | None = None,
    details: dict[str, Any] | None = None,
) -> EvaluationReceipt:
    return EvaluationReceipt(
        status=status,
        assumptions=list(assumptions or []),
        lossy_omissions=list(lossy_omissions or []),
        absent_plugins=list(absent_plugins or []),
        witness=list(witness or []),
        details=dict(details or {}),
    )


def _matches_filter(
    rec: dict[str, Any],
    *,
    branch_id: str | None,
    revision_id: str | None,
    t: float | None,
    snapshot: dict[str, Any] | None = None,
    branch_ancestors: set[str] | None = None,
    revision_ancestors: set[str] | None = None,
) -> bool:
    if not matches_branch_revision(
        rec,
        branch_id=branch_id,
        revision_id=revision_id,
        snapshot=snapshot,
        branch_ancestors=branch_ancestors,
        revision_ancestors=revision_ancestors,
    ):
        return False
    if t is not None:
        vf = rec.get("valid_from")
        vt = rec.get("valid_to")
        if vf is not None and float(t) < float(vf):
            return False
        if vt is not None and float(t) > float(vt):
            return False
    return True


class RustworkxGraphIndex(GraphEnginePort):
    """Cycle-safe multi-projection graph engine backed by rustworkx.PyDiGraph."""

    def __init__(
        self,
        snapshot: dict[str, Any] | None = None,
        *,
        branch_id: str | None = None,
        revision_id: str | None = None,
        t: float | None = None,
    ) -> None:
        self._graph: Any = _new_digraph()
        self._by_projection: dict[str, Any] = {}
        self._proj_node_indices: dict[str, dict[str, int]] = {}
        self._proj_index_to_id: dict[str, dict[int, str]] = {}
        self._node_indices: dict[str, int] = {}
        self._index_to_id: dict[int, str] = {}
        self._node_data: dict[str, dict[str, Any]] = {}
        self._edges: list[dict[str, Any]] = []
        self._hyperedges: list[dict[str, Any]] = []
        self._hyperedges_by_entity: dict[str, list[dict[str, Any]]] = {}
        self._sandbox_id: str = ""
        self._latest_tx_seq: int = 0
        if snapshot is not None:
            self.rebuild(snapshot, branch_id=branch_id, revision_id=revision_id, t=t)

    @classmethod
    def from_snapshot(
        cls,
        snapshot: dict[str, Any],
        *,
        branch_id: str | None = None,
        revision_id: str | None = None,
        t: float | None = None,
    ) -> RustworkxGraphIndex:
        return cls(snapshot, branch_id=branch_id, revision_id=revision_id, t=t)

    def _ensure_node(self, node_id: str, data: dict[str, Any] | None = None) -> int:
        nid = str(node_id)
        if nid not in self._node_indices:
            payload = dict(data) if data is not None else {"entity_id": nid, "name": nid}
            idx = self._graph.add_node(payload)
            self._node_indices[nid] = idx
            self._index_to_id[idx] = nid
            self._node_data[nid] = payload
            return idx
        if data is not None:
            self._node_data[nid].update(data)
            self._graph[self._node_indices[nid]] = self._node_data[nid]
        return self._node_indices[nid]

    def _ensure_proj_node(self, projection: str, node_id: str) -> int:
        nid = str(node_id)
        sub = self._by_projection.setdefault(projection, _new_digraph())
        n_map = self._proj_node_indices.setdefault(projection, {})
        rev_map = self._proj_index_to_id.setdefault(projection, {})
        if nid not in n_map:
            idx = sub.add_node(self._node_data.get(nid, {"entity_id": nid, "name": nid}))
            n_map[nid] = idx
            rev_map[idx] = nid
            return idx
        return n_map[nid]

    def _add_indexed_edge(self, edge_data: dict[str, Any]) -> None:
        src = str(edge_data["source_id"])
        dst = str(edge_data["target_id"])
        proj = str(edge_data.get("projection") or "relation")

        src_idx = self._ensure_node(src)
        dst_idx = self._ensure_node(dst)
        self._graph.add_edge(src_idx, dst_idx, edge_data)

        p_src = self._ensure_proj_node(proj, src)
        p_dst = self._ensure_proj_node(proj, dst)
        self._by_projection[proj].add_edge(p_src, p_dst, edge_data)
        self._edges.append(edge_data)

    def rebuild(
        self,
        snapshot: dict[str, Any],
        *,
        branch_id: str | None = None,
        revision_id: str | None = None,
        t: float | None = None,
    ) -> RustworkxGraphIndex:
        """Rebuild all graph projections cleanly from a normalized WorldSnapshot."""
        self._graph = _new_digraph()
        self._by_projection = {}
        self._proj_node_indices = {}
        self._proj_index_to_id = {}
        self._node_indices = {}
        self._index_to_id = {}
        self._node_data = {}
        self._edges = []
        self._hyperedges = []
        self._hyperedges_by_entity = {}
        self._sandbox_id = str(snapshot.get("sandbox_id") or "")
        self._latest_tx_seq = int(snapshot.get("latest_tx_seq") or 0)
        b_anc = resolve_branch_ancestors(snapshot, branch_id) if branch_id is not None else None
        r_anc = resolve_revision_ancestors(snapshot, revision_id) if revision_id is not None else None
        b_rank = branch_lineage_rank(snapshot, branch_id) if branch_id is not None else {}
        r_rank = revision_lineage_rank(snapshot, revision_id) if revision_id is not None else {}

        # 1. Index entities
        for ent in snapshot.get("entities", []):
            if not isinstance(ent, dict):
                continue
            if not _matches_filter(ent, branch_id=branch_id, revision_id=revision_id, t=t, branch_ancestors=b_anc, revision_ancestors=r_anc):
                continue
            eid = str(ent.get("entity_id") or ent.get("handle_id") or ent.get("id") or "")
            if not eid:
                continue
            self._ensure_node(
                eid,
                {
                    "entity_id": eid,
                    "name": ent.get("name", eid),
                    "entity_type": ent.get("entity_type", "generic"),
                    "domain_id": ent.get("domain_id", "default"),
                    "plane_id": ent.get("plane_id", "objective"),
                    "in_world_exists": bool(ent.get("in_world_exists", True)),
                    "ontological_mode": ent.get("ontological_mode", "existent"),
                },
            )

        # 2. Index explicit relation edges
        seen_containment: set[tuple[str, str]] = set()
        for edge in snapshot.get("edges", []):
            if not isinstance(edge, dict):
                continue
            if not _matches_filter(edge, branch_id=branch_id, revision_id=revision_id, t=t, branch_ancestors=b_anc, revision_ancestors=r_anc):
                continue
            src = edge.get("source_id")
            dst = edge.get("target_id")
            if not src or not dst:
                continue
            proj = str(edge.get("projection") or "relation")
            if proj == "containment":
                seen_containment.add((str(src), str(dst)))
            payload = {
                "edge_id": str(edge.get("edge_id") or f"edge:{proj}:{src}->{dst}"),
                "contract_id": str(edge.get("contract_id") or ""),
                "source_id": str(src),
                "target_id": str(dst),
                "projection": proj,
                "explanatory_role": edge.get("explanatory_role"),
                "status": str(edge.get("status") or "open"),
                "weight": float(edge["weight"]) if edge.get("weight") is not None else 1.0,
                "source_branch_id": edge.get("source_branch_id"),
                "target_branch_id": edge.get("target_branch_id"),
                "metadata": dict(edge.get("metadata") or {}),
                "synthetic": False,
            }
            self._add_indexed_edge(payload)

        # 3. Synthesize containment edges from active SpatialAnchor.container_id
        # Resolve latest matching anchor per entity when t is given
        anchors_by_entity: dict[str, dict[str, Any]] = {}
        for anchor in snapshot.get("spatial_anchors", []):
            if not isinstance(anchor, dict):
                continue
            if not _matches_filter(anchor, branch_id=branch_id, revision_id=revision_id, t=t, branch_ancestors=b_anc, revision_ancestors=r_anc):
                continue
            eid = str(anchor.get("entity_id") or "")
            if not eid:
                continue
            prev = anchors_by_entity.get(eid)
            if prev is None:
                anchors_by_entity[eid] = anchor
            else:
                prev_vf = float(prev.get("valid_from")) if prev.get("valid_from") is not None else float("-inf")
                cur_vf = float(anchor.get("valid_from")) if anchor.get("valid_from") is not None else float("-inf")
                prev_key = (
                    b_rank.get(str(prev.get("branch_id") or ""), 0),
                    r_rank.get(str(prev.get("revision_id") or "rev_0"), 0),
                    prev_vf,
                )
                cur_key = (
                    b_rank.get(str(anchor.get("branch_id") or ""), 0),
                    r_rank.get(str(anchor.get("revision_id") or "rev_0"), 0),
                    cur_vf,
                )
                if cur_key >= prev_key:
                    anchors_by_entity[eid] = anchor

        for eid, anchor in anchors_by_entity.items():
            cid = anchor.get("container_id")
            if not cid:
                continue
            pair = (str(cid), eid)
            if pair in seen_containment:
                continue
            seen_containment.add(pair)
            self._add_indexed_edge(
                {
                    "edge_id": f"anchor_contain:{cid}->{eid}",
                    "contract_id": "spatial_containment",
                    "source_id": str(cid),
                    "target_id": eid,
                    "projection": "containment",
                    "explanatory_role": None,
                    "status": "open",
                    "weight": 1.0,
                    "source_branch_id": None,
                    "target_branch_id": None,
                    "metadata": {"anchor_id": anchor.get("anchor_id")},
                    "synthetic": True,
                }
            )

        # 4. Synthesize traversal edges from Passage capabilities
        for cap in snapshot.get("capabilities", []):
            if not isinstance(cap, dict):
                continue
            if not _matches_filter(cap, branch_id=branch_id, revision_id=revision_id, t=t, branch_ancestors=b_anc, revision_ancestors=r_anc):
                continue
            if cap.get("capability_type") != "Passage":
                continue
            cfg = cap.get("config") or {}
            src = cfg.get("from_id")
            dst = cfg.get("to_id")
            if not src or not dst:
                continue
            cap_id = str(cap.get("capability_id") or f"passage:{src}->{dst}")
            status = str(cfg.get("status") or "open")
            weight = float(cfg.get("weight", 1.0)) if cfg.get("weight") is not None else 1.0
            meta = {"capability_id": cap_id, "entity_id": cap.get("entity_id"), "kind": cfg.get("kind")}
            self._add_indexed_edge(
                {
                    "edge_id": f"passage:{cap_id}:fwd",
                    "contract_id": "passage",
                    "source_id": str(src),
                    "target_id": str(dst),
                    "projection": "traversal",
                    "explanatory_role": None,
                    "status": status,
                    "weight": weight,
                    "source_branch_id": cfg.get("source_branch_id"),
                    "target_branch_id": cfg.get("target_branch_id"),
                    "metadata": dict(meta),
                    "synthetic": True,
                }
            )
            if cfg.get("bidirectional", True):
                self._add_indexed_edge(
                    {
                        "edge_id": f"passage:{cap_id}:rev",
                        "contract_id": "passage",
                        "source_id": str(dst),
                        "target_id": str(src),
                        "projection": "traversal",
                        "explanatory_role": None,
                        "status": status,
                        "weight": weight,
                        "source_branch_id": cfg.get("target_branch_id"),
                        "target_branch_id": cfg.get("source_branch_id"),
                        "metadata": dict(meta),
                        "synthetic": True,
                    }
                )

        # 5. Index lineage edges
        for lin in snapshot.get("lineages", []):
            if not isinstance(lin, dict):
                continue
            if not _matches_filter(lin, branch_id=branch_id, revision_id=revision_id, t=t, branch_ancestors=b_anc, revision_ancestors=r_anc):
                continue
            lid = str(lin.get("lineage_id") or "lineage")
            kind = str(lin.get("kind") or "LINEAGE")
            for src in lin.get("source_ids") or []:
                for dst in lin.get("target_ids") or []:
                    self._add_indexed_edge(
                        {
                            "edge_id": f"lineage:{lid}:{src}->{dst}",
                            "contract_id": kind,
                            "source_id": str(src),
                            "target_id": str(dst),
                            "projection": "lineage",
                            "explanatory_role": "efficient",
                            "status": "open",
                            "weight": 1.0,
                            "source_branch_id": None,
                            "target_branch_id": None,
                            "metadata": {"lineage_id": lid, "kind": kind},
                            "synthetic": True,
                        }
                    )

        # 6. Index typed morphisms when both endpoints exist
        for morph in snapshot.get("morphisms", []):
            if not isinstance(morph, dict):
                continue
            if not _matches_filter(morph, branch_id=branch_id, revision_id=revision_id, t=t, branch_ancestors=b_anc, revision_ancestors=r_anc):
                continue
            src = morph.get("source_id")
            dst = morph.get("target_id")
            if not src or not dst:
                continue
            mid = str(morph.get("morphism_id") or f"morph:{src}->{dst}")
            self._add_indexed_edge(
                {
                    "edge_id": f"morphism:{mid}",
                    "contract_id": str(morph.get("kind") or "projection"),
                    "source_id": str(src),
                    "target_id": str(dst),
                    "projection": "morphism",
                    "explanatory_role": None,
                    "status": "open",
                    "weight": 1.0,
                    "source_branch_id": None,
                    "target_branch_id": None,
                    "metadata": {"morphism_id": mid, "fidelity": morph.get("fidelity")},
                    "synthetic": True,
                }
            )

        # 7. Index hyperedges under "hyperedge" projection
        for he in snapshot.get("hyperedges") or []:
            if not isinstance(he, dict):
                continue
            if not _matches_filter(
                he,
                branch_id=branch_id,
                revision_id=revision_id,
                t=t,
                branch_ancestors=b_anc,
                revision_ancestors=r_anc,
            ):
                continue
            hid = str(he.get("hyperedge_id") or "")
            if not hid:
                continue
            cid = str(he.get("contract_id") or "hyperrelation")
            raw_roles = he.get("role_bindings") or {}
            role_bindings: dict[str, list[str]] = {}
            if isinstance(raw_roles, dict):
                for role_name, raw_members in raw_roles.items():
                    rname = str(role_name)
                    if isinstance(raw_members, (list, tuple, set)):
                        members = [str(m) for m in raw_members if m is not None and str(m)]
                    elif raw_members is not None and str(raw_members):
                        members = [str(raw_members)]
                    else:
                        members = []
                    role_bindings[rname] = members
            he_record: dict[str, Any] = {
                "hyperedge_id": hid,
                "contract_id": cid,
                "role_bindings": {r: list(ms) for r, ms in role_bindings.items()},
                "projection": str(he.get("projection") or "relation"),
                "valid_from": he.get("valid_from"),
                "valid_to": he.get("valid_to"),
                "branch_id": str(he.get("branch_id") or "main"),
                "revision_id": str(he.get("revision_id") or "rev_0"),
                "metadata": dict(he.get("metadata") or {}),
            }
            self._hyperedges.append(he_record)
            hub_id = f"hyperedge:{hid}"
            self._ensure_node(
                hub_id,
                {
                    "entity_id": hub_id,
                    "name": hid,
                    "entity_type": "hyperedge",
                    "hyperedge_id": hid,
                    "contract_id": cid,
                    "synthetic": True,
                },
            )
            seen_entities: set[str] = set()
            for role_name, members in role_bindings.items():
                for member_id in members:
                    self._add_indexed_edge(
                        {
                            "edge_id": f"hyperedge:{hid}:{role_name}->{member_id}",
                            "contract_id": cid,
                            "source_id": hub_id,
                            "target_id": member_id,
                            "projection": "hyperedge",
                            "explanatory_role": None,
                            "status": "open",
                            "weight": 1.0,
                            "source_branch_id": None,
                            "target_branch_id": None,
                            "metadata": {
                                "hyperedge_id": hid,
                                "role": role_name,
                                "contract_id": cid,
                                "hyperedge_projection": he_record["projection"],
                            },
                            "synthetic": True,
                        }
                    )
                    if member_id not in seen_entities:
                        seen_entities.add(member_id)
                        self._hyperedges_by_entity.setdefault(member_id, []).append(he_record)

        return self

    # ------------------------------------------------------------------
    # Cycle inspection & cycle-safe hierarchy queries
    # ------------------------------------------------------------------

    def has_cycle(self, projection: str = "containment") -> bool:
        sub = self._by_projection.get(projection)
        if sub is None or sub.num_edges() == 0:
            return False
        if HAS_RUSTWORKX and rx is not None:
            return not rx.is_directed_acyclic_graph(sub)
        return not _fallback_is_dag(sub)

    def detect_cycles(self, projection: str = "containment", *, limit: int = 128) -> list[list[str]]:
        """Return elementary cycles as lists of node IDs, bounded by limit."""
        sub = self._by_projection.get(projection)
        if sub is None or sub.num_edges() == 0:
            return []
        rev_map = self._proj_index_to_id.get(projection, {})
        cycles: list[list[str]] = []
        cycle_iter = (
            rx.simple_cycles(sub)
            if (HAS_RUSTWORKX and rx is not None)
            else _fallback_simple_cycles(sub, limit=limit)
        )
        for idx_cycle in cycle_iter:
            cycles.append([rev_map.get(int(i), str(i)) for i in idx_cycle])
            if len(cycles) >= max(1, int(limit)):
                break
        return cycles

    def cycle_edges(self, projection: str = "containment") -> list[dict[str, Any]]:
        """Deterministic back-edge detection handling pure unrooted cycles (e.g. A -> B -> A)."""
        sub = self._by_projection.get(projection)
        if sub is None or sub.num_edges() == 0:
            return []

        node_ids = sorted(self._proj_node_indices.get(projection, {}).keys())
        n_map = self._proj_node_indices[projection]
        rev_map = self._proj_index_to_id[projection]

        # Build deterministic adjacency list
        adj: dict[str, list[tuple[str, dict[str, Any]]]] = {nid: [] for nid in node_ids}
        in_degree: dict[str, int] = {nid: 0 for nid in node_ids}
        for nid in node_ids:
            u_idx = n_map[nid]
            out_items: list[tuple[str, dict[str, Any]]] = []
            for _src_i, dst_i, edata in sub.out_edges(u_idx):
                dst_id = rev_map[dst_i]
                out_items.append((dst_id, edata))
                in_degree[dst_id] = in_degree.get(dst_id, 0) + 1
            out_items.sort(key=lambda pair: (pair[0], str(pair[1].get("edge_id", ""))))
            adj[nid] = out_items

        color: dict[str, int] = {nid: 0 for nid in node_ids}  # 0=unvisited, 1=visiting, 2=done
        back_edges: list[dict[str, Any]] = []

        def _dfs_iter(start: str) -> None:
            stack: list[tuple[str, int]] = [(start, 0)]
            color[start] = 1
            while stack:
                node, pos = stack[-1]
                neighbors = adj.get(node, [])
                if pos < len(neighbors):
                    stack[-1] = (node, pos + 1)
                    nxt, edata = neighbors[pos]
                    state = color.get(nxt, 0)
                    if state == 0:
                        color[nxt] = 1
                        stack.append((nxt, 0))
                    elif state == 1:
                        back_edges.append(
                            {
                                "edge_id": str(edata.get("edge_id", "")),
                                "source": node,
                                "target": nxt,
                                "projection": projection,
                            }
                        )
                else:
                    color[node] = 2
                    stack.pop()

        # First traverse from roots (in_degree == 0)
        for nid in node_ids:
            if in_degree.get(nid, 0) == 0 and color[nid] == 0:
                _dfs_iter(nid)

        # Then seed any unreached pure-cycle components from sorted unreached[0]
        while True:
            unreached = [nid for nid in node_ids if color[nid] == 0]
            if not unreached:
                break
            _dfs_iter(unreached[0])

        return back_edges

    def containment_cycle_edges(self) -> list[dict[str, Any]]:
        return self.cycle_edges(projection="containment")

    def ancestors(
        self,
        node_id: str,
        projection: str = "containment",
        *,
        max_depth: int = 64,
    ) -> list[str]:
        """Cycle-safe BFS returning ancestor node IDs (matches GraphEnginePort)."""
        return list(
            self.ancestors_report(node_id, projection=projection, max_depth=max_depth)["ancestors"]
        )

    def descendants(
        self,
        node_id: str,
        projection: str = "containment",
        *,
        max_depth: int = 64,
    ) -> list[str]:
        """Cycle-safe BFS returning descendant node IDs (matches GraphEnginePort)."""
        return list(
            self.descendants_report(node_id, projection=projection, max_depth=max_depth)["descendants"]
        )

    def ancestors_report(
        self,
        node_id: str,
        *,
        projection: str = "containment",
        max_depth: int = 64,
    ) -> dict[str, Any]:
        """Cycle-safe BFS of ancestor nodes along incoming edges with full EvaluationReceipt."""
        return self._traverse_direction(
            node_id,
            projection=projection,
            direction="in",
            max_depth=max_depth,
            result_key="ancestors",
        )

    def descendants_report(
        self,
        node_id: str,
        *,
        projection: str = "containment",
        max_depth: int = 64,
    ) -> dict[str, Any]:
        """Cycle-safe BFS of descendant nodes along outgoing edges with full EvaluationReceipt."""
        return self._traverse_direction(
            node_id,
            projection=projection,
            direction="out",
            max_depth=max_depth,
            result_key="descendants",
        )

    def _traverse_direction(
        self,
        node_id: str,
        *,
        projection: str,
        direction: str,
        max_depth: int,
        result_key: str,
    ) -> dict[str, Any]:
        origin = str(node_id)
        sub = self._by_projection.get(projection)
        n_map = self._proj_node_indices.get(projection, {})
        rev_map = self._proj_index_to_id.get(projection, {})

        if sub is None or origin not in n_map:
            receipt = _make_receipt(status="verified", details={"projection": projection})
            return {
                "node_id": origin,
                result_key: [],
                "depth_map": {},
                "cycle_detected": False,
                "cycle_edges": [],
                "truncated": False,
                "receipt": receipt.to_dict(),
            }

        visited: set[str] = {origin}
        ordered: list[str] = []
        depth_map: dict[str, int] = {}
        found_cycle_edges: list[dict[str, Any]] = []
        truncated = False
        q: deque[tuple[str, int]] = deque([(origin, 0)])

        while q:
            cur, depth = q.popleft()
            cur_idx = n_map[cur]
            edges_iter = sub.in_edges(cur_idx) if direction == "in" else sub.out_edges(cur_idx)
            for src_i, dst_i, edata in edges_iter:
                nxt_idx = src_i if direction == "in" else dst_i
                nxt = rev_map[nxt_idx]
                if nxt in visited:
                    if nxt == origin or depth_map.get(nxt, 0) <= depth:
                        found_cycle_edges.append(
                            {
                                "edge_id": str(edata.get("edge_id", "")),
                                "source": rev_map[src_i],
                                "target": rev_map[dst_i],
                                "projection": projection,
                            }
                        )
                    continue
                if depth + 1 > max_depth:
                    truncated = True
                    continue
                visited.add(nxt)
                depth_map[nxt] = depth + 1
                ordered.append(nxt)
                q.append((nxt, depth + 1))

        cycle_detected = bool(found_cycle_edges)
        if cycle_detected:
            status = "cyclic_fixedpoint"
        elif truncated:
            status = "bounded"
        else:
            status = "verified"

        receipt = _make_receipt(
            status=status,
            assumptions=(
                [f"Traversal bounded at max_depth={max_depth}"] if truncated else []
            ),
            witness=found_cycle_edges[:8],
            details={
                "projection": projection,
                "direction": direction,
                "visited_count": len(ordered),
                "cycle_detected": cycle_detected,
                "truncated": truncated,
            },
        )
        return {
            "node_id": origin,
            result_key: ordered,
            "depth_map": depth_map,
            "cycle_detected": cycle_detected,
            "cycle_edges": found_cycle_edges,
            "truncated": truncated,
            "receipt": receipt.to_dict(),
        }

    # ------------------------------------------------------------------
    # Shortest path over traversal / passage edges
    # ------------------------------------------------------------------

    def shortest_path(
        self,
        source_id: str,
        target_id: str,
        projection: str = "traversal",
        *,
        projections: tuple[str, ...] | None = None,
        require_open: bool = True,
        allowed_statuses: tuple[str, ...] = ("open",),
        respect_weights: bool = True,
    ) -> list[str] | None:
        """Return shortest path node IDs over open edges, or None if unreachable (GraphEnginePort)."""
        report = self.shortest_path_report(
            source_id,
            target_id,
            projections=projections if projections is not None else (projection,),
            require_open=require_open,
            allowed_statuses=allowed_statuses,
            respect_weights=respect_weights,
        )
        return list(report["path"]) if report["found"] else None

    def shortest_path_report(
        self,
        source_id: str,
        target_id: str,
        *,
        projections: tuple[str, ...] = ("traversal",),
        require_open: bool = True,
        allowed_statuses: tuple[str, ...] = ("open",),
        respect_weights: bool = True,
    ) -> dict[str, Any]:
        """Compute shortest path across traversal/passage edges respecting edge status, with receipt."""
        src = str(source_id)
        dst = str(target_id)
        if src == dst:
            receipt = _make_receipt(status="verified", details={"trivial": True})
            return {
                "found": True,
                "source_id": src,
                "target_id": dst,
                "path": [src],
                "edges": [],
                "cost": 0.0,
                "blocked_edges_skipped": 0,
                "receipt": receipt.to_dict(),
            }

        proj_set = set(projections)
        status_set = set(allowed_statuses)

        fg: Any = _new_digraph()
        f_idx: dict[str, int] = {}
        f_rev: dict[int, str] = {}
        blocked_skipped = 0

        def _fnode(nid: str) -> int:
            if nid not in f_idx:
                idx = fg.add_node(nid)
                f_idx[nid] = idx
                f_rev[idx] = nid
            return f_idx[nid]

        for edata in self._edges:
            if edata["projection"] not in proj_set:
                continue
            st = str(edata.get("status") or "open")
            if require_open and st not in status_set:
                blocked_skipped += 1
                continue
            u = _fnode(edata["source_id"])
            v = _fnode(edata["target_id"])
            fg.add_edge(u, v, edata)

        if src not in f_idx or dst not in f_idx:
            receipt = _make_receipt(
                status="verified",
                details={
                    "found": False,
                    "blocked_edges_skipped": blocked_skipped,
                    "projections": sorted(proj_set),
                },
            )
            return {
                "found": False,
                "source_id": src,
                "target_id": dst,
                "path": [],
                "edges": [],
                "cost": None,
                "blocked_edges_skipped": blocked_skipped,
                "receipt": receipt.to_dict(),
            }

        def _weight_fn(edata: dict[str, Any]) -> float:
            if not respect_weights:
                return 1.0
            w = float(edata.get("weight", 1.0))
            return w if w >= 0.0 else 0.0

        if HAS_RUSTWORKX and rx is not None:
            paths = rx.dijkstra_shortest_paths(
                fg,
                f_idx[src],
                target=f_idx[dst],
                weight_fn=_weight_fn,
            )
        else:
            paths = _fallback_dijkstra_shortest_paths(
                fg,
                f_idx[src],
                target=f_idx[dst],
                weight_fn=_weight_fn,
            )
        if f_idx[dst] not in paths:
            receipt = _make_receipt(
                status="verified",
                details={
                    "found": False,
                    "blocked_edges_skipped": blocked_skipped,
                    "projections": sorted(proj_set),
                },
            )
            return {
                "found": False,
                "source_id": src,
                "target_id": dst,
                "path": [],
                "edges": [],
                "cost": None,
                "blocked_edges_skipped": blocked_skipped,
                "receipt": receipt.to_dict(),
            }

        idx_path = list(paths[f_idx[dst]])
        id_path = [f_rev[i] for i in idx_path]
        chosen_edges: list[dict[str, Any]] = []
        total_cost = 0.0

        for u_idx, v_idx in zip(idx_path, idx_path[1:]):
            candidates = fg.get_all_edge_data(u_idx, v_idx)
            best = min(candidates, key=_weight_fn)
            chosen_edges.append(dict(best))
            total_cost += _weight_fn(best)

        receipt = _make_receipt(
            status="verified",
            details={
                "found": True,
                "hops": len(chosen_edges),
                "blocked_edges_skipped": blocked_skipped,
                "projections": sorted(proj_set),
            },
        )
        return {
            "found": True,
            "source_id": src,
            "target_id": dst,
            "path": id_path,
            "edges": chosen_edges,
            "cost": total_cost,
            "blocked_edges_skipped": blocked_skipped,
            "receipt": receipt.to_dict(),
        }

    # ------------------------------------------------------------------
    # Layered causal / explanatory ripple impact
    # ------------------------------------------------------------------

    def causal_ripple(
        self,
        node_id: str,
        max_hops: int = 6,
        *,
        projections: tuple[str, ...] = (
            "causal",
            "grounding",
            "controls",
            "ownership",
            "custody",
            "containment",
            "lineage",
            "morphism",
        ),
        explanatory_roles: set[str] | None = None,
        direction: str = "downstream",
    ) -> dict[str, Any]:
        """Compute cycle-safe layered causal/explanatory impact ripple from `node_id`."""
        origin = str(node_id)
        hops_limit = max(0, int(max_hops))
        proj_set = set(projections)
        role_set = set(explanatory_roles) if explanatory_roles is not None else None

        if origin not in self._node_indices:
            receipt = _make_receipt(status="verified", details={"origin": origin, "hops": 0})
            return {
                "origin": origin,
                "max_hops": hops_limit,
                "layers": [],
                "affected_ids": [],
                "cycle_edges": [],
                "truncated_by_budget": False,
                "receipt": receipt.to_dict(),
            }

        visited: set[str] = {origin}
        frontier: list[str] = [origin]
        layers: list[dict[str, Any]] = []
        affected_ids: list[str] = []
        cycle_edges: list[dict[str, Any]] = []
        truncated = False

        def _matching_edges(nid: str) -> list[tuple[str, dict[str, Any]]]:
            u_idx = self._node_indices[nid]
            out: list[tuple[str, dict[str, Any]]] = []
            if direction in ("downstream", "out", "both"):
                for _s, d_idx, edata in self._graph.out_edges(u_idx):
                    out.append((self._index_to_id[d_idx], edata))
            if direction in ("upstream", "in", "both"):
                for s_idx, _d, edata in self._graph.in_edges(u_idx):
                    out.append((self._index_to_id[s_idx], edata))
            filtered: list[tuple[str, dict[str, Any]]] = []
            for nxt, edata in out:
                if edata["projection"] not in proj_set and not edata.get("explanatory_role"):
                    continue
                if role_set is not None and edata.get("explanatory_role") not in role_set:
                    continue
                filtered.append((nxt, edata))
            filtered.sort(key=lambda pair: (pair[0], str(pair[1].get("edge_id", ""))))
            return filtered

        for hop in range(1, hops_limit + 1):
            next_frontier: list[str] = []
            layer_nodes: list[dict[str, Any]] = []
            for cur in frontier:
                for nxt, edata in _matching_edges(cur):
                    if nxt in visited:
                        cycle_edges.append(
                            {
                                "edge_id": str(edata.get("edge_id", "")),
                                "source": edata["source_id"],
                                "target": edata["target_id"],
                                "projection": edata["projection"],
                                "explanatory_role": edata.get("explanatory_role"),
                                "hop": hop,
                            }
                        )
                        continue
                    visited.add(nxt)
                    next_frontier.append(nxt)
                    affected_ids.append(nxt)
                    ndata = self._node_data.get(nxt, {})
                    layer_nodes.append(
                        {
                            "id": nxt,
                            "name": ndata.get("name", nxt),
                            "via_edge_id": edata["edge_id"],
                            "via_source": cur,
                            "projection": edata["projection"],
                            "explanatory_role": edata.get("explanatory_role"),
                            "status": edata.get("status", "open"),
                        }
                    )
            if not layer_nodes:
                break
            layers.append({"hop": hop, "nodes": layer_nodes})
            frontier = next_frontier

        # Check if remaining frontier has unvisited neighbors beyond max_hops
        if frontier:
            for cur in frontier:
                for nxt, _edata in _matching_edges(cur):
                    if nxt not in visited:
                        truncated = True
                        break
                if truncated:
                    break

        if cycle_edges:
            status = "cyclic_fixedpoint"
        elif truncated:
            status = "bounded"
        else:
            status = "verified"

        receipt = _make_receipt(
            status=status,
            assumptions=(
                [f"Causal ripple bounded at max_hops={hops_limit}"] if truncated else []
            ),
            witness=cycle_edges[:8],
            details={
                "origin": origin,
                "max_hops": hops_limit,
                "affected_count": len(affected_ids),
                "cycle_edge_count": len(cycle_edges),
                "truncated_by_budget": truncated,
            },
        )
        return {
            "origin": origin,
            "max_hops": hops_limit,
            "layers": layers,
            "affected_ids": affected_ids,
            "cycle_edges": cycle_edges,
            "truncated_by_budget": truncated,
            "receipt": receipt.to_dict(),
        }

    # ------------------------------------------------------------------
    # General inspection helpers
    # ------------------------------------------------------------------

    def neighbors(
        self,
        node_id: str,
        *,
        projection: str | None = None,
        direction: str = "out",
    ) -> list[dict[str, Any]]:
        nid = str(node_id)
        if projection is not None:
            sub = self._by_projection.get(projection)
            n_map = self._proj_node_indices.get(projection, {})
            rev_map = self._proj_index_to_id.get(projection, {})
            if sub is None or nid not in n_map:
                return []
            u_idx = n_map[nid]
            edges = (
                list(sub.out_edges(u_idx))
                if direction == "out"
                else list(sub.in_edges(u_idx))
                if direction == "in"
                else list(sub.out_edges(u_idx)) + list(sub.in_edges(u_idx))
            )
            return [
                {
                    "neighbor_id": rev_map[d if direction == "out" else s]
                    if direction != "both"
                    else (rev_map[d] if rev_map[s] == nid else rev_map[s]),
                    "edge": dict(edata),
                }
                for s, d, edata in edges
            ]

        if nid not in self._node_indices:
            return []
        u_idx = self._node_indices[nid]
        edges = (
            list(self._graph.out_edges(u_idx))
            if direction == "out"
            else list(self._graph.in_edges(u_idx))
            if direction == "in"
            else list(self._graph.out_edges(u_idx)) + list(self._graph.in_edges(u_idx))
        )
        return [
            {
                "neighbor_id": self._index_to_id[d if direction == "out" else s]
                if direction != "both"
                else (self._index_to_id[d] if self._index_to_id[s] == nid else self._index_to_id[s]),
                "edge": dict(edata),
            }
            for s, d, edata in edges
        ]

    def get_hyperedges(self, entity_id: str | None = None) -> list[dict[str, Any]]:
        """Return active hyperedges (all or those binding `entity_id`)."""
        source = (
            self._hyperedges
            if entity_id is None
            else self._hyperedges_by_entity.get(str(entity_id), [])
        )
        return [
            {
                **he,
                "role_bindings": {r: list(ms) for r, ms in he["role_bindings"].items()},
                "metadata": dict(he["metadata"]),
            }
            for he in source
        ]

    def summary(self) -> dict[str, Any]:
        return {
            "sandbox_id": self._sandbox_id,
            "latest_tx_seq": self._latest_tx_seq,
            "node_count": self._graph.num_nodes(),
            "edge_count": self._graph.num_edges(),
            "hyperedge_count": len(self._hyperedges),
            "projections": sorted(self._by_projection.keys()),
            "has_containment_cycle": self.has_cycle(projection="containment"),
            "containment_cycle_edges": self.containment_cycle_edges(),
            "backend": "rustworkx" if HAS_RUSTWORKX else "python_fallback",
        }


class GraphIndexCache:
    """Thread-safe bounded LRU cache of RustworkxGraphIndex instances."""

    def __init__(self, *, max_entries: int = 32) -> None:
        self._lock = threading.RLock()
        self._max_entries = max(1, int(max_entries))
        self._cache: OrderedDict[tuple[Any, ...], RustworkxGraphIndex] = OrderedDict()

    def get_or_build(
        self,
        sandbox_id: str,
        snapshot: dict[str, Any],
        *,
        branch_id: str | None = None,
        revision_id: str | None = None,
        t: float | None = None,
    ) -> RustworkxGraphIndex:
        key = (
            str(sandbox_id),
            int(snapshot.get("latest_tx_seq") or 0),
            branch_id,
            revision_id,
            t,
        )
        with self._lock:
            existing = self._cache.get(key)
            if existing is not None:
                self._cache.move_to_end(key)
                return existing
            idx = RustworkxGraphIndex.from_snapshot(
                snapshot,
                branch_id=branch_id,
                revision_id=revision_id,
                t=t,
            )
            self._cache[key] = idx
            while len(self._cache) > self._max_entries:
                self._cache.popitem(last=False)
            return idx

    def invalidate(self, sandbox_id: str | None = None) -> int:
        with self._lock:
            if sandbox_id is None:
                count = len(self._cache)
                self._cache.clear()
                return count
            sid = str(sandbox_id)
            keys = [k for k in self._cache if k[0] == sid]
            for k in keys:
                self._cache.pop(k, None)
            return len(keys)
