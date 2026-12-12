"""Single write gateway CommandBus with dry-run rehearse, ACID commit, and SSE broadcast.

Zone A infrastructure adapter:
- Supports every canonical WorldSandbox V3 command including open registry registration
  (`register_*`), entity/capability/anchor/state/visual CRUD, relations/hyperedges/morphisms/
  bridges, events/read_events/claims/stances/redactions/scars, three-axis history
  (`fork_branch`, `merge_branch`, `create_revision`, `downgrade_to_plane`), spacetime/math/
  laws/collections/chapters, dual-track `mount_plugin` / `unmount_plugin`, and recursive `batch`.
- `rehearse()` projects candidate facts into an isolated in-memory snapshot copy and runs
  `EvaluatorPipeline` WITHOUT mutating SQLite, graph caches, plugin state, or SSE subscribers.
- `commit()` rehearses atomically, blocks on non-exempt errors unless `force_exempt=True`,
  appends all facts in a single SQLite transaction, refreshes the rustworkx graph cache,
  and publishes structured delta events through `SSEHub`.
"""

from __future__ import annotations

import copy
import math
import threading
import uuid
from typing import Any

from world_sandbox.kernel.epistemics import (
    check_builtin_semantic_invariants,
    collapse_modal_claims,
)
from world_sandbox.kernel.laws import RuleDiagnostic
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.runtime.evaluator_pipeline import EvaluatorPipeline
from world_sandbox.runtime.plugin_loader import (
    PluginBundle,
    PluginLoader,
    PluginSecurityError,
    TraitConflictError,
)
from world_sandbox.runtime.rustworkx_graph import GraphIndexCache, RustworkxGraphIndex
from world_sandbox.runtime.sqlite_store import (
    CANONICAL_REGISTRIES,
    SQLiteFactStore,
    extract_record_id,
    fold_fact_rows,
    normalize_kind,
)
from world_sandbox.runtime.sse_hub import SSEHub


class CommandError(ValueError):
    """Raised when a command payload is malformed or unsupported."""


_REGISTER_ALIASES: dict[str, str] = {
    "register_entity_type": "entity_types",
    "register_entity_types": "entity_types",
    "register_scale_ladder": "scale_ladders",
    "register_scale_ladders": "scale_ladders",
    "register_plane": "planes",
    "register_planes": "planes",
    "register_state_machine": "state_machines",
    "register_state_machines": "state_machines",
    "register_relation_contract": "relation_contracts",
    "register_relation_contracts": "relation_contracts",
    "register_math_structure": "math_structures",
    "register_math_structures": "math_structures",
    "register_ontological_mode": "ontological_modes",
    "register_ontological_modes": "ontological_modes",
    "register_explanatory_role": "explanatory_roles",
    "register_explanatory_roles": "explanatory_roles",
    "register_rule_profile": "rule_profiles",
    "register_rule_profiles": "rule_profiles",
    "register_visual_provider": "visual_providers",
    "register_visual_providers": "visual_providers",
}

_SIMPLE_KIND_COMMANDS: dict[str, tuple[str, str]] = {
    # command_type -> (canonical_kind, auto_id_field)
    "upsert_entity": ("entities", "entity_id"),
    "add_entity": ("entities", "entity_id"),
    "add_capability": ("capabilities", "capability_id"),
    "upsert_capability": ("capabilities", "capability_id"),
    "set_capability": ("capabilities", "capability_id"),
    "set_anchor": ("spatial_anchors", "anchor_id"),
    "add_anchor": ("spatial_anchors", "anchor_id"),
    "upsert_anchor": ("spatial_anchors", "anchor_id"),
    "set_state": ("states", "state_id"),
    "add_state": ("states", "state_id"),
    "upsert_state": ("states", "state_id"),
    "add_visual_binding": ("visual_bindings", "binding_id"),
    "set_visual_binding": ("visual_bindings", "binding_id"),
    "upsert_visual_binding": ("visual_bindings", "binding_id"),
    "add_edge": ("edges", "edge_id"),
    "upsert_edge": ("edges", "edge_id"),
    "add_hyperedge": ("hyperedges", "hyperedge_id"),
    "add_morphism": ("morphisms", "morphism_id"),
    "add_bridge": ("bridges", "bridge_id"),
    "add_event": ("events", "event_id"),
    "upsert_event": ("events", "event_id"),
    "add_scene": ("scenes", "scene_id"),
    "upsert_scene": ("scenes", "scene_id"),
    "add_claim": ("claims", "claim_id"),
    "add_stance": ("stances", "stance_id"),
    "add_redaction": ("redactions", "mask_id"),
    "add_scar": ("scars", "scar_id"),
    "set_temporal_regime": ("temporal_regimes", "domain_id"),
    "set_order_structure": ("order_structures", "order_id"),
    "add_scale_frame": ("scale_frames", "frame_id"),
    "add_manifold": ("manifolds", "manifold_id"),
    "add_proper_time_step": ("proper_time_steps", "step_id"),
    "add_lineage": ("lineages", "lineage_id"),
    "add_symbolic_collection": ("symbolic_collections", "collection_id"),
    "add_derived_domain": ("derived_domains", "domain_id"),
    "add_law_binding": ("law_bindings", "law_binding_id"),
    "add_math_structure": ("math_structures", "structure_id"),
    "add_relation_contract": ("relation_contracts", "contract_id"),
    "upsert_chapter": ("chapters", "chapter_id"),
    "upsert_narrative_arc": ("narrative_arcs", "arc_id"),
    "add_narrative_arc": ("narrative_arcs", "arc_id"),
    "add_scene_transition": ("scene_transitions", "transition_id"),
    "upsert_scene_transition": ("scene_transitions", "transition_id"),
    "add_extension": ("extensions", "id"),
}



def _validate_source_span(payload: dict[str, Any], chapters_by_id: dict[str, dict[str, Any]]) -> None:
    """Validate optional structured SourceSpan([char_start, char_end)) against chapter text."""
    spans: list[dict[str, Any]] = []
    for container in (payload, payload.get("attrs"), payload.get("metadata")):
        if isinstance(container, dict) and isinstance(container.get("source_span"), dict):
            spans.append(container["source_span"])
    for sp in spans:
        ch_id = str(sp.get("chapter_id") or "")
        if not ch_id:
            raise CommandError("source_span requires non-blank 'chapter_id'")
        if sp.get("char_start") is None or sp.get("char_end") is None:
            raise CommandError("source_span requires integer 'char_start' and 'char_end'")
        try:
            start = int(sp["char_start"])
            end = int(sp["char_end"])
        except (TypeError, ValueError) as exc:
            raise CommandError(f"source_span offsets must be integers: {exc}") from exc
        if start < 0 or end <= start:
            raise CommandError(f"source_span requires 0 <= char_start < char_end, got [{start}, {end})")
        ch = chapters_by_id.get(ch_id)
        if ch is not None and isinstance(ch.get("content"), str):
            content = ch["content"]
            if end > len(content):
                raise CommandError(
                    f"source_span [{start}, {end}) exceeds chapter '{ch_id}' length {len(content)}"
                )
            quote = sp.get("quote")
            if isinstance(quote, str) and quote and content[start:end] != quote:
                raise CommandError(
                    f"source_span quote mismatch for chapter '{ch_id}' at [{start}, {end})"
                )


def _extract_cmd_type_and_payload(cmd: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    if not isinstance(cmd, dict):
        raise CommandError(f"Command must be a dict, got {type(cmd).__name__}")
    ctype = str(cmd.get("type") or cmd.get("command_type") or cmd.get("command") or "").strip()
    if not ctype:
        raise CommandError(
            "Command dict must include 'command_type' (e.g. {'command_type': 'add_entity', 'payload': {'entity_id': 'e1', 'name': 'Alice'}}). "
            "Call sandbox_describe_commands or GET /api/schema/commands to inspect valid command schemas."
        )
    if "payload" in cmd and isinstance(cmd["payload"], dict):
        payload = copy.deepcopy(cmd["payload"])
    else:
        payload = {
            k: copy.deepcopy(v)
            for k, v in cmd.items()
            if k not in ("type", "command_type", "command")
        }
    return ctype, payload


_MAX_BATCH_DEPTH: int = 32
_MAX_PAYLOAD_DEPTH: int = 64


def _assert_finite_payload(
    obj: Any,
    path: str = "payload",
    *,
    _depth: int = 0,
    max_depth: int = _MAX_PAYLOAD_DEPTH,
) -> None:
    """Recursively reject NaN / Infinity floats in command payloads."""
    if _depth > max_depth:
        raise CommandError(
            f"Command payload exceeded maximum nesting depth ({max_depth}) at '{path}'"
        )
    if isinstance(obj, float):
        if not math.isfinite(obj):
            raise CommandError(
                f"Command payload contains non-finite float ({obj!r}) at '{path}'"
            )
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if isinstance(k, float) and not math.isfinite(k):
                raise CommandError(
                    f"Command payload contains non-finite float key ({k!r}) at '{path}'"
                )
            _assert_finite_payload(v, f"{path}.{k}", _depth=_depth + 1, max_depth=max_depth)
    elif isinstance(obj, (list, tuple, set, frozenset)):
        for i, item in enumerate(obj):
            _assert_finite_payload(item, f"{path}[{i}]", _depth=_depth + 1, max_depth=max_depth)


def _require_non_blank_id(val: Any, label: str) -> str:
    """Ensure a record/context identifier is not empty or whitespace-only."""
    if val is None or not str(val).strip():
        raise CommandError(f"{label} must not be empty or whitespace-only")
    return str(val)


def _flatten_commands(
    commands: list[dict[str, Any]] | dict[str, Any],
    *,
    _depth: int = 0,
    max_depth: int = _MAX_BATCH_DEPTH,
) -> list[tuple[str, dict[str, Any]]]:
    if _depth > max_depth:
        raise CommandError(
            f"Nested batch commands exceeded maximum depth ({max_depth})"
        )
    items = [commands] if isinstance(commands, dict) else list(commands)
    out: list[tuple[str, dict[str, Any]]] = []
    for raw in items:
        ctype, payload = _extract_cmd_type_and_payload(raw)
        if ctype == "batch":
            sub = payload.get("commands")
            if not isinstance(sub, list):
                raise CommandError("batch command requires a 'commands' list")
            out.extend(_flatten_commands(sub, _depth=_depth + 1, max_depth=max_depth))
        else:
            out.append((ctype, payload))
    return out


class CommandBus:
    """Single write gateway coordinating SQLiteFactStore, GraphIndex, Plugins, Evaluators, and SSE."""

    def __init__(
        self,
        store: SQLiteFactStore,
        *,
        plugin_loader: PluginLoader | None = None,
        evaluator_pipeline: EvaluatorPipeline | None = None,
        sse_hub: SSEHub | None = None,
        graph_cache: GraphIndexCache | None = None,
    ) -> None:
        self.store = store
        self.plugin_loader = plugin_loader if plugin_loader is not None else PluginLoader()
        self.evaluator_pipeline = (
            evaluator_pipeline
            if evaluator_pipeline is not None
            else EvaluatorPipeline(plugin_loader=self.plugin_loader)
        )
        self.sse_hub = sse_hub if sse_hub is not None else SSEHub()
        self.graph_cache = graph_cache if graph_cache is not None else GraphIndexCache()
        self._lock = threading.RLock()

    def create_sandbox(
        self,
        sandbox_id: str,
        title: str = "",
        description: str = "",
        metadata: dict[str, Any] | None = None,
        *,
        exist_ok: bool = False,
    ) -> dict[str, Any]:
        with self._lock:
            already_exists = self.store.get_sandbox(sandbox_id) is not None
            meta = self.store.create_sandbox(
                sandbox_id,
                title=title,
                description=description,
                metadata=metadata,
                exist_ok=exist_ok,
            )
            if already_exists and exist_ok and (metadata is not None or title or description):
                meta = self.store.update_sandbox_metadata(
                    sandbox_id,
                    title=title if title else None,
                    description=description if description else None,
                    metadata=metadata,
                )
            self.sse_hub.publish(
                sandbox_id,
                "sandbox_created",
                {
                    "sandbox_id": meta["sandbox_id"],
                    "title": meta["title"],
                    "description": meta["description"],
                },
            )
            return meta

    def get_graph(
        self,
        sandbox_id: str,
        *,
        branch_id: str | None = None,
        revision_id: str | None = None,
        t: float | None = None,
    ) -> RustworkxGraphIndex:
        snap = self.store.snapshot(
            sandbox_id,
            active_plugin_ids=self._active_plugin_ids_or_none(sandbox_id),
        )
        return self.graph_cache.get_or_build(
            sandbox_id,
            snap,
            branch_id=branch_id,
            revision_id=revision_id,
            t=t,
        )

    def _active_plugin_ids_or_none(self, sandbox_id: str | None = None) -> set[str] | None:
        try:
            active = self.plugin_loader.active_plugin_ids(sandbox_id=sandbox_id)
        except TypeError:
            active = self.plugin_loader.active_plugin_ids()
        return active if active else None

    # ------------------------------------------------------------------
    # Command -> Candidate Fact Compilation
    # ------------------------------------------------------------------

    def _compile_commands(
        self,
        sandbox_id: str,
        commands: list[dict[str, Any]] | dict[str, Any],
        *,
        default_branch_id: str,
        default_revision_id: str,
        base_rows: list[dict[str, Any]],
        base_snapshot: dict[str, Any],
        compile_meta: dict[str, Any] | None = None,
        allow_trusted: bool = True,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[RuleDiagnostic]]:
        """Compile commands into candidate fact rows + deferred plugin actions + preflight diags.

        Does NOT mutate SQLite or PluginLoader state (safe for rehearse).
        """
        flat_cmds = _flatten_commands(commands)
        candidate_facts: list[dict[str, Any]] = []
        plugin_actions: list[dict[str, Any]] = []
        preflight_diags: list[RuleDiagnostic] = []

        # Track in-batch law_bindings, plugins, and revision IDs for accurate dedup & conflict checks
        projected_law_bindings: list[dict[str, Any]] = copy.deepcopy(
            base_snapshot.get("law_bindings", [])
        )
        staged_bundles: list[PluginBundle] = list(self.plugin_loader.list_plugins(sandbox_id=sandbox_id))
        staged_revision_ids: set[str] = {
            str(r.get("revision_id"))
            for r in base_snapshot.get("revisions", [])
            if isinstance(r, dict) and r.get("revision_id")
        }

        def _make_fact(
            kind: str,
            record: dict[str, Any],
            *,
            record_id: str | None = None,
            branch_id: str | None = None,
            revision_id: str | None = None,
            plane_id: str | None = None,
            valid_from: float | None = None,
            valid_to: float | None = None,
            plugin_id: str | None = None,
            plugin_semver: str | None = None,
            schema_version: str | None = None,
            tombstone: bool = False,
        ) -> dict[str, Any]:
            ckind = normalize_kind(kind)
            rec_copy = copy.deepcopy(record)
            bid = _require_non_blank_id(
                branch_id if branch_id is not None else (rec_copy.get("branch_id") or default_branch_id),
                f"branch_id for '{ckind}'",
            )
            rev = _require_non_blank_id(
                revision_id if revision_id is not None else (rec_copy.get("revision_id") or default_revision_id),
                f"revision_id for '{ckind}'",
            )
            plane = str(plane_id or rec_copy.get("plane_id") or "objective")
            rid = _require_non_blank_id(
                record_id if record_id is not None else extract_record_id(ckind, rec_copy),
                f"record_id for '{ckind}'",
            )
            vf = valid_from if valid_from is not None else rec_copy.get("valid_from")
            vt = valid_to if valid_to is not None else rec_copy.get("valid_to")
            return {
                "kind": ckind,
                "record": rec_copy,
                "fact": rec_copy,
                "record_id": rid,
                "branch_id": bid,
                "revision_id": rev,
                "plane_id": plane,
                "valid_from": float(vf) if vf is not None else None,
                "valid_to": float(vt) if vt is not None else None,
                "plugin_id": plugin_id if plugin_id is not None else rec_copy.get("plugin_id"),
                "plugin_semver": (
                    plugin_semver if plugin_semver is not None else rec_copy.get("plugin_semver")
                ),
                "schema_version": str(schema_version or rec_copy.get("schema_version") or "1.0.0"),
                "tombstone": bool(tombstone),
            }

        chapters_by_id: dict[str, dict[str, Any]] = {
            str(ch.get("chapter_id") or ""): ch
            for ch in (base_snapshot.get("chapters") or [])
            if isinstance(ch, dict) and ch.get("chapter_id")
        }
        for ctype, payload in flat_cmds:
            _assert_finite_payload(payload, path=f"{ctype}.payload")
            if ctype == "upsert_chapter" and payload.get("chapter_id"):
                chapters_by_id[str(payload["chapter_id"])] = payload
            _validate_source_span(payload, chapters_by_id)

            # 1. Dynamic register_* commands for all 10 open registries
            if ctype in _REGISTER_ALIASES or ctype.startswith("register_"):
                if ctype in ("register_entry", "register_registry", "register_registry_entry"):
                    reg_name = str(payload.get("registry_name") or payload.get("registry") or "").strip()
                elif ctype in _REGISTER_ALIASES:
                    reg_name = _REGISTER_ALIASES[ctype]
                else:
                    suffix = ctype[len("register_"):]
                    reg_name = suffix if suffix in CANONICAL_REGISTRIES else f"{suffix}s"
                if not reg_name:
                    raise CommandError(f"Cannot resolve registry name for command '{ctype}'")

                entry_key = None
                for _kname in (
                    "key",
                    "contract_id",
                    "structure_id",
                    "machine_id",
                    "profile_id",
                    "rule_profile_id",
                    "provider_id",
                    "plane_id",
                    "entity_type",
                    "name",
                    "id",
                ):
                    if _kname in payload and payload[_kname] is not None:
                        entry_key = payload[_kname]
                        break
                if entry_key is None:
                    entry_key = f"reg_{uuid.uuid4().hex[:10]}"
                else:
                    entry_key = _require_non_blank_id(entry_key, f"Registry entry key for '{ctype}'")
                spec = payload.get("spec") if isinstance(payload.get("spec"), dict) else copy.deepcopy(payload)
                reg_rec = {"registry_name": reg_name, "key": str(entry_key), "spec": spec}
                candidate_facts.append(
                    _make_fact(
                        f"registry:{reg_name}",
                        reg_rec,
                        record_id=str(entry_key),
                        plugin_id=payload.get("plugin_id"),
                        plugin_semver=payload.get("plugin_semver"),
                        schema_version=payload.get("schema_version"),
                    )
                )
                if reg_name == "relation_contracts":
                    rc = copy.deepcopy(spec)
                    rc.setdefault("contract_id", str(entry_key))
                    candidate_facts.append(_make_fact("relation_contracts", rc, record_id=str(entry_key)))
                elif reg_name == "math_structures":
                    ms = copy.deepcopy(spec)
                    ms.setdefault("structure_id", str(entry_key))
                    candidate_facts.append(_make_fact("math_structures", ms, record_id=str(entry_key)))
                continue

            # 2. Simple collection upserts
            if ctype in _SIMPLE_KIND_COMMANDS:
                ckind, id_field = _SIMPLE_KIND_COMMANDS[ctype]
                rec = copy.deepcopy(payload)
                if id_field in rec and rec[id_field] is not None:
                    _require_non_blank_id(rec[id_field], f"Command '{ctype}' field '{id_field}'")
                else:
                    rec[id_field] = f"{id_field}_{uuid.uuid4().hex[:10]}"
                rec.setdefault("branch_id", default_branch_id)
                rec.setdefault("revision_id", default_revision_id)
                if ckind in ("entities", "spatial_anchors", "states", "edges", "events", "claims"):
                    rec.setdefault("plane_id", "objective")
                fact = _make_fact(
                    ckind,
                    rec,
                    record_id=str(rec[id_field]),
                    plugin_id=rec.get("plugin_id"),
                    plugin_semver=rec.get("plugin_semver"),
                    schema_version=rec.get("schema_version"),
                )
                candidate_facts.append(fact)
                if ckind == "law_bindings":
                    projected_law_bindings.append(rec)
                continue

            # 3. Delete / retire / tombstone commands (append-only, NEVER physical delete!)
            if ctype in (
                "delete_entity",
                "remove_entity",
                "delete_edge",
                "delete_fact",
                "delete_anchor",
                "retire_anchor",
                "retire_record",
            ):
                if ctype in ("delete_entity", "remove_entity"):
                    dkind = "entities"
                    did = str(payload.get("entity_id") or payload.get("handle_id") or payload.get("id") or "")
                elif ctype == "delete_edge":
                    dkind = "edges"
                    did = str(payload.get("edge_id") or payload.get("id") or "")
                elif ctype in ("delete_anchor", "retire_anchor"):
                    dkind = "spatial_anchors"
                    did = str(payload.get("anchor_id") or payload.get("record_id") or payload.get("id") or "")
                else:
                    dkind = normalize_kind(str(payload.get("kind") or ""))
                    did = str(payload.get("record_id") or payload.get("id") or "")
                if not dkind or not did.strip():
                    raise CommandError(f"Command '{ctype}' requires non-blank target record identifier")
                candidate_facts.append(
                    _make_fact(
                        dkind,
                        {"record_id": did, "deleted_reason": payload.get("reason", "")},
                        record_id=did,
                        branch_id=payload.get("branch_id"),
                        revision_id=payload.get("revision_id"),
                        tombstone=True,
                    )
                )
                continue

            # 4. ObservationReadEvent (optionally triggering a new WorldRevision)
            if ctype == "add_read_event":
                rec = copy.deepcopy(payload)
                if "read_id" in rec and rec["read_id"] is not None:
                    _require_non_blank_id(rec["read_id"], "add_read_event field 'read_id'")
                else:
                    rec["read_id"] = f"read_{uuid.uuid4().hex[:10]}"
                rec.setdefault("branch_id", default_branch_id)
                rec.setdefault("revision_id", default_revision_id)
                candidate_facts.append(_make_fact("read_events", rec, record_id=str(rec["read_id"])))
                trig_rev = rec.get("triggers_revision_id")
                if trig_rev:
                    trig_rev_str = str(trig_rev)
                    if trig_rev_str not in staged_revision_ids:
                        staged_revision_ids.add(trig_rev_str)
                        rev_rec = {
                            "revision_id": trig_rev_str,
                            "parent_revision_id": rec.get("revision_id", default_revision_id),
                            "at_time": rec.get("at_time"),
                            "triggered_by_event_id": rec["read_id"],
                            "label": str(payload.get("revision_label") or f"Triggered by {rec['read_id']}"),
                            "branch_id": rec["branch_id"],
                            "metadata": {"source": "observation_read_event"},
                        }
                        candidate_facts.append(
                            _make_fact(
                                "revisions",
                                rev_rec,
                                record_id=trig_rev_str,
                                branch_id=rec["branch_id"],
                                revision_id=trig_rev_str,
                            )
                        )
                continue

            # 5. WorldBranch fork
            if ctype == "fork_branch":
                if "branch_id" in payload and payload["branch_id"] is not None:
                    new_bid = _require_non_blank_id(payload["branch_id"], "fork_branch field 'branch_id'")
                else:
                    new_bid = f"branch_{uuid.uuid4().hex[:8]}"
                parent_bid = str(payload.get("parent_branch_id") or default_branch_id)
                fork_at = payload.get("fork_at_time")
                br_rec = {
                    "branch_id": new_bid,
                    "label": str(payload.get("label") or new_bid),
                    "parent_branch_id": parent_bid,
                    "fork_at_time": float(fork_at) if fork_at is not None else None,
                    "merge_target_branch_id": None,
                    "merge_at_time": None,
                    "merge_policy": None,
                    "metadata": copy.deepcopy(payload.get("metadata") or {}),
                }
                candidate_facts.append(
                    _make_fact("branches", br_rec, record_id=new_bid, branch_id=new_bid)
                )
                if payload.get("copy_state", False):
                    # Copy active records from parent branch up to fork_at_time onto new branch
                    for row in base_rows:
                        if row.get("tombstone") or row.get("branch_id") != parent_bid:
                            continue
                        if row.get("kind") in ("branches", "plugins"):
                            continue
                        if fork_at is not None and row.get("valid_from") is not None:
                            if float(row["valid_from"]) > float(fork_at):
                                continue
                        cloned = copy.deepcopy(row["fact"])
                        cloned["branch_id"] = new_bid
                        candidate_facts.append(
                            _make_fact(
                                row["kind"],
                                cloned,
                                record_id=row["record_id"],
                                branch_id=new_bid,
                                revision_id=row["revision_id"],
                                plane_id=row["plane_id"],
                                valid_from=row["valid_from"],
                                valid_to=row["valid_to"],
                                plugin_id=row["plugin_id"],
                                plugin_semver=row["plugin_semver"],
                                schema_version=row["schema_version"],
                            )
                        )
                continue

            # 6. WorldBranch merge (select_winner | overwrite | paraconsistent_union | braided_layers)
            if ctype == "merge_branch":
                src_bid = str(payload.get("source_branch_id") or payload.get("branch_id") or "")
                tgt_bid = str(
                    payload.get("merge_target_branch_id")
                    or payload.get("target_branch_id")
                    or "main"
                )
                policy = str(payload.get("merge_policy") or "select_winner")
                merge_at = payload.get("merge_at_time")
                if not src_bid.strip():
                    raise CommandError("merge_branch requires non-blank 'source_branch_id' or 'branch_id'")
                if not tgt_bid.strip():
                    raise CommandError("merge_branch requires non-blank target branch id")

                prev_br = next(
                    (b for b in base_snapshot.get("branches", []) if b.get("branch_id") == src_bid),
                    {"branch_id": src_bid, "label": src_bid, "parent_branch_id": tgt_bid},
                )
                merged_br = copy.deepcopy(prev_br)
                merged_br["merge_target_branch_id"] = tgt_bid
                merged_br["merge_at_time"] = float(merge_at) if merge_at is not None else None
                merged_br["merge_policy"] = policy
                merged_br.setdefault("metadata", {})
                merged_br["metadata"]["merged_into"] = tgt_bid
                candidate_facts.append(
                    _make_fact("branches", merged_br, record_id=src_bid, branch_id=src_bid)
                )

                # Optionally materialize merged facts onto target branch per merge_policy
                if payload.get("materialize_merge", True):
                    # Fold latest active facts per branch
                    src_active: dict[tuple[str, str, str], dict[str, Any]] = {}
                    tgt_active: dict[tuple[str, str, str], dict[str, Any]] = {}
                    for r in base_rows:
                        k3 = (r["kind"], r["record_id"], r["revision_id"])
                        if r["branch_id"] == src_bid:
                            if r["tombstone"]:
                                src_active.pop(k3, None)
                            else:
                                src_active[k3] = r
                        elif r["branch_id"] == tgt_bid:
                            if r["tombstone"]:
                                tgt_active.pop(k3, None)
                            else:
                                tgt_active[k3] = r

                    winner_branch = str(payload.get("winner_branch_id") or tgt_bid)
                    for k3, srow in src_active.items():
                        if srow["kind"] in ("branches", "plugins"):
                            continue
                        trow = tgt_active.get(k3)
                        if trow is None:
                            cloned = copy.deepcopy(srow["fact"])
                            cloned["branch_id"] = tgt_bid
                            candidate_facts.append(
                                _make_fact(
                                    srow["kind"],
                                    cloned,
                                    record_id=srow["record_id"],
                                    branch_id=tgt_bid,
                                    revision_id=srow["revision_id"],
                                    plane_id=srow["plane_id"],
                                )
                            )
                        elif srow["fact"] != trow["fact"]:
                            if policy == "overwrite" or (
                                policy == "select_winner" and winner_branch == src_bid
                            ):
                                cloned = copy.deepcopy(srow["fact"])
                                cloned["branch_id"] = tgt_bid
                                candidate_facts.append(
                                    _make_fact(
                                        srow["kind"],
                                        cloned,
                                        record_id=srow["record_id"],
                                        branch_id=tgt_bid,
                                        revision_id=srow["revision_id"],
                                        plane_id=srow["plane_id"],
                                    )
                                )
                            elif policy in ("paraconsistent_union", "braided_layers"):
                                # Keep BOTH histories intact via distinct merged record ID and
                                # unified non-conflicting modality to prevent BELNAP_TRUTH_CONFLICT
                                cloned = copy.deepcopy(srow["fact"])
                                cloned["branch_id"] = tgt_bid
                                cloned["modality"] = "paraconsistent_both"
                                meta = dict(cloned.get("metadata") or {})
                                meta["merged_from_branch"] = src_bid
                                meta["merge_policy"] = policy
                                cloned["metadata"] = meta
                                new_rid = f"{srow['record_id']}__from_{src_bid}"
                                if srow["kind"] == "claims" and "claim_id" in cloned:
                                    cloned["claim_id"] = new_rid
                                candidate_facts.append(
                                    _make_fact(
                                        srow["kind"],
                                        cloned,
                                        record_id=new_rid,
                                        branch_id=tgt_bid,
                                        revision_id=srow["revision_id"],
                                        plane_id=srow["plane_id"],
                                        valid_from=srow.get("valid_from"),
                                        valid_to=srow.get("valid_to"),
                                        plugin_id=srow.get("plugin_id"),
                                        plugin_semver=srow.get("plugin_semver"),
                                        schema_version=srow.get("schema_version"),
                                    )
                                )
                                if trow["fact"].get("modality") != "paraconsistent_both":
                                    tgt_updated = copy.deepcopy(trow["fact"])
                                    tgt_updated["branch_id"] = tgt_bid
                                    tgt_updated["modality"] = "paraconsistent_both"
                                    tmeta = dict(tgt_updated.get("metadata") or {})
                                    tmeta["coexists_with_branch"] = src_bid
                                    tmeta["merge_policy"] = policy
                                    tgt_updated["metadata"] = tmeta
                                    candidate_facts.append(
                                        _make_fact(
                                            trow["kind"],
                                            tgt_updated,
                                            record_id=trow["record_id"],
                                            branch_id=tgt_bid,
                                            revision_id=trow["revision_id"],
                                            plane_id=trow["plane_id"],
                                            valid_from=trow.get("valid_from"),
                                            valid_to=trow.get("valid_to"),
                                            plugin_id=trow.get("plugin_id"),
                                            plugin_semver=trow.get("plugin_semver"),
                                            schema_version=trow.get("schema_version"),
                                        )
                                    )
                continue

            # 7. WorldRevision creation (retroactive overwrite layer)
            if ctype == "create_revision":
                if "revision_id" in payload and payload["revision_id"] is not None:
                    new_rev = _require_non_blank_id(payload["revision_id"], "create_revision field 'revision_id'")
                else:
                    new_rev = f"rev_{uuid.uuid4().hex[:8]}"
                bid = str(payload.get("branch_id") or default_branch_id)
                parent_rev = payload.get("parent_revision_id", default_revision_id)
                rev_rec = {
                    "revision_id": new_rev,
                    "parent_revision_id": str(parent_rev) if parent_rev is not None else None,
                    "at_time": float(payload["at_time"]) if payload.get("at_time") is not None else None,
                    "triggered_by_event_id": payload.get("triggered_by_event_id"),
                    "label": str(payload.get("label") or new_rev),
                    "branch_id": bid,
                    "metadata": copy.deepcopy(payload.get("metadata") or {}),
                }
                staged_revision_ids.add(new_rev)
                candidate_facts.append(
                    _make_fact(
                        "revisions",
                        rev_rec,
                        record_id=new_rev,
                        branch_id=bid,
                        revision_id=new_rev,
                    )
                )
                clone_src = payload.get("clone_from_revision_id")
                if clone_src is None and payload.get("clone_parent", False):
                    clone_src = parent_rev
                if clone_src:
                    for r in base_rows:
                        if r.get("tombstone"):
                            continue
                        if r.get("branch_id") != bid or r.get("revision_id") != str(clone_src):
                            continue
                        if r.get("kind") in ("revisions", "branches", "plugins"):
                            continue
                        cloned = copy.deepcopy(r["fact"])
                        cloned["revision_id"] = new_rev
                        candidate_facts.append(
                            _make_fact(
                                r["kind"],
                                cloned,
                                record_id=r["record_id"],
                                branch_id=bid,
                                revision_id=new_rev,
                                plane_id=r["plane_id"],
                                valid_from=r["valid_from"],
                                valid_to=r["valid_to"],
                                plugin_id=r["plugin_id"],
                                plugin_semver=r["plugin_semver"],
                                schema_version=r["schema_version"],
                            )
                        )
                continue

            # 8. Downgrade entity / claim / event to another plane_id
            if ctype == "downgrade_to_plane":
                target_plane = str(payload.get("target_plane_id") or payload.get("plane_id") or "")
                if not target_plane.strip():
                    raise CommandError("downgrade_to_plane requires 'target_plane_id' or 'plane_id'")
                bid = str(payload.get("branch_id") or default_branch_id)
                rev = str(payload.get("revision_id") or default_revision_id)

                target_kind = payload.get("target_kind") or payload.get("kind")
                target_id = (
                    payload.get("record_id")
                    or payload.get("target_id")
                    or payload.get("entity_id")
                    or payload.get("claim_id")
                    or payload.get("event_id")
                    or payload.get("edge_id")
                )
                if target_id is None or not str(target_id).strip():
                    raise CommandError("downgrade_to_plane requires a non-blank target record identifier")
                target_id_str = str(target_id)

                if target_kind:
                    search_kinds = [normalize_kind(str(target_kind))]
                elif "claim_id" in payload:
                    search_kinds = ["claims"]
                elif "event_id" in payload:
                    search_kinds = ["events"]
                elif "edge_id" in payload:
                    search_kinds = ["edges"]
                else:
                    search_kinds = ["entities", "claims", "events", "edges", "states", "spatial_anchors"]

                found_row: dict[str, Any] | None = None
                for row in reversed(base_rows):
                    if row.get("tombstone"):
                        continue
                    if row["kind"] in search_kinds and row["record_id"] == target_id_str:
                        if row["branch_id"] == bid and row["revision_id"] == rev:
                            found_row = row
                            break
                if found_row is None:
                    # Also search candidate_facts emitted earlier in the same batch
                    for cf in reversed(candidate_facts):
                        if cf.get("tombstone"):
                            continue
                        if cf["kind"] in search_kinds and cf["record_id"] == target_id_str:
                            if cf["branch_id"] == bid and cf["revision_id"] == rev:
                                found_row = cf
                                break
                if found_row is None:
                    raise CommandError(
                        f"downgrade_to_plane could not find record '{target_id_str}' in {search_kinds}"
                    )

                # Compute causal ripple impact without mutating graph cache
                ripple_snap = base_snapshot
                if candidate_facts:
                    tmp_rows = list(base_rows)
                    tmp_seq = int(base_snapshot.get("latest_tx_seq", 0))
                    for cf in candidate_facts:
                        tmp_seq += 1
                        rcopy = dict(cf)
                        rcopy["tx_seq"] = tmp_seq
                        tmp_rows.append(rcopy)
                    ripple_snap = fold_fact_rows(
                        {
                            "sandbox_id": base_snapshot.get("sandbox_id", sandbox_id),
                            "title": base_snapshot.get("title", ""),
                            "description": base_snapshot.get("description", ""),
                            "metadata": base_snapshot.get("metadata", {}),
                        },
                        tmp_rows,
                        active_plugin_ids=self._active_plugin_ids_or_none(sandbox_id),
                    )
                ripple_graph = RustworkxGraphIndex.from_snapshot(
                    ripple_snap,
                    branch_id=bid,
                    revision_id=rev,
                )
                ripple_max_hops = int(payload.get("max_hops") if payload.get("max_hops") is not None else 6)
                ripple_kwargs: dict[str, Any] = {"max_hops": ripple_max_hops}
                if payload.get("projections"):
                    ripple_kwargs["projections"] = tuple(str(pr) for pr in payload["projections"])
                ripple_res = ripple_graph.causal_ripple(target_id_str, **ripple_kwargs)
                ripple_affected = list(ripple_res.get("affected_ids") or [])
                if compile_meta is not None:
                    agg_affected = compile_meta.setdefault("affected_ids", [])
                    for aid in ripple_affected:
                        if aid not in agg_affected:
                            agg_affected.append(aid)

                dg_observer_id = str(payload.get("observer_id") or "").strip() or None
                updated = copy.deepcopy(found_row["fact"])
                prev_plane = str(updated.get("plane_id") or found_row.get("plane_id") or "objective")
                updated["plane_id"] = target_plane
                if dg_observer_id is not None:
                    updated["observer_id"] = dg_observer_id
                meta_bucket = updated.setdefault("metadata", {}) if "metadata" in updated else updated.setdefault("attrs", {})
                if isinstance(meta_bucket, dict):
                    history = list(meta_bucket.get("plane_transitions") or [])
                    history.append(
                        {
                            "from_plane": prev_plane,
                            "to_plane": target_plane,
                            "observer_id": dg_observer_id,
                            "reason": str(payload.get("reason") or "downgrade_to_plane"),
                            "affected_ids": ripple_affected,
                        }
                    )
                    meta_bucket["plane_transitions"] = history

                candidate_facts.append(
                    _make_fact(
                        found_row["kind"],
                        updated,
                        record_id=target_id_str,
                        branch_id=bid,
                        revision_id=rev,
                        plane_id=target_plane,
                        valid_from=found_row.get("valid_from"),
                        valid_to=found_row.get("valid_to"),
                        plugin_id=found_row.get("plugin_id"),
                        plugin_semver=found_row.get("plugin_semver"),
                        schema_version=found_row.get("schema_version"),
                    )
                )

                # Optionally cascade plane downgrade to related states/anchors/claims/edges
                cascade_related = bool(payload.get("cascade_related", False))
                explicit_related = {str(x) for x in (payload.get("related_record_ids") or []) if x}
                if cascade_related or explicit_related:
                    latest_by_key: dict[tuple[str, str], dict[str, Any]] = {}
                    for r in base_rows:
                        if r["branch_id"] == bid and r["revision_id"] == rev:
                            latest_by_key[(r["kind"], r["record_id"])] = r
                    for (rk, r_id), r_row in latest_by_key.items():
                        if r_row.get("tombstone") or r_id == target_id_str:
                            continue
                        if rk not in ("states", "spatial_anchors", "claims", "edges"):
                            continue
                        rfact = r_row.get("fact") or {}
                        rmeta = rfact.get("metadata") if isinstance(rfact.get("metadata"), dict) else {}
                        linked = (
                            r_id in explicit_related
                            or str(rfact.get("source_event_id") or rmeta.get("source_event_id") or "") == target_id_str
                        )
                        if not linked:
                            continue
                        c_upd = copy.deepcopy(rfact)
                        c_upd["plane_id"] = target_plane
                        if dg_observer_id is not None:
                            c_upd["observer_id"] = dg_observer_id
                        candidate_facts.append(
                            _make_fact(
                                rk,
                                c_upd,
                                record_id=r_id,
                                branch_id=bid,
                                revision_id=rev,
                                plane_id=target_plane,
                                valid_from=r_row.get("valid_from"),
                                valid_to=r_row.get("valid_to"),
                            )
                        )
                continue

            # 9. Mount plugin (dual-track + Trait conflict verification in rehearse!)
            if ctype == "mount_plugin":
                effective_allow_trusted = (
                    bool(allow_trusted)
                    and (payload.get("allow_trusted", True) is not False)
                    and not (compile_meta is not None and compile_meta.get("allow_trusted") is False)
                )
                trusted = bool(payload.get("trusted", False))
                if trusted and not effective_allow_trusted:
                    raise PluginSecurityError(
                        "Trusted Python SPI plugins (trusted=True) are prohibited when allow_trusted=False"
                    )
                source = payload.get("bundle") or payload.get("plugin") or payload.get("source") or payload.get("manifest") or payload
                if isinstance(source, PluginBundle):
                    bundle = source
                elif trusted:
                    bundle = self.plugin_loader.load_trusted_python(
                        source,
                        trusted=True,
                        allowed_roots=payload.get("allowed_roots"),
                    )
                else:
                    if isinstance(source, dict) and "plugin_id" not in source and "manifest" in payload:
                        source = payload["manifest"]
                    bundle = self.plugin_loader.load_declarative(
                        source,
                        allowed_roots=payload.get("allowed_roots"),
                    )

                conflicts = self.plugin_loader.detect_trait_conflicts(
                    bundle,
                    law_bindings=projected_law_bindings,
                    existing_bundles=staged_bundles,
                    sandbox_id=sandbox_id,
                )
                if conflicts:
                    for err in conflicts:
                        preflight_diags.append(
                            RuleDiagnostic(
                                code="TRAIT_CONFLICT",
                                severity="error",
                                message=err.reason,
                                entity_ids=[err.plugin_a, err.plugin_b],
                                rule_id="plugin_trait_negotiation",
                                receipt_status="counterexample",
                            )
                        )
                staged_bundles = [b for b in staged_bundles if b.plugin_id != bundle.plugin_id]
                staged_bundles.append(bundle)
                manifest = bundle.to_manifest_dict()
                candidate_facts.append(
                    _make_fact(
                        "plugins",
                        manifest,
                        record_id=bundle.plugin_id,
                        plugin_id=bundle.plugin_id,
                        plugin_semver=bundle.plugin_semver,
                        schema_version=bundle.schema_version,
                    )
                )
                # Slot 1: merge bundle.schemas_and_registries into this sandbox's registries
                if isinstance(bundle.schemas_and_registries, dict):
                    for raw_reg_name, entries in bundle.schemas_and_registries.items():
                        reg_name = str(raw_reg_name).strip()
                        if not reg_name or not isinstance(entries, dict):
                            continue
                        for entry_key, entry_spec in entries.items():
                            ek = str(entry_key).strip()
                            if not ek:
                                continue
                            spec = (
                                copy.deepcopy(entry_spec)
                                if isinstance(entry_spec, dict)
                                else {"value": copy.deepcopy(entry_spec)}
                            )
                            reg_rec = {"registry_name": reg_name, "key": ek, "spec": spec}
                            candidate_facts.append(
                                _make_fact(
                                    f"registry:{reg_name}",
                                    reg_rec,
                                    record_id=ek,
                                    plugin_id=bundle.plugin_id,
                                    plugin_semver=bundle.plugin_semver,
                                    schema_version=bundle.schema_version,
                                )
                            )
                            if reg_name == "relation_contracts":
                                rc = copy.deepcopy(spec)
                                rc.setdefault("contract_id", ek)
                                candidate_facts.append(
                                    _make_fact(
                                        "relation_contracts",
                                        rc,
                                        record_id=ek,
                                        plugin_id=bundle.plugin_id,
                                        plugin_semver=bundle.plugin_semver,
                                        schema_version=bundle.schema_version,
                                    )
                                )
                            elif reg_name == "math_structures":
                                ms = copy.deepcopy(spec)
                                ms.setdefault("structure_id", ek)
                                candidate_facts.append(
                                    _make_fact(
                                        "math_structures",
                                        ms,
                                        record_id=ek,
                                        plugin_id=bundle.plugin_id,
                                        plugin_semver=bundle.plugin_semver,
                                        schema_version=bundle.schema_version,
                                    )
                                )
                for bdict in bundle.all_bridges():
                    candidate_facts.append(
                        _make_fact(
                            "bridges",
                            bdict,
                            record_id=str(bdict.get("bridge_id") or f"bridge_{uuid.uuid4().hex[:8]}"),
                            plugin_id=bundle.plugin_id,
                            plugin_semver=bundle.plugin_semver,
                            schema_version=bundle.schema_version,
                        )
                    )
                plugin_actions.append({"action": "mount", "bundle": bundle})
                continue

            # 10. Unmount plugin (lossless degradation to plugin_absent_opaque)
            if ctype == "unmount_plugin":
                pid = str(payload.get("plugin_id") or "").strip()
                if not pid:
                    raise CommandError("unmount_plugin requires 'plugin_id'")
                prev = next(
                    (p for p in base_snapshot.get("plugins", []) if p.get("plugin_id") == pid),
                    {"plugin_id": pid, "plugin_semver": "1.0.0", "schema_version": "1.0.0"},
                )
                degraded = copy.deepcopy(prev)
                degraded["status"] = "plugin_absent_opaque"
                degraded["unmount_reason"] = str(payload.get("reason") or "unmounted")
                staged_bundles = [b for b in staged_bundles if b.plugin_id != pid]
                candidate_facts.append(
                    _make_fact(
                        "plugins",
                        degraded,
                        record_id=pid,
                        plugin_id=pid,
                        plugin_semver=str(degraded.get("plugin_semver") or "1.0.0"),
                        schema_version=str(degraded.get("schema_version") or "1.0.0"),
                    )
                )
                plugin_actions.append({"action": "unmount", "plugin_id": pid})
                continue

            # 11. Collapse superposed modal claim (append-only; preserves paraconsistent_both)
            if ctype == "collapse_modal_claim":
                claim_id = str(
                    payload.get("claim_id") or payload.get("chosen_claim_id") or ""
                ).strip()
                if not claim_id:
                    raise CommandError("collapse_modal_claim requires 'claim_id'")
                obs_id = str(payload.get("observer_id") or "omniscient")
                raw_at = payload.get("at_time")
                at_time = float(raw_at) if raw_at is not None else None
                bid = str(payload.get("branch_id") or default_branch_id)
                rev = str(payload.get("revision_id") or default_revision_id)

                # Assemble current claims (base snapshot + any claims added earlier in this batch)
                claims_by_key: dict[tuple[str, str, str], dict[str, Any]] = {}
                for raw_c in base_snapshot.get("claims", []):
                    if not isinstance(raw_c, dict):
                        continue
                    cid_k = str(raw_c.get("claim_id") or "")
                    if not cid_k:
                        continue
                    k = (
                        cid_k,
                        str(raw_c.get("branch_id") or "main"),
                        str(raw_c.get("revision_id") or "rev_0"),
                    )
                    claims_by_key[k] = copy.deepcopy(raw_c)
                for cf in candidate_facts:
                    if cf.get("kind") != "claims":
                        continue
                    cf_rec = cf.get("fact") or {}
                    cid_k = str(cf.get("record_id") or cf_rec.get("claim_id") or "")
                    k = (cid_k, str(cf.get("branch_id") or "main"), str(cf.get("revision_id") or "rev_0"))
                    if cf.get("tombstone"):
                        claims_by_key.pop(k, None)
                    elif isinstance(cf_rec, dict):
                        claims_by_key[k] = copy.deepcopy(cf_rec)

                collapse_res = collapse_modal_claims(
                    list(claims_by_key.values()),
                    chosen_claim_id=claim_id,
                    observer_id=obs_id,
                    at_time=at_time,
                )
                reason = (collapse_res.get("receipt") or {}).get("details", {}).get("reason")
                if reason == "chosen_claim_not_found":
                    raise CommandError(f"collapse_modal_claim: claim '{claim_id}' not found")
                if reason == "cannot_collapse_paraconsistent_both":
                    preflight_diags.append(
                        RuleDiagnostic(
                            code="PARACONSISTENT_COLLAPSE_FORBIDDEN",
                            severity="error",
                            message=(
                                f"Cannot collapse claim '{claim_id}' because its modality is "
                                f"'paraconsistent_both'."
                            ),
                            entity_ids=[str(collapse_res.get("subject_id") or claim_id)],
                            rule_id="modal_collapse",
                            receipt_status="counterexample",
                        )
                    )
                    continue

                changed_ids = set(collapse_res.get("collapsed_to_actual") or []) | set(
                    collapse_res.get("retired_to_counterfactual") or []
                )
                for updated_cl in collapse_res.get("updated_claims") or []:
                    ucid = str(updated_cl.get("claim_id") or "")
                    if ucid not in changed_ids:
                        continue
                    candidate_facts.append(
                        _make_fact(
                            "claims",
                            updated_cl,
                            record_id=ucid,
                            branch_id=str(updated_cl.get("branch_id") or bid),
                            revision_id=str(updated_cl.get("revision_id") or rev),
                            plane_id=str(updated_cl.get("plane_id") or "objective"),
                            valid_from=updated_cl.get("valid_from"),
                            valid_to=updated_cl.get("valid_to"),
                        )
                    )

                if payload.get("record_read_event", True) and collapse_res.get("subject_id"):
                    read_id = f"read_collapse_{claim_id}_{uuid.uuid4().hex[:6]}"
                    read_rec = {
                        "read_id": read_id,
                        "observer_id": obs_id,
                        "target_id": str(collapse_res["subject_id"]),
                        "at_time": at_time if at_time is not None else 0.0,
                        "branch_id": bid,
                        "revision_id": rev,
                        "notes": f"Modal collapse of claim '{claim_id}'",
                    }
                    candidate_facts.append(
                        _make_fact(
                            "read_events",
                            read_rec,
                            record_id=read_id,
                            branch_id=bid,
                            revision_id=rev,
                        )
                    )
                continue

            import difflib as _difflib
            _valid = sorted(
                set(_SIMPLE_KIND_COMMANDS.keys())
                | set(_REGISTER_ALIASES.keys())
                | {
                    "add_read_event", "batch", "collapse_modal_claim", "create_revision",
                    "delete_edge", "downgrade_to_plane", "fork_branch", "merge_branch",
                    "mount_plugin", "unmount_plugin", "upsert_chapter", "retire_record",
                }
            )
            _close = _difflib.get_close_matches(ctype, _valid, n=5, cutoff=0.45)
            _hint = f" Did you mean: {_close}?" if _close else ""
            raise CommandError(
                f"Unsupported command type: '{ctype}'.{_hint} "
                "Call sandbox_describe_commands (or GET /api/schema/commands) to list valid command_types and payload fields."
            )

        return candidate_facts, plugin_actions, preflight_diags

    @staticmethod
    def _check_dangling_references(
        projected_snap: dict[str, Any],
        candidate_facts: list[dict[str, Any]],
    ) -> list[RuleDiagnostic]:
        """Emit non-blocking advisory warnings when new facts reference unknown entity/domain IDs."""
        known_entities: set[str] = {
            str(e.get("entity_id") or "")
            for e in (projected_snap.get("entities") or [])
            if isinstance(e, dict) and e.get("entity_id")
        }
        known_domains: set[str] = set(known_entities) | {
            "global",
            "default",
            "self",
            "*",
            "omniscient",
            "system",
            "author",
        }
        for coll, field in (
            ("entities", "domain_id"),
            ("manifolds", "domain_id"),
            ("temporal_regimes", "domain_id"),
            ("derived_domains", "domain_id"),
        ):
            for rec in projected_snap.get(coll) or []:
                if isinstance(rec, dict) and rec.get(field):
                    known_domains.add(str(rec[field]))

        diags: list[RuleDiagnostic] = []
        seen_keys: set[tuple[str, str, str, str]] = set()

        def _warn(kind: str, rid: str, field_name: str, ref_id: str) -> None:
            k = (kind, rid, field_name, ref_id)
            if k in seen_keys:
                return
            seen_keys.add(k)
            diags.append(
                RuleDiagnostic(
                    code="dangling_reference_warning",
                    severity="warning",
                    message=(
                        f"Advisory: {kind} '{rid}' references unknown {field_name} '{ref_id}' "
                        f"not present in projected snapshot."
                    ),
                    entity_ids=[ref_id],
                    rule_id="referential_integrity_advisory",
                    receipt_status="verified",
                )
            )

        for cf in candidate_facts:
            if cf.get("tombstone"):
                continue
            ckind = str(cf.get("kind") or "")
            rid = str(cf.get("record_id") or "")
            rec = cf.get("fact")
            if not isinstance(rec, dict):
                continue

            if ckind == "edges":
                for fname in ("source_id", "target_id"):
                    val = rec.get(fname)
                    if val is not None and str(val) and str(val) not in known_entities:
                        _warn(ckind, rid, fname, str(val))
            elif ckind == "derived_domains":
                host_ref = rec.get("host_ref")
                if host_ref is not None and str(host_ref) and str(host_ref) not in known_domains:
                    _warn(ckind, rid, "host_ref", str(host_ref))
                for list_field in ("operands", "minus_refs"):
                    for item in rec.get(list_field) or []:
                        if item is not None and str(item) and str(item) not in known_domains:
                            _warn(ckind, rid, list_field, str(item))
            elif ckind == "morphisms":
                src = rec.get("source_id")
                if src is not None and str(src) and str(src) not in known_entities:
                    _warn(ckind, rid, "source_id", str(src))
                tgt = rec.get("target_id")
                if tgt is not None and str(tgt) and str(tgt) not in known_domains:
                    _warn(ckind, rid, "target_id", str(tgt))
            elif ckind == "law_bindings":
                src_h = rec.get("source_handle_id")
                if src_h is not None and str(src_h) and str(src_h) not in known_entities:
                    _warn(ckind, rid, "source_handle_id", str(src_h))

        return diags

    # ------------------------------------------------------------------
    # Dry-run rehearse & atomic commit
    # ------------------------------------------------------------------

    def rehearse(
        self,
        sandbox_id: str,
        commands: list[dict[str, Any]] | dict[str, Any],
        *,
        t: float | None = None,
        branch_id: str = "main",
        revision_id: str | None = None,
        scope_ref: str = "global",
        seed: int = 0,
        exemption_proofs: list[dict[str, Any]] | None = None,
        conflict_policy: str | None = None,
        max_steps: int = 1000,
        time_budget_ms: float = 2000.0,
        include_snapshot: bool = False,
        allow_trusted: bool = True,
        _precompiled: tuple[
            list[dict[str, Any]],
            list[dict[str, Any]],
            list[RuleDiagnostic],
            dict[str, Any],
        ] | None = None,
        _base_state: tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        """Dry-run commands on an in-memory projected snapshot WITHOUT mutating SQLite."""
        sid = str(sandbox_id)
        eff_rev = revision_id or "rev_0"

        if _base_state is not None:
            meta, base_rows, base_snap = _base_state
        else:
            meta = self.store.get_sandbox(sid) or {
                "sandbox_id": sid,
                "title": sid,
                "description": "",
                "metadata": {},
            }
            base_rows = self.store.get_facts(sid)
            base_snap = fold_fact_rows(
                meta, base_rows, active_plugin_ids=self._active_plugin_ids_or_none(sid)
            )
        base_seq = int(base_snap["latest_tx_seq"])

        if _precompiled is not None:
            candidate_facts, plugin_actions, preflight_diags, compile_meta = _precompiled
        else:
            compile_meta = {}
            candidate_facts, plugin_actions, preflight_diags = self._compile_commands(
                sid,
                commands,
                default_branch_id=branch_id,
                default_revision_id=eff_rev,
                base_rows=base_rows,
                base_snapshot=base_snap,
                compile_meta=compile_meta,
                allow_trusted=allow_trusted,
            )

        # Build projected in-memory fact stream without mutating SQLite
        projected_rows = list(base_rows)
        next_seq = base_seq
        for cf in candidate_facts:
            next_seq += 1
            row_copy = dict(cf)
            row_copy["tx_seq"] = next_seq
            projected_rows.append(row_copy)

        # Compute simulated active plugin set for accurate unmount degradation preview
        sim_active: set[str] | None = None
        current_active = self.plugin_loader.active_plugin_ids(sandbox_id=sid)
        if plugin_actions or current_active:
            sim_active = set(current_active)
            for act in plugin_actions:
                if act["action"] == "mount":
                    sim_active.add(act["bundle"].plugin_id)
                elif act["action"] == "unmount":
                    sim_active.discard(act["plugin_id"])

        projected_snap = fold_fact_rows(meta, projected_rows, active_plugin_ids=sim_active)
        preview_graph = RustworkxGraphIndex.from_snapshot(
            projected_snap,
            branch_id=branch_id,
            revision_id=revision_id,
            t=t,
        )

        eval_diags, proposals, receipt = self.evaluator_pipeline.evaluate(
            projected_snap,
            scope_ref=scope_ref,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
            seed=seed,
            max_steps=max_steps,
            time_budget_ms=time_budget_ms,
            conflict_policy=conflict_policy,
            exemption_proofs=exemption_proofs,
            graph_index=preview_graph,
            command_context={"sandbox_id": sid, "candidate_fact_count": len(candidate_facts)},
            sandbox_id=sid,
        )

        # Built-in Layer 0 core semantic invariants (active even with 0 plugins mounted:
        # apophatic_only, immutable receptacle, emanation/grounding source continuity,
        # redaction leak audit, revision chain integrity, unobserved modal collapse)
        builtin_raw = check_builtin_semantic_invariants(
            projected_snap,
            branch_id=branch_id,
            revision_id=revision_id,
        )
        exemption_codes: set[tuple[str, str | None]] = set()
        for ex in exemption_proofs or []:
            if not isinstance(ex, dict):
                continue
            ecode = str(ex.get("code") or ex.get("rule_id") or "*")
            eent = ex.get("entity_id")
            exemption_codes.add((ecode, str(eent) if eent is not None else None))

        eval_diag_keys = {
            (d.code, tuple(d.entity_ids))
            for d in eval_diags
        }
        builtin_diags: list[RuleDiagnostic] = []
        for item in builtin_raw:
            key = (item["code"], tuple(item["entity_ids"]))
            if key in eval_diag_keys:
                continue
            eid0 = item["entity_ids"][0] if item["entity_ids"] else None
            is_exempt = (
                (item["code"], None) in exemption_codes
                or (item["code"], eid0) in exemption_codes
                or (item["rule_id"], None) in exemption_codes
                or ("*", None) in exemption_codes
            )
            builtin_diags.append(
                RuleDiagnostic(
                    code=item["code"],
                    severity=item["severity"],
                    message=item["message"],
                    entity_ids=list(item["entity_ids"]),
                    rule_id=item["rule_id"],
                    receipt_status=item["receipt_status"],
                    exempted=is_exempt,
                )
            )

        all_diags = [*preflight_diags, *builtin_diags, *eval_diags]
        # Non-blocking referential integrity advisory warnings for candidate facts
        ref_diags = self._check_dangling_references(projected_snap, candidate_facts)
        if ref_diags:
            all_diags.extend(ref_diags)
        if preflight_diags or any(d.severity == "error" and not d.exempted for d in builtin_diags):
            receipt.elevate_status("counterexample")

        blocking = [d for d in all_diags if d.severity == "error" and not d.exempted]
        result: dict[str, Any] = {
            "ok": len(blocking) == 0,
            "sandbox_id": sid,
            "diagnostics": [d.to_dict() for d in all_diags],
            "proposals": [p.to_dict() for p in proposals],
            "receipt": receipt.to_dict(),
            "preview_tx_seq": next_seq,
            "planned_fact_count": len(candidate_facts),
        }
        if "affected_ids" in compile_meta:
            result["affected_ids"] = list(compile_meta["affected_ids"])
        if include_snapshot:
            result["projected_snapshot"] = projected_snap
        return result

    def commit(
        self,
        sandbox_id: str,
        commands: list[dict[str, Any]] | dict[str, Any],
        *,
        t: float | None = None,
        branch_id: str = "main",
        revision_id: str | None = None,
        scope_ref: str = "global",
        seed: int = 0,
        exemption_proofs: list[dict[str, Any]] | None = None,
        force_exempt: bool = False,
        conflict_policy: str | None = None,
        max_steps: int = 1000,
        time_budget_ms: float = 2000.0,
        allow_trusted: bool = True,
    ) -> dict[str, Any]:
        """Rehearse, enforce gate, atomically append facts to SQLite, refresh graph, and publish SSE."""
        sid = str(sandbox_id)
        eff_rev = revision_id or "rev_0"

        with self._lock:
            # Read-only lookup first: never create a ghost sandbox before rehearse passes
            meta = self.store.get_sandbox(sid) or {
                "sandbox_id": sid,
                "title": sid,
                "description": "",
                "metadata": {},
            }
            base_rows = self.store.get_facts(sid)
            base_snap = fold_fact_rows(
                meta, base_rows, active_plugin_ids=self._active_plugin_ids_or_none(sid)
            )

            # Compile ONCE and pass compiled candidate_facts through to rehearse() (zero ID drift)
            compile_meta: dict[str, Any] = {}
            candidate_facts, plugin_actions, preflight_diags = self._compile_commands(
                sid,
                commands,
                default_branch_id=branch_id,
                default_revision_id=eff_rev,
                base_rows=base_rows,
                base_snapshot=base_snap,
                compile_meta=compile_meta,
                allow_trusted=allow_trusted,
            )

            rehearsal = self.rehearse(
                sid,
                commands,
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
                scope_ref=scope_ref,
                seed=seed,
                exemption_proofs=exemption_proofs,
                conflict_policy=conflict_policy,
                max_steps=max_steps,
                time_budget_ms=time_budget_ms,
                allow_trusted=allow_trusted,
                _precompiled=(candidate_facts, plugin_actions, preflight_diags, compile_meta),
                _base_state=(meta, base_rows, base_snap),
            )

            if not rehearsal["ok"] and not force_exempt:
                return {
                    **rehearsal,
                    "committed": False,
                    "tx_seqs": [],
                    "latest_tx_seq": int(base_snap["latest_tx_seq"]),
                }

            receipt_dict = copy.deepcopy(rehearsal["receipt"])
            if not rehearsal["ok"] and force_exempt:
                assumptions = list(receipt_dict.get("assumptions") or [])
                if "force_exempt_commit_override" not in assumptions:
                    assumptions.append("force_exempt_commit_override")
                receipt_dict["assumptions"] = assumptions

            # Gate passed: ensure sandbox exists and atomically append to immutable SQLite ledger first
            self.store.ensure_sandbox(sid)
            tx_seqs = self.store.append_facts(sid, candidate_facts)
            latest_seq = tx_seqs[-1] if tx_seqs else self.store.latest_tx_seq(sid)

            # Apply validated runtime plugin actions ONLY AFTER SQLite append succeeds
            changed_plugins: list[dict[str, Any]] = []
            projected_laws = list(base_snap.get("law_bindings", [])) + [
                cf["fact"] for cf in candidate_facts if cf["kind"] == "law_bindings"
            ]
            for act in plugin_actions:
                if act["action"] == "mount":
                    bundle: PluginBundle = act["bundle"]
                    try:
                        self.plugin_loader.mount_plugin(
                            bundle,
                            law_bindings=projected_laws,
                            sandbox_id=sid,
                        )
                    except TraitConflictError:
                        if not force_exempt:
                            raise
                        bundle.status = "active"
                        with self.plugin_loader._lock:
                            self.plugin_loader._plugins_for(sid)[bundle.plugin_id] = bundle
                            for bdict in bundle.all_bridges():
                                self.plugin_loader.register_bridge(bdict, sandbox_id=sid)
                    changed_plugins.append({"action": "mounted", "plugin_id": bundle.plugin_id})
                elif act["action"] == "unmount":
                    pid = act["plugin_id"]
                    self.plugin_loader.unmount_plugin(pid, sandbox_id=sid)
                    changed_plugins.append({"action": "unmounted", "plugin_id": pid})

            # Invalidate and refresh rustworkx graph cache
            self.graph_cache.invalidate(sid)
            fresh_snap = self.store.snapshot(sid, active_plugin_ids=self._active_plugin_ids_or_none(sid))
            self.graph_cache.get_or_build(sid, fresh_snap)

            delta: dict[str, Any] = {
                "sandbox_id": sid,
                "latest_tx_seq": latest_seq,
                "tx_seqs": tx_seqs,
                "fact_count": len(candidate_facts),
                "kinds": sorted({cf["kind"] for cf in candidate_facts}),
                "record_ids": [cf["record_id"] for cf in candidate_facts],
                "branch_ids": sorted({cf["branch_id"] for cf in candidate_facts}),
                "revision_ids": sorted({cf["revision_id"] for cf in candidate_facts}),
                "receipt_status": receipt_dict.get("status", "verified"),
            }
            if "affected_ids" in compile_meta:
                delta["affected_ids"] = list(compile_meta["affected_ids"])

            self.sse_hub.publish(sid, "commit", delta)
            for pchange in changed_plugins:
                self.sse_hub.publish(
                    sid,
                    "plugin_changed",
                    {
                        "sandbox_id": sid,
                        "latest_tx_seq": latest_seq,
                        **pchange,
                    },
                )

            out: dict[str, Any] = {
                "ok": True,
                "committed": True,
                "sandbox_id": sid,
                "tx_seqs": tx_seqs,
                "latest_tx_seq": latest_seq,
                "preview_tx_seq": latest_seq,
                "diagnostics": rehearsal["diagnostics"],
                "proposals": rehearsal["proposals"],
                "receipt": receipt_dict,
                "delta": delta,
            }
            if "affected_ids" in compile_meta:
                out["affected_ids"] = list(compile_meta["affected_ids"])
            return out
