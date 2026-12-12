"""High-level fluent Python SDK for WorldSandbox V3 (Zone A).

Wraps SQLiteFactStore, GraphIndexCache, PluginLoader, EvaluatorPipeline,
CommandBus, SSEHub, BackdropRegistry, and ManuscriptManager with ergonomic
methods covering all 9 canonical API groups.
"""

from __future__ import annotations

import copy
import importlib
import inspect
import uuid
from pathlib import Path
from typing import Any

from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.packs.standard.projection import (
    project_entity_lens,
    project_factions,
    project_multiverse,
    project_order_window,
    project_provenance,
    project_scene,
    project_slice,
    project_temporal_diff,
    unfold_fractal as _project_unfold_fractal,
)
from world_sandbox.runtime.command_bus import CommandBus, CommandError
from world_sandbox.runtime.evaluator_pipeline import EvaluatorPipeline
from world_sandbox.runtime.plugin_loader import PluginBundle, PluginLoader, TraitConflictError
from world_sandbox.runtime.rustworkx_graph import GraphIndexCache
from world_sandbox.runtime.sqlite_store import SQLiteFactStore
from world_sandbox.runtime.sse_hub import SSEHub


def _obj_to_dict(obj: Any) -> dict[str, Any]:
    if obj is None:
        return {}
    if isinstance(obj, dict):
        return copy.deepcopy(obj)
    if hasattr(obj, "to_dict") and callable(obj.to_dict):
        return copy.deepcopy(obj.to_dict())
    raise TypeError(f"Expected dict or object with to_dict(), got {type(obj).__name__}")


def _optional_import(module_path: str, attr: str) -> Any:
    try:
        mod = importlib.import_module(module_path)
        return getattr(mod, attr, None)
    except Exception:
        return None


def _call_with_supported_kwargs(fn: Any, *args: Any, **kwargs: Any) -> Any:
    """Invoke fn forwarding only keyword arguments accepted by its signature."""
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return fn(*args, **kwargs)
    params = sig.parameters
    if any(param.kind == inspect.Parameter.VAR_KEYWORD for param in params.values()):
        return fn(*args, **kwargs)
    filtered = {k: v for k, v in kwargs.items() if k in params}
    return fn(*args, **filtered)


class _FallbackBackdropRegistry:
    """Minimal generic backdrop registry used if optional plugin module is unavailable."""

    def __init__(self) -> None:
        self._providers: dict[str, dict[str, Any]] = {
            "topological_box": {
                "provider_id": "topological_box",
                "mode": "topological_box",
                "renderer_url": None,
                "params": {},
            }
        }

    def register(self, provider_id: str, spec: dict[str, Any]) -> dict[str, Any]:
        entry = copy.deepcopy(dict(spec or {}))
        entry.setdefault("provider_id", str(provider_id))
        self._providers[str(provider_id)] = entry
        return copy.deepcopy(entry)

    def get(self, provider_id: str) -> dict[str, Any] | None:
        item = self._providers.get(str(provider_id))
        return copy.deepcopy(item) if item is not None else None

    def list_providers(self) -> list[dict[str, Any]]:
        return [copy.deepcopy(v) for v in self._providers.values()]


class _FallbackManuscriptManager:
    """Minimal manuscript chapter helper used if writer.manuscript is unavailable."""

    def upsert_chapter(
        self,
        snapshot: dict[str, Any],
        chapter_id: str,
        **kwargs: Any,
    ) -> dict[str, Any]:
        rec = copy.deepcopy(kwargs)
        rec["chapter_id"] = str(chapter_id)
        return rec

    def list_chapters(self, snapshot: dict[str, Any]) -> list[dict[str, Any]]:
        return copy.deepcopy(list(snapshot.get("chapters") or []))


class WorldSandboxSDK:
    """Fluent pure-API facade over the WorldSandbox V3 runtime and projection engine."""

    def __init__(
        self,
        db_path: str | Path = ":memory:",
        *,
        store: SQLiteFactStore | None = None,
        graph_cache: GraphIndexCache | None = None,
        plugin_loader: PluginLoader | None = None,
        evaluator_pipeline: EvaluatorPipeline | None = None,
        command_bus: CommandBus | None = None,
        sse_hub: SSEHub | None = None,
        backdrop_registry: Any = None,
        manuscript_manager: Any = None,
        auto_discover_plugins: bool = True,
    ) -> None:
        self.store = store if store is not None else SQLiteFactStore(db_path)
        self.graph_cache = graph_cache if graph_cache is not None else GraphIndexCache()
        self.plugin_loader = plugin_loader if plugin_loader is not None else PluginLoader()
        self.sse_hub = sse_hub if sse_hub is not None else SSEHub()

        asp_runner = _optional_import("world_sandbox.plugins.asp_runner", "evaluate_asp_plugin")
        self.evaluator_pipeline = (
            evaluator_pipeline
            if evaluator_pipeline is not None
            else EvaluatorPipeline(plugin_loader=self.plugin_loader, asp_runner=asp_runner)
        )
        self.command_bus = (
            command_bus
            if command_bus is not None
            else CommandBus(
                self.store,
                plugin_loader=self.plugin_loader,
                evaluator_pipeline=self.evaluator_pipeline,
                sse_hub=self.sse_hub,
                graph_cache=self.graph_cache,
            )
        )

        if backdrop_registry is not None:
            self.backdrop_registry = backdrop_registry
        else:
            reg_cls = _optional_import("world_sandbox.plugins.backdrops", "BackdropRegistry")
            self.backdrop_registry = reg_cls() if reg_cls is not None else _FallbackBackdropRegistry()

        if manuscript_manager is not None:
            self.manuscript_manager = manuscript_manager
        else:
            mm_cls = _optional_import("world_sandbox.writer.manuscript", "ManuscriptManager")
            self.manuscript_manager = mm_cls() if mm_cls is not None else _FallbackManuscriptManager()

        self._plugin_catalog: dict[str, PluginBundle] = {}
        if auto_discover_plugins:
            self.refresh_plugin_catalog()

    def close(self) -> None:
        self.sse_hub.close_all()
        self.store.close()

    def __enter__(self) -> WorldSandboxSDK:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()

    # ------------------------------------------------------------------
    # Plugin catalog discovery (opt-in per sandbox, never auto-mounted)
    # ------------------------------------------------------------------

    def refresh_plugin_catalog(self) -> list[str]:
        """Discover available builtin and mechanism plugins without mounting them."""
        discovered: list[str] = []
        for mod_path, fn_name in (
            ("world_sandbox.plugins.builtin", "get_builtin_plugins"),
            ("world_sandbox.plugins.mechanics", "get_mechanics_plugins"),
        ):
            getter = _optional_import(mod_path, fn_name)
            if not callable(getter):
                continue
            try:
                bundles = getter()
            except Exception:
                continue
            for item in bundles or []:
                if isinstance(item, PluginBundle):
                    self._plugin_catalog[item.plugin_id] = item
                    discovered.append(item.plugin_id)
                elif isinstance(item, dict) and item.get("plugin_id"):
                    bundle = PluginBundle.from_dict(item)
                    self._plugin_catalog[bundle.plugin_id] = bundle
                    discovered.append(bundle.plugin_id)
        return discovered

    def register_plugin_in_catalog(self, plugin: PluginBundle | dict[str, Any]) -> PluginBundle:
        """Register an opt-in plugin bundle in the SDK catalog."""
        bundle = plugin if isinstance(plugin, PluginBundle) else PluginBundle.from_dict(plugin)
        self._plugin_catalog[bundle.plugin_id] = bundle
        return bundle

    def get_catalog_plugin(self, plugin_id: str) -> PluginBundle | None:
        pid = str(plugin_id)
        if pid not in self._plugin_catalog:
            self.refresh_plugin_catalog()
        return self._plugin_catalog.get(pid)

    def _resolve_command_plugins(
        self,
        commands: list[dict[str, Any]] | dict[str, Any],
    ) -> list[dict[str, Any]]:
        if isinstance(commands, dict):
            items = [commands]
        elif isinstance(commands, list):
            items = list(commands)
        else:
            raise CommandError(
                f"commands must be a list of command dicts, got {type(commands).__name__}"
            )
        out: list[dict[str, Any]] = []
        for idx, raw in enumerate(items):
            if not isinstance(raw, dict):
                raise CommandError(
                    f"Command at index {idx} must be a dict, got {type(raw).__name__}"
                )
            cmd = copy.deepcopy(raw)
            ctype = str(cmd.get("command_type") or cmd.get("type") or cmd.get("command") or "")
            if ctype == "batch":
                payload = cmd.get("payload") if isinstance(cmd.get("payload"), dict) else cmd
                if "commands" in payload and payload["commands"] is not None:
                    if not isinstance(payload["commands"], list):
                        raise CommandError(
                            f"Batch command 'commands' must be a list, got {type(payload['commands']).__name__}"
                        )
                    payload["commands"] = self._resolve_command_plugins(payload["commands"])
                out.append(cmd)
                continue
            if ctype == "mount_plugin":
                payload = cmd.get("payload") if isinstance(cmd.get("payload"), dict) else cmd
                has_explicit = any(
                    k in payload for k in ("bundle", "plugin", "source", "manifest")
                )
                pid = payload.get("plugin_id")
                if not has_explicit and pid:
                    cat = self.get_catalog_plugin(str(pid))
                    if cat is not None:
                        bundle_copy = copy.deepcopy(cat)
                        cfg = payload.get("config")
                        if isinstance(cfg, dict) and cfg:
                            bundle_copy.metadata = {**bundle_copy.metadata, "config": copy.deepcopy(cfg)}
                        payload["bundle"] = bundle_copy
            out.append(cmd)
        return out

    # ------------------------------------------------------------------
    # Group 1: Sandbox Lifecycle
    # ------------------------------------------------------------------

    def create_sandbox(
        self,
        sandbox_id: str,
        title: str = "",
        description: str = "",
        metadata: dict[str, Any] | None = None,
        *,
        exist_ok: bool = False,
    ) -> dict[str, Any]:
        return self.command_bus.create_sandbox(
            sandbox_id,
            title=title,
            description=description,
            metadata=metadata,
            exist_ok=exist_ok,
        )

    def list_sandboxes(self) -> list[dict[str, Any]]:
        rows = self.store.list_sandboxes()
        for row in rows:
            row.setdefault("id", row["sandbox_id"])
        return rows

    def get_snapshot(
        self,
        sandbox_id: str,
        *,
        up_to_tx_seq: int | None = None,
        active_plugin_ids: set[str] | None = None,
    ) -> dict[str, Any]:
        return self.store.snapshot(
            sandbox_id,
            up_to_tx_seq=up_to_tx_seq,
            active_plugin_ids=active_plugin_ids,
        )

    def get_registries(self, sandbox_id: str) -> dict[str, dict[str, Any]]:
        snap = self.get_snapshot(sandbox_id)
        return copy.deepcopy(dict(snap.get("registries") or {}))

    def retire_record(
        self,
        sandbox_id: str,
        kind: str,
        record_id: str,
        *,
        reason: str = "",
        branch_id: str | None = None,
        revision_id: str | None = None,
        force_exempt: bool = False,
    ) -> dict[str, Any]:
        """Append-only soft retirement (tombstone) of a record without physical deletion."""
        payload: dict[str, Any] = {
            "kind": str(kind),
            "record_id": str(record_id),
            "reason": str(reason),
        }
        if branch_id is not None:
            payload["branch_id"] = str(branch_id)
        if revision_id is not None:
            payload["revision_id"] = str(revision_id)
        return self.commit(
            sandbox_id,
            [{"command_type": "retire_record", "payload": payload}],
            force_exempt=force_exempt,
        )

    @staticmethod
    def extract_source_ref(record: dict[str, Any]) -> str:
        """Extract normalized provenance/source_ref across entities, events, claims, and edges."""
        if not isinstance(record, dict):
            return ""
        for container in (record, record.get("attrs"), record.get("metadata")):
            if isinstance(container, dict):
                val = container.get("source_ref") or container.get("provenance")
                if isinstance(val, str) and val.strip():
                    return val.strip()
                if isinstance(val, list) and val:
                    return "; ".join(str(x) for x in val if x)
        return ""

    def query_provenance(
        self,
        sandbox_id: str,
        query: str | None = None,
        *,
        kinds: list[str] | tuple[str, ...] | None = None,
    ) -> list[dict[str, Any]]:
        """Query normalized source_ref provenance across entities, events, claims, and edges."""
        snap = self.get_snapshot(sandbox_id)
        target_kinds = list(kinds) if kinds else ["entities", "events", "claims", "edges"]
        id_fields = {
            "entities": "entity_id",
            "events": "event_id",
            "claims": "claim_id",
            "edges": "edge_id",
        }
        q = str(query or "").strip().lower()
        out: list[dict[str, Any]] = []
        for kind in target_kinds:
            id_key = id_fields.get(kind, "id")
            for rec in snap.get(kind) or []:
                if not isinstance(rec, dict):
                    continue
                ref = self.extract_source_ref(rec)
                if not ref:
                    continue
                if q and q not in ref.lower() and q not in str(rec.get("name") or rec.get("label") or "").lower():
                    continue
                out.append(
                    {
                        "kind": kind,
                        "record_id": str(rec.get(id_key) or ""),
                        "title": str(rec.get("name") or rec.get("label") or rec.get("predicate") or ""),
                        "source_ref": ref,
                    }
                )
        return out

    def export_sandbox(self, sandbox_id: str) -> dict[str, Any]:
        return self.store.export_sandbox_dict(sandbox_id)

    def _sync_sandbox_plugins_from_snapshot(
        self,
        sandbox_id: str,
        snapshot: dict[str, Any],
        *,
        prev_bundles: dict[str, PluginBundle] | None = None,
        force_replace: bool = False,
    ) -> list[dict[str, Any]]:
        """Synchronize runtime plugin_loader state for sandbox_id to match active plugins in snapshot."""
        if prev_bundles is None:
            prev_bundles = {
                b.plugin_id: b
                for b in self.plugin_loader.list_plugins(sandbox_id=sandbox_id)
            }
        prev_ids = set(prev_bundles.keys())

        desired_active: dict[str, dict[str, Any]] = {}
        for p in snapshot.get("plugins") or []:
            if isinstance(p, dict) and str(p.get("status", "active")) == "active":
                pid = str(p.get("plugin_id") or "").strip()
                if pid:
                    desired_active[pid] = p

        desired_ids = set(desired_active.keys())
        unmounted_ids = sorted(prev_ids - desired_ids)
        remounted_ids = sorted(desired_ids - prev_ids)
        changed_plugins: list[dict[str, Any]] = []

        if unmounted_ids or remounted_ids or (force_replace and desired_ids):
            law_bindings = snapshot.get("law_bindings")
            bundles_to_load: list[PluginBundle] = []
            for pid in sorted(desired_ids):
                pdict = desired_active[pid]
                bundle: PluginBundle | None = prev_bundles.get(pid)
                if bundle is None:
                    cat = self.get_catalog_plugin(pid)
                    if cat is not None:
                        bundle = copy.deepcopy(cat)
                        p_meta = pdict.get("metadata")
                        if isinstance(p_meta, dict) and p_meta:
                            bundle.metadata = {**bundle.metadata, **copy.deepcopy(p_meta)}
                        p_cfg = pdict.get("config")
                        if isinstance(p_cfg, dict) and p_cfg:
                            bundle.metadata = {**bundle.metadata, "config": copy.deepcopy(p_cfg)}
                    else:
                        bundle = PluginBundle.from_dict(copy.deepcopy(pdict))
                bundles_to_load.append(bundle)

            replace_fn = getattr(self.plugin_loader, "replace_sandbox_plugins", None)
            if callable(replace_fn):
                _call_with_supported_kwargs(
                    replace_fn,
                    sandbox_id,
                    bundles_to_load,
                    law_bindings=law_bindings,
                    allow_conflicts=True,
                )
            else:
                self.plugin_loader.clear_sandbox(sandbox_id)
                for bundle in bundles_to_load:
                    try:
                        self.plugin_loader.mount_plugin(
                            bundle,
                            law_bindings=law_bindings,
                            sandbox_id=sandbox_id,
                        )
                    except TraitConflictError:
                        bundle.status = "active"
                        with self.plugin_loader._lock:
                            self.plugin_loader._plugins_for(sandbox_id)[bundle.plugin_id] = bundle
                            for bdict in bundle.all_bridges():
                                self.plugin_loader.register_bridge(bdict, sandbox_id=sandbox_id)

            for pid in unmounted_ids:
                changed_plugins.append({"action": "unmounted", "plugin_id": pid})
            for pid in remounted_ids:
                changed_plugins.append({"action": "mounted", "plugin_id": pid})

        return changed_plugins

    def import_sandbox(
        self,
        payload: dict[str, Any],
        *,
        sandbox_id: str | None = None,
        target_sandbox_id: str | None = None,
    ) -> dict[str, Any]:
        with self.command_bus._lock:
            res = self.store.import_sandbox_dict(
                payload,
                sandbox_id=sandbox_id,
                target_sandbox_id=target_sandbox_id,
            )
            sid = res["sandbox_id"]
            self.graph_cache.invalidate(sid)
            imported_snap = self.store.snapshot(sid)
            prev_bundles = {
                b.plugin_id: b
                for b in self.plugin_loader.list_plugins(sandbox_id=sid)
            }
            changed_plugins = self._sync_sandbox_plugins_from_snapshot(
                sid,
                imported_snap,
                prev_bundles=prev_bundles,
                force_replace=True,
            )
            self.sse_hub.publish(
                sid,
                "sandbox_created",
                {
                    "sandbox_id": sid,
                    "imported_facts": res.get("imported_facts", 0),
                    "latest_tx_seq": res.get("latest_tx_seq", 0),
                },
            )
            for pchange in changed_plugins:
                self.sse_hub.publish(
                    sid,
                    "plugin_changed",
                    {
                        "sandbox_id": sid,
                        "latest_tx_seq": res.get("latest_tx_seq", 0),
                        **pchange,
                    },
                )
            return res

    def create_checkpoint(self, sandbox_id: str, *, label: str = "") -> dict[str, Any]:
        return self.store.create_checkpoint(sandbox_id, label=label)

    def list_checkpoints(self, sandbox_id: str) -> list[dict[str, Any]]:
        return self.store.list_checkpoints(sandbox_id)

    def rollback_to_snapshot(
        self,
        sandbox_id: str,
        target: int | str,
        *,
        reason: str = "rollback",
    ) -> dict[str, Any]:
        """Restore sandbox state to a tx_seq or checkpoint_id via append-only compensation."""
        with self.command_bus._lock:
            if isinstance(target, int) and not isinstance(target, bool):
                target_seq = target
            else:
                target_str = str(target).strip()
                if target_str.isdigit():
                    target_seq = int(target_str)
                else:
                    chk = self.store.get_checkpoint(target_str)
                    if chk is None or chk.get("sandbox_id") != str(sandbox_id):
                        raise KeyError(f"Checkpoint '{target_str}' not found for sandbox '{sandbox_id}'")
                    target_seq = int(chk["at_tx_seq"])

            prev_bundles = {
                b.plugin_id: b
                for b in self.plugin_loader.list_plugins(sandbox_id=sandbox_id)
            }

            res = self.store.rollback_to_tx_seq(sandbox_id, target_seq, reason=reason)
            self.graph_cache.invalidate(sandbox_id)

            rolled_snap = self.store.snapshot(sandbox_id)
            changed_plugins = self._sync_sandbox_plugins_from_snapshot(
                sandbox_id,
                rolled_snap,
                prev_bundles=prev_bundles,
            )

            self.sse_hub.publish(
                sandbox_id,
                "commit",
                {
                    "sandbox_id": sandbox_id,
                    "rollback_to_tx_seq": target_seq,
                    "latest_tx_seq": res.get("latest_tx_seq", 0),
                    "compensating_facts": res.get("compensating_facts", 0),
                },
            )
            for pchange in changed_plugins:
                self.sse_hub.publish(
                    sandbox_id,
                    "plugin_changed",
                    {
                        "sandbox_id": sandbox_id,
                        "latest_tx_seq": res.get("latest_tx_seq", 0),
                        "rollback_to_tx_seq": target_seq,
                        **pchange,
                    },
                )
            return res

    def search_text(
        self,
        sandbox_id: str,
        query: str,
        *,
        kinds: list[str] | tuple[str, ...] | None = None,
        limit: int = 25,
    ) -> list[dict[str, Any]]:
        return self.store.search_fts(sandbox_id, query, kinds=kinds, limit=limit)

    # ------------------------------------------------------------------
    # Group 2: Open Registries (all 10)
    # ------------------------------------------------------------------

    def _register_entry(
        self,
        sandbox_id: str,
        command_type: str,
        key: str,
        spec: dict[str, Any] | None = None,
        **kwargs: Any,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"key": str(key)}
        merged_spec = copy.deepcopy(spec) if isinstance(spec, dict) else {}
        for k, v in kwargs.items():
            if k in ("branch_id", "revision_id", "plugin_id", "plugin_semver", "schema_version"):
                payload[k] = v
            else:
                merged_spec[k] = v
        merged_spec.setdefault("id", str(key))
        payload["spec"] = merged_spec
        return self.commit(sandbox_id, [{"command_type": command_type, "payload": payload}])

    def register_entity_type(
        self, sandbox_id: str, key: str, spec: dict[str, Any] | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        return self._register_entry(sandbox_id, "register_entity_type", key, spec, **kwargs)

    def register_scale_ladder(
        self, sandbox_id: str, key: str, spec: dict[str, Any] | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        return self._register_entry(sandbox_id, "register_scale_ladder", key, spec, **kwargs)

    def register_plane(
        self, sandbox_id: str, key: str, spec: dict[str, Any] | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        return self._register_entry(sandbox_id, "register_plane", key, spec, **kwargs)

    def register_state_machine(
        self, sandbox_id: str, key: str, spec: dict[str, Any] | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        return self._register_entry(sandbox_id, "register_state_machine", key, spec, **kwargs)

    def register_relation_contract(
        self, sandbox_id: str, key: str, spec: dict[str, Any] | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        return self._register_entry(sandbox_id, "register_relation_contract", key, spec, **kwargs)

    def register_math_structure(
        self, sandbox_id: str, key: str, spec: dict[str, Any] | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        return self._register_entry(sandbox_id, "register_math_structure", key, spec, **kwargs)

    def register_ontological_mode(
        self, sandbox_id: str, key: str, spec: dict[str, Any] | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        return self._register_entry(sandbox_id, "register_ontological_mode", key, spec, **kwargs)

    def register_explanatory_role(
        self, sandbox_id: str, key: str, spec: dict[str, Any] | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        return self._register_entry(sandbox_id, "register_explanatory_role", key, spec, **kwargs)

    def register_rule_profile(
        self, sandbox_id: str, key: str, spec: dict[str, Any] | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        return self._register_entry(sandbox_id, "register_rule_profile", key, spec, **kwargs)

    def register_visual_provider(
        self, sandbox_id: str, key: str, spec: dict[str, Any] | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        return self._register_entry(sandbox_id, "register_visual_provider", key, spec, **kwargs)

    # ------------------------------------------------------------------
    # Group 3: Entities, Capabilities & Spacetime
    # ------------------------------------------------------------------

    def _commit_record(
        self,
        sandbox_id: str,
        command_type: str,
        record: dict[str, Any],
        *,
        force_exempt: bool = False,
        exemption_proofs: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        branch_id = str(record.get("branch_id") or "main")
        revision_id = str(record.get("revision_id") or "rev_0")
        return self.commit(
            sandbox_id,
            [{"command_type": command_type, "payload": record}],
            branch_id=branch_id,
            revision_id=revision_id,
            force_exempt=force_exempt,
            exemption_proofs=exemption_proofs,
        )

    def add_entity(
        self,
        sandbox_id: str,
        entity_id: Any = None,
        name: str | None = None,
        *,
        entity: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if entity is not None:
            rec = _obj_to_dict(entity)
        elif isinstance(entity_id, dict) or hasattr(entity_id, "to_dict"):
            rec = _obj_to_dict(entity_id)
        else:
            rec = {}
            if entity_id is not None:
                rec["entity_id"] = str(entity_id)
            if name is not None:
                rec["name"] = str(name)
        rec.update(kwargs)
        rec.setdefault("entity_id", f"ent_{uuid.uuid4().hex[:8]}")
        rec.setdefault("name", rec["entity_id"])
        return self._commit_record(sandbox_id, "upsert_entity", rec, force_exempt=force_exempt)

    def add_capability(
        self,
        sandbox_id: str,
        capability_id: Any = None,
        entity_id: str | None = None,
        capability_type: str | None = None,
        *,
        capability: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if capability is not None:
            rec = _obj_to_dict(capability)
        elif isinstance(capability_id, dict) or hasattr(capability_id, "to_dict"):
            rec = _obj_to_dict(capability_id)
        else:
            rec = {}
            if capability_id is not None:
                rec["capability_id"] = str(capability_id)
            if entity_id is not None:
                rec["entity_id"] = str(entity_id)
            if capability_type is not None:
                rec["capability_type"] = str(capability_type)
        rec.update(kwargs)
        rec.setdefault("capability_id", f"cap_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "add_capability", rec, force_exempt=force_exempt)

    def set_anchor(
        self,
        sandbox_id: str,
        anchor_id: Any = None,
        entity_id: str | None = None,
        *,
        anchor: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if anchor is not None:
            rec = _obj_to_dict(anchor)
        elif isinstance(anchor_id, dict) or hasattr(anchor_id, "to_dict"):
            rec = _obj_to_dict(anchor_id)
        else:
            rec = {}
            if anchor_id is not None:
                rec["anchor_id"] = str(anchor_id)
            if entity_id is not None:
                rec["entity_id"] = str(entity_id)
        rec.update(kwargs)
        rec.setdefault("anchor_id", f"anc_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "set_anchor", rec, force_exempt=force_exempt)

    def set_state(
        self,
        sandbox_id: str,
        state_id: Any = None,
        entity_id: str | None = None,
        machine_id: str | None = None,
        value: Any = None,
        *,
        state: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if state is not None:
            rec = _obj_to_dict(state)
        elif isinstance(state_id, dict) or hasattr(state_id, "to_dict"):
            rec = _obj_to_dict(state_id)
        else:
            rec = {}
            if state_id is not None:
                rec["state_id"] = str(state_id)
            if entity_id is not None:
                rec["entity_id"] = str(entity_id)
            if machine_id is not None:
                rec["machine_id"] = str(machine_id)
            if value is not None:
                rec["value"] = value
        rec.update(kwargs)
        rec.setdefault("state_id", f"st_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "set_state", rec, force_exempt=force_exempt)

    def add_visual_binding(
        self,
        sandbox_id: str,
        binding_id: Any = None,
        entity_id: str | None = None,
        *,
        binding: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if binding is not None:
            rec = _obj_to_dict(binding)
        elif isinstance(binding_id, dict) or hasattr(binding_id, "to_dict"):
            rec = _obj_to_dict(binding_id)
        else:
            rec = {}
            if binding_id is not None:
                rec["binding_id"] = str(binding_id)
            if entity_id is not None:
                rec["entity_id"] = str(entity_id)
        rec.update(kwargs)
        rec.setdefault("binding_id", f"vb_{uuid.uuid4().hex[:8]}")
        return self._commit_record(
            sandbox_id, "add_visual_binding", rec, force_exempt=force_exempt
        )

    def add_scale_frame(
        self,
        sandbox_id: str,
        frame_id: Any = None,
        *,
        frame: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if frame is not None:
            rec = _obj_to_dict(frame)
        elif isinstance(frame_id, dict) or hasattr(frame_id, "to_dict"):
            rec = _obj_to_dict(frame_id)
        else:
            rec = {}
            if frame_id is not None:
                rec["frame_id"] = str(frame_id)
        rec.update(kwargs)
        rec.setdefault("frame_id", f"sf_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "add_scale_frame", rec, force_exempt=force_exempt)

    def add_manifold(
        self,
        sandbox_id: str,
        manifold_id: Any = None,
        *,
        manifold: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if manifold is not None:
            rec = _obj_to_dict(manifold)
        elif isinstance(manifold_id, dict) or hasattr(manifold_id, "to_dict"):
            rec = _obj_to_dict(manifold_id)
        else:
            rec = {}
            if manifold_id is not None:
                rec["manifold_id"] = str(manifold_id)
        rec.update(kwargs)
        rec.setdefault("manifold_id", f"mf_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "add_manifold", rec, force_exempt=force_exempt)

    def add_proper_time_step(
        self,
        sandbox_id: str,
        step_id: Any = None,
        entity_id: str | None = None,
        *,
        step: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if step is not None:
            rec = _obj_to_dict(step)
        elif isinstance(step_id, dict) or hasattr(step_id, "to_dict"):
            rec = _obj_to_dict(step_id)
        else:
            rec = {}
            if step_id is not None:
                rec["step_id"] = str(step_id)
            if entity_id is not None:
                rec["entity_id"] = str(entity_id)
        rec.update(kwargs)
        rec.setdefault("step_id", f"tau_{uuid.uuid4().hex[:8]}")
        return self._commit_record(
            sandbox_id, "add_proper_time_step", rec, force_exempt=force_exempt
        )

    def add_lineage(
        self,
        sandbox_id: str,
        lineage_id: Any = None,
        *,
        lineage: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if lineage is not None:
            rec = _obj_to_dict(lineage)
        elif isinstance(lineage_id, dict) or hasattr(lineage_id, "to_dict"):
            rec = _obj_to_dict(lineage_id)
        else:
            rec = {}
            if lineage_id is not None:
                rec["lineage_id"] = str(lineage_id)
        rec.update(kwargs)
        rec.setdefault("lineage_id", f"lin_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "add_lineage", rec, force_exempt=force_exempt)

    # ------------------------------------------------------------------
    # Group 4: Relations & Semantics
    # ------------------------------------------------------------------

    def add_edge(
        self,
        sandbox_id: str,
        edge_id: Any = None,
        contract_id: str | None = None,
        source_id: str | None = None,
        target_id: str | None = None,
        *,
        edge: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if edge is not None:
            rec = _obj_to_dict(edge)
        elif isinstance(edge_id, dict) or hasattr(edge_id, "to_dict"):
            rec = _obj_to_dict(edge_id)
        else:
            rec = {}
            if edge_id is not None:
                rec["edge_id"] = str(edge_id)
            if contract_id is not None:
                rec["contract_id"] = str(contract_id)
            if source_id is not None:
                rec["source_id"] = str(source_id)
            if target_id is not None:
                rec["target_id"] = str(target_id)
        rec.update(kwargs)
        rec.setdefault("edge_id", f"edge_{uuid.uuid4().hex[:8]}")
        rec.setdefault("contract_id", "relation")
        return self._commit_record(sandbox_id, "add_edge", rec, force_exempt=force_exempt)

    def add_hyperedge(
        self,
        sandbox_id: str,
        hyperedge_id: Any = None,
        *,
        hyperedge: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if hyperedge is not None:
            rec = _obj_to_dict(hyperedge)
        elif isinstance(hyperedge_id, dict) or hasattr(hyperedge_id, "to_dict"):
            rec = _obj_to_dict(hyperedge_id)
        else:
            rec = {}
            if hyperedge_id is not None:
                rec["hyperedge_id"] = str(hyperedge_id)
        rec.update(kwargs)
        rec.setdefault("hyperedge_id", f"he_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "add_hyperedge", rec, force_exempt=force_exempt)

    def add_morphism(
        self,
        sandbox_id: str,
        morphism_id: Any = None,
        source_id: str | None = None,
        *,
        morphism: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if morphism is not None:
            rec = _obj_to_dict(morphism)
        elif isinstance(morphism_id, dict) or hasattr(morphism_id, "to_dict"):
            rec = _obj_to_dict(morphism_id)
        else:
            rec = {}
            if morphism_id is not None:
                rec["morphism_id"] = str(morphism_id)
            if source_id is not None:
                rec["source_id"] = str(source_id)
        rec.update(kwargs)
        rec.setdefault("morphism_id", f"mor_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "add_morphism", rec, force_exempt=force_exempt)

    def add_bridge(
        self,
        sandbox_id: str,
        bridge_id: Any = None,
        source_domain: str | None = None,
        target_domain: str | None = None,
        *,
        bridge: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if bridge is not None:
            rec = _obj_to_dict(bridge)
        elif isinstance(bridge_id, dict) or hasattr(bridge_id, "to_dict"):
            rec = _obj_to_dict(bridge_id)
        else:
            rec = {}
            if bridge_id is not None:
                rec["bridge_id"] = str(bridge_id)
            if source_domain is not None:
                rec["source_domain"] = str(source_domain)
            if target_domain is not None:
                rec["target_domain"] = str(target_domain)
        rec.update(kwargs)
        rec.setdefault("bridge_id", f"br_{uuid.uuid4().hex[:8]}")
        res = self._commit_record(sandbox_id, "add_bridge", rec, force_exempt=force_exempt)
        if res.get("committed"):
            self.plugin_loader.register_bridge(rec, sandbox_id=sandbox_id)
        return res

    def add_symbolic_collection(
        self,
        sandbox_id: str,
        collection_id: Any = None,
        *,
        collection: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if collection is not None:
            rec = _obj_to_dict(collection)
        elif isinstance(collection_id, dict) or hasattr(collection_id, "to_dict"):
            rec = _obj_to_dict(collection_id)
        else:
            rec = {}
            if collection_id is not None:
                rec["collection_id"] = str(collection_id)
        rec.update(kwargs)
        rec.setdefault("collection_id", f"col_{uuid.uuid4().hex[:8]}")
        return self._commit_record(
            sandbox_id, "add_symbolic_collection", rec, force_exempt=force_exempt
        )

    def add_derived_domain(
        self,
        sandbox_id: str,
        domain_id: Any = None,
        *,
        derived_domain: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if derived_domain is not None:
            rec = _obj_to_dict(derived_domain)
        elif isinstance(domain_id, dict) or hasattr(domain_id, "to_dict"):
            rec = _obj_to_dict(domain_id)
        else:
            rec = {}
            if domain_id is not None:
                rec["domain_id"] = str(domain_id)
        rec.update(kwargs)
        rec.setdefault("domain_id", f"dom_{uuid.uuid4().hex[:8]}")
        return self._commit_record(
            sandbox_id, "add_derived_domain", rec, force_exempt=force_exempt
        )

    def add_law_binding(
        self,
        sandbox_id: str,
        law_binding_id: Any = None,
        *,
        law_binding: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if law_binding is not None:
            rec = _obj_to_dict(law_binding)
        elif isinstance(law_binding_id, dict) or hasattr(law_binding_id, "to_dict"):
            rec = _obj_to_dict(law_binding_id)
        else:
            rec = {}
            if law_binding_id is not None:
                rec["law_binding_id"] = str(law_binding_id)
        rec.update(kwargs)
        rec.setdefault("law_binding_id", f"law_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "add_law_binding", rec, force_exempt=force_exempt)

    def add_math_structure(
        self,
        sandbox_id: str,
        structure_id: Any = None,
        *,
        math_structure: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if math_structure is not None:
            rec = _obj_to_dict(math_structure)
        elif isinstance(structure_id, dict) or hasattr(structure_id, "to_dict"):
            rec = _obj_to_dict(structure_id)
        else:
            rec = {}
            if structure_id is not None:
                rec["structure_id"] = str(structure_id)
        rec.update(kwargs)
        rec.setdefault("structure_id", f"ms_{uuid.uuid4().hex[:8]}")
        return self._commit_record(
            sandbox_id, "add_math_structure", rec, force_exempt=force_exempt
        )

    def add_relation_contract(
        self,
        sandbox_id: str,
        contract_id: Any = None,
        *,
        relation_contract: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if relation_contract is not None:
            rec = _obj_to_dict(relation_contract)
        elif isinstance(contract_id, dict) or hasattr(contract_id, "to_dict"):
            rec = _obj_to_dict(contract_id)
        else:
            rec = {}
            if contract_id is not None:
                rec["contract_id"] = str(contract_id)
        rec.update(kwargs)
        rec.setdefault("contract_id", f"rc_{uuid.uuid4().hex[:8]}")
        return self._commit_record(
            sandbox_id, "add_relation_contract", rec, force_exempt=force_exempt
        )

    # ------------------------------------------------------------------
    # Group 5: Events, History & Epistemics
    # ------------------------------------------------------------------

    def add_event(
        self,
        sandbox_id: str,
        event_id: Any = None,
        label: str | None = None,
        *,
        event: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if event is not None:
            rec = _obj_to_dict(event)
        elif isinstance(event_id, dict) or hasattr(event_id, "to_dict"):
            rec = _obj_to_dict(event_id)
        else:
            rec = {}
            if event_id is not None:
                rec["event_id"] = str(event_id)
            if label is not None:
                rec["label"] = str(label)
        rec.update(kwargs)
        rec.setdefault("event_id", f"ev_{uuid.uuid4().hex[:8]}")
        rec.setdefault("label", rec["event_id"])
        return self._commit_record(sandbox_id, "add_event", rec, force_exempt=force_exempt)

    def upsert_scene(
        self,
        sandbox_id: str,
        scene_id: Any = None,
        label: str | None = None,
        *,
        scene: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if scene is not None:
            rec = _obj_to_dict(scene)
        elif isinstance(scene_id, dict) or hasattr(scene_id, "to_dict"):
            rec = _obj_to_dict(scene_id)
        else:
            rec = {}
            if scene_id is not None:
                rec["scene_id"] = str(scene_id)
            if label is not None:
                rec["label"] = str(label)
        rec.update(kwargs)
        rec.setdefault("scene_id", f"scene_{uuid.uuid4().hex[:8]}")
        rec.setdefault("label", rec["scene_id"])
        return self._commit_record(sandbox_id, "upsert_scene", rec, force_exempt=force_exempt)

    def list_scenes(
        self,
        sandbox_id: str,
        *,
        branch_id: str = "main",
        t: float | None = None,
        observer_id: str | None = None,
    ) -> list[dict[str, Any]]:
        snap = self.get_snapshot(sandbox_id)
        # Collect latest non-tombstoned scenes across all branches (not only main)
        scene_rows: dict[tuple[str, str], dict[str, Any]] = {}
        for row in self.store.get_facts(sandbox_id, kind="scenes"):
            key = (str(row.get("record_id") or ""), str(row.get("branch_id") or "main"))
            if row.get("tombstone"):
                scene_rows.pop(key, None)
            else:
                fj = row.get("fact")
                obj = dict(fj) if isinstance(fj, dict) else None
                if isinstance(obj, dict):
                    obj.setdefault("branch_id", key[1])
                    scene_rows[key] = obj
        raw_scenes = list(scene_rows.values()) if scene_rows else [
            s for s in (snap.get("scenes") or []) if isinstance(s, dict)
        ]
        branches = {b.get("branch_id"): b for b in (snap.get("branches") or []) if isinstance(b, dict)}
        cur_branch = str(branch_id or "main")
        branch_obj = branches.get(cur_branch) or {}
        fork_at = branch_obj.get("fork_at_time")
        out: list[dict[str, Any]] = []
        for sc in raw_scenes:
            sc_branch = str(sc.get("branch_id") or "main")
            if sc_branch != cur_branch:
                if cur_branch == "main" or sc_branch != "main":
                    continue
                sc_t = sc.get("t_start")
                if fork_at is not None and sc_t is not None and float(sc_t) > float(fork_at) + 1e-6:
                    continue
            item = dict(sc)
            if observer_id and observer_id != "omniscient":
                beats = []
                for b in (item.get("beats") or []):
                    if not isinstance(b, dict):
                        continue
                    vis = b.get("visible_to_observers")
                    if isinstance(vis, list) and vis and observer_id not in vis:
                        continue
                    beats.append(b)
                item["beats"] = beats
            if t is not None:
                t_val = float(t)
                t_s = item.get("t_start")
                t_e = item.get("t_end")
                item["is_active_at_t"] = bool(
                    (t_s is None or t_val >= float(t_s) - 1e-6)
                    and (t_e is None or t_val <= float(t_e) + 1e-6)
                )
            out.append(item)
        out.sort(key=lambda s: (float(s.get("t_start") or 0.0), str(s.get("scene_id") or "")))
        return out

    def get_scene(
        self,
        sandbox_id: str,
        scene_id: str,
        *,
        branch_id: str = "main",
        t: float | None = None,
        observer_id: str | None = None,
    ) -> dict[str, Any]:
        scenes = self.list_scenes(sandbox_id, branch_id=branch_id, t=t, observer_id=observer_id)
        for sc in scenes:
            if str(sc.get("scene_id")) == str(scene_id):
                return sc
        raise KeyError(f"Scene '{scene_id}' not found in sandbox '{sandbox_id}'")

    def get_event_detail(
        self,
        sandbox_id: str,
        event_id: str,
        *,
        branch_id: str = "main",
        observer_id: str | None = None,
    ) -> dict[str, Any]:
        snap = self.get_snapshot(sandbox_id)
        cur_branch = str(branch_id or "main")
        matched = None
        for ev in (snap.get("events") or []):
            if not isinstance(ev, dict) or str(ev.get("event_id")) != str(event_id):
                continue
            if str(ev.get("branch_id") or "main") == cur_branch:
                matched = dict(ev)
                break
            if matched is None:
                matched = dict(ev)
        if matched is None:
            raise KeyError(f"Event '{event_id}' not found in sandbox '{sandbox_id}'")
        linked_scenes = [
            sc for sc in self.list_scenes(sandbox_id, branch_id=cur_branch, observer_id=observer_id)
            if str(event_id) in [str(x) for x in (sc.get("event_ids") or [])]
        ]
        matched["scenes"] = linked_scenes
        return matched

    def add_read_event(
        self,
        sandbox_id: str,
        read_id: Any = None,
        observer_id: str | None = None,
        target_id: str | None = None,
        at_time: float | None = None,
        *,
        read_event: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if read_event is not None:
            rec = _obj_to_dict(read_event)
        elif isinstance(read_id, dict) or hasattr(read_id, "to_dict"):
            rec = _obj_to_dict(read_id)
        else:
            rec = {}
            if read_id is not None:
                rec["read_id"] = str(read_id)
            if observer_id is not None:
                rec["observer_id"] = str(observer_id)
            if target_id is not None:
                rec["target_id"] = str(target_id)
            if at_time is not None:
                rec["at_time"] = float(at_time)
        rec.update(kwargs)
        rec.setdefault("read_id", f"rd_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "add_read_event", rec, force_exempt=force_exempt)

    def add_claim(
        self,
        sandbox_id: str,
        claim_id: Any = None,
        subject_id: str | None = None,
        predicate: str | None = None,
        value: Any = None,
        source_id: str | None = None,
        *,
        claim: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if claim is not None:
            rec = _obj_to_dict(claim)
        elif isinstance(claim_id, dict) or hasattr(claim_id, "to_dict"):
            rec = _obj_to_dict(claim_id)
        else:
            rec = {}
            if claim_id is not None:
                rec["claim_id"] = str(claim_id)
            if subject_id is not None:
                rec["subject_id"] = str(subject_id)
            if predicate is not None:
                rec["predicate"] = str(predicate)
            if value is not None:
                rec["value"] = value
            if source_id is not None:
                rec["source_id"] = str(source_id)
        rec.update(kwargs)
        rec.setdefault("claim_id", f"cl_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "add_claim", rec, force_exempt=force_exempt)

    def add_stance(
        self,
        sandbox_id: str,
        stance_id: Any = None,
        observer_id: str | None = None,
        target_id: str | None = None,
        stance: str | None = None,
        *,
        epistemic_stance: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if epistemic_stance is not None:
            rec = _obj_to_dict(epistemic_stance)
        elif isinstance(stance_id, dict) or hasattr(stance_id, "to_dict"):
            rec = _obj_to_dict(stance_id)
        else:
            rec = {}
            if stance_id is not None:
                rec["stance_id"] = str(stance_id)
            if observer_id is not None:
                rec["observer_id"] = str(observer_id)
            if target_id is not None:
                rec["target_id"] = str(target_id)
            if stance is not None:
                rec["stance"] = str(stance)
        rec.update(kwargs)
        rec.setdefault("stance_id", f"sta_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "add_stance", rec, force_exempt=force_exempt)

    def add_redaction(
        self,
        sandbox_id: str,
        mask_id: Any = None,
        target_ids: list[str] | None = None,
        *,
        redaction: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if redaction is not None:
            rec = _obj_to_dict(redaction)
        elif isinstance(mask_id, dict) or hasattr(mask_id, "to_dict"):
            rec = _obj_to_dict(mask_id)
        else:
            rec = {}
            if mask_id is not None:
                rec["mask_id"] = str(mask_id)
            if target_ids is not None:
                rec["target_ids"] = list(target_ids)
        rec.update(kwargs)
        rec.setdefault("mask_id", f"msk_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "add_redaction", rec, force_exempt=force_exempt)

    def add_scar(
        self,
        sandbox_id: str,
        scar_id: Any = None,
        observer_id: str | None = None,
        from_revision_id: str | None = None,
        *,
        scar: Any = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if scar is not None:
            rec = _obj_to_dict(scar)
        elif isinstance(scar_id, dict) or hasattr(scar_id, "to_dict"):
            rec = _obj_to_dict(scar_id)
        else:
            rec = {}
            if scar_id is not None:
                rec["scar_id"] = str(scar_id)
            if observer_id is not None:
                rec["observer_id"] = str(observer_id)
            if from_revision_id is not None:
                rec["from_revision_id"] = str(from_revision_id)
        rec.update(kwargs)
        rec.setdefault("scar_id", f"scr_{uuid.uuid4().hex[:8]}")
        return self._commit_record(sandbox_id, "add_scar", rec, force_exempt=force_exempt)

    def fork_branch(
        self,
        sandbox_id: str,
        branch_id: str,
        *,
        parent_branch_id: str = "main",
        fork_at_time: float | None = None,
        label: str = "",
        copy_state: bool = False,
        metadata: dict[str, Any] | None = None,
        force_exempt: bool = False,
    ) -> dict[str, Any]:
        payload = {
            "branch_id": str(branch_id),
            "parent_branch_id": str(parent_branch_id),
            "fork_at_time": fork_at_time,
            "label": label or str(branch_id),
            "copy_state": bool(copy_state),
            "metadata": copy.deepcopy(metadata or {}),
        }
        return self.commit(
            sandbox_id,
            [{"command_type": "fork_branch", "payload": payload}],
            branch_id=str(parent_branch_id),
            force_exempt=force_exempt,
        )

    def merge_branch(
        self,
        sandbox_id: str,
        source_branch_id: str,
        *,
        merge_target_branch_id: str = "main",
        merge_policy: str = "select_winner",
        merge_at_time: float | None = None,
        materialize_merge: bool = True,
        winner_branch_id: str | None = None,
        force_exempt: bool = False,
    ) -> dict[str, Any]:
        payload = {
            "source_branch_id": str(source_branch_id),
            "merge_target_branch_id": str(merge_target_branch_id),
            "merge_policy": str(merge_policy),
            "merge_at_time": merge_at_time,
            "materialize_merge": bool(materialize_merge),
            "winner_branch_id": winner_branch_id,
        }
        return self.commit(
            sandbox_id,
            [{"command_type": "merge_branch", "payload": payload}],
            branch_id=str(merge_target_branch_id),
            force_exempt=force_exempt,
        )

    def create_revision(
        self,
        sandbox_id: str,
        revision_id: str,
        *,
        parent_revision_id: str | None = "rev_0",
        at_time: float | None = None,
        triggered_by_event_id: str | None = None,
        label: str = "",
        branch_id: str = "main",
        clone_from_revision_id: str | None = None,
        clone_parent: bool = False,
        metadata: dict[str, Any] | None = None,
        force_exempt: bool = False,
    ) -> dict[str, Any]:
        payload = {
            "revision_id": str(revision_id),
            "parent_revision_id": parent_revision_id,
            "at_time": at_time,
            "triggered_by_event_id": triggered_by_event_id,
            "label": label or str(revision_id),
            "branch_id": str(branch_id),
            "clone_from_revision_id": clone_from_revision_id,
            "clone_parent": bool(clone_parent),
            "metadata": copy.deepcopy(metadata or {}),
        }
        return self.commit(
            sandbox_id,
            [{"command_type": "create_revision", "payload": payload}],
            branch_id=str(branch_id),
            revision_id=str(parent_revision_id or "rev_0"),
            force_exempt=force_exempt,
        )

    def downgrade_to_plane(
        self,
        sandbox_id: str,
        target_id: str,
        target_plane_id: str,
        *,
        target_kind: str | None = None,
        observer_id: str | None = None,
        cascade_related: bool = True,
        related_record_ids: list[str] | None = None,
        branch_id: str = "main",
        revision_id: str = "rev_0",
        reason: str = "downgrade_to_plane",
        force_exempt: bool = False,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "target_id": str(target_id),
            "target_plane_id": str(target_plane_id),
            "branch_id": str(branch_id),
            "revision_id": str(revision_id),
            "reason": str(reason),
            "cascade_related": bool(cascade_related),
        }
        if target_kind is not None:
            payload["target_kind"] = str(target_kind)
        if observer_id is not None:
            payload["observer_id"] = str(observer_id)
        if related_record_ids is not None:
            payload["related_record_ids"] = [str(x) for x in related_record_ids]
        return self.commit(
            sandbox_id,
            [{"command_type": "downgrade_to_plane", "payload": payload}],
            branch_id=str(branch_id),
            revision_id=str(revision_id),
            force_exempt=force_exempt,
        )

    def set_temporal_regime(
        self,
        sandbox_id: str,
        domain_id: Any = None,
        regime: str = "linear",
        *,
        temporal_regime: Any = None,
        time_dilation_rate: float = 1.0,
        coupling_rule: dict[str, Any] | None = None,
        metadata: dict[str, Any] | None = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if temporal_regime is not None:
            rec = _obj_to_dict(temporal_regime)
        elif isinstance(domain_id, dict) or hasattr(domain_id, "to_dict"):
            rec = _obj_to_dict(domain_id)
        else:
            rec = {
                "domain_id": str(domain_id or "default"),
                "regime": str(regime),
                "time_dilation_rate": float(time_dilation_rate),
                "coupling_rule": copy.deepcopy(coupling_rule or {}),
                "metadata": copy.deepcopy(metadata or {}),
            }
        rec.update(kwargs)
        return self._commit_record(
            sandbox_id, "set_temporal_regime", rec, force_exempt=force_exempt
        )

    def set_order_structure(
        self,
        sandbox_id: str,
        order_id: Any = None,
        kind: str = "discrete",
        *,
        order_structure: Any = None,
        items: list[dict[str, Any]] | None = None,
        dense_rule: dict[str, Any] | None = None,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        if order_structure is not None:
            rec = _obj_to_dict(order_structure)
        elif isinstance(order_id, dict) or hasattr(order_id, "to_dict"):
            rec = _obj_to_dict(order_id)
        else:
            rec = {
                "order_id": str(order_id or f"ord_{uuid.uuid4().hex[:8]}"),
                "kind": str(kind),
                "items": copy.deepcopy(items or []),
                "dense_rule": copy.deepcopy(dense_rule or {}),
            }
        rec.update(kwargs)
        return self._commit_record(
            sandbox_id, "set_order_structure", rec, force_exempt=force_exempt
        )

    # ------------------------------------------------------------------
    # Group 6: Write Bus (Rehearse / Commit)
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
    ) -> dict[str, Any]:
        resolved = self._resolve_command_plugins(commands)
        return self.command_bus.rehearse(
            sandbox_id,
            resolved,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
            scope_ref=scope_ref,
            seed=seed,
            exemption_proofs=exemption_proofs,
            conflict_policy=conflict_policy,
            max_steps=max_steps,
            time_budget_ms=time_budget_ms,
            include_snapshot=include_snapshot,
        )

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
    ) -> dict[str, Any]:
        resolved = self._resolve_command_plugins(commands)
        return self.command_bus.commit(
            sandbox_id,
            resolved,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
            scope_ref=scope_ref,
            seed=seed,
            exemption_proofs=exemption_proofs,
            force_exempt=force_exempt,
            conflict_policy=conflict_policy,
            max_steps=max_steps,
            time_budget_ms=time_budget_ms,
        )

    # ------------------------------------------------------------------
    # Group 7: Projections (all 9 canonical views)
    # ------------------------------------------------------------------

    def view_scene(
        self,
        sandbox_id: str,
        *,
        t: float | None = None,
        axis_mode: str = "world_time",
        branch_id: str = "main",
        revision_id: str | None = None,
        compare_revision_id: str | None = None,
        observer_id: str = "omniscient",
        root_id: str | None = None,
        w_slice: float | None = None,
        depth_budget: int = 12,
    ) -> dict[str, Any]:
        snap = self.get_snapshot(sandbox_id)
        scene = project_scene(
            snap,
            t=t,
            axis_mode=axis_mode,
            branch_id=branch_id,
            revision_id=revision_id,
            compare_revision_id=compare_revision_id,
            observer_id=observer_id,
            root_id=root_id,
            w_slice=w_slice,
            depth_budget=depth_budget,
        )
        if scene.get("backdrop") and hasattr(self.backdrop_registry, "resolve_backdrop"):
            try:
                resolved_bd = self.backdrop_registry.resolve_backdrop(
                    scene["backdrop"],
                    registries=snap.get("registries"),
                )
            except TypeError:
                resolved_bd = self.backdrop_registry.resolve_backdrop(scene["backdrop"])
            scene["backdrop"] = resolved_bd
            scene["backdrop_spec"] = resolved_bd
        return scene

    def view_diff(
        self,
        sandbox_id: str,
        *,
        t_from: float = 0.0,
        t_to: float = 1.0,
        branch_id: str = "main",
        revision_id: str | None = None,
        to_branch_id: str | None = None,
        to_revision_id: str | None = None,
        observer_id: str = "omniscient",
    ) -> dict[str, Any]:
        snap = self.get_snapshot(sandbox_id)
        return project_temporal_diff(
            snap,
            t_from=t_from,
            t_to=t_to,
            branch_id=branch_id,
            revision_id=revision_id,
            to_branch_id=to_branch_id,
            to_revision_id=to_revision_id,
            observer_id=observer_id,
        )

    def view_multiverse(
        self,
        sandbox_id: str,
        *,
        observer_id: str = "omniscient",
    ) -> dict[str, Any]:
        snap = self.get_snapshot(sandbox_id)
        return project_multiverse(snap, observer_id=observer_id)

    def view_slice(
        self,
        sandbox_id: str,
        *,
        axis: str = "xyt",
        branch_id: str = "main",
        revision_id: str | None = None,
        observer_id: str = "omniscient",
        t_min: float | None = None,
        t_max: float | None = None,
        w_slice: float = 0.0,
    ) -> dict[str, Any]:
        snap = self.get_snapshot(sandbox_id)
        return project_slice(
            snap,
            axis=axis,
            branch_id=branch_id,
            revision_id=revision_id,
            observer_id=observer_id,
            t_min=t_min,
            t_max=t_max,
            w_slice=w_slice,
        )

    def unfold_fractal(
        self,
        sandbox_id: str,
        *,
        generator_id: str,
        depth: int = 2,
        path: str = "",
        window_limit: int = 32,
    ) -> dict[str, Any]:
        snap = self.get_snapshot(sandbox_id)
        return _project_unfold_fractal(
            snap,
            generator_id=generator_id,
            depth=depth,
            path=path,
            window_limit=window_limit,
        )

    def view_entity(
        self,
        sandbox_id: str,
        entity_id: str,
        *,
        t: float | None = None,
        branch_id: str = "main",
        revision_id: str | None = None,
        observer_id: str = "omniscient",
    ) -> dict[str, Any]:
        snap = self.get_snapshot(sandbox_id)
        return project_entity_lens(
            snap,
            entity_id=entity_id,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
            observer_id=observer_id,
        )

    def view_provenance(
        self,
        sandbox_id: str,
        entity_id: str,
        *,
        branch_id: str | None = None,
        revision_id: str | None = None,
        t: float | None = None,
    ) -> dict[str, Any]:
        snap = self.get_snapshot(sandbox_id)
        return _call_with_supported_kwargs(
            project_provenance,
            snap,
            entity_id=entity_id,
            branch_id=branch_id,
            revision_id=revision_id,
            t=t,
        )

    def view_factions(
        self,
        sandbox_id: str,
        *,
        t: float | None = None,
        branch_id: str = "main",
        revision_id: str | None = None,
        observer_id: str = "omniscient",
    ) -> dict[str, Any]:
        snap = self.get_snapshot(sandbox_id)
        return _call_with_supported_kwargs(
            project_factions,
            snap,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
            observer_id=observer_id,
        )

    def view_order(
        self,
        sandbox_id: str,
        *,
        order_id: str | None = None,
        start: float = 0.0,
        end: float = 10.0,
        samples: int = 16,
        branch_id: str | None = None,
        revision_id: str | None = None,
    ) -> dict[str, Any]:
        snap = self.get_snapshot(sandbox_id)
        return _call_with_supported_kwargs(
            project_order_window,
            snap,
            order_id=order_id,
            start=start,
            end=end,
            samples=samples,
            branch_id=branch_id,
            revision_id=revision_id,
        )

    # ------------------------------------------------------------------
    # Group 8: Writer Brain & Chapters
    # ------------------------------------------------------------------

    def _active_brief_adapters(
        self,
        snapshot: dict[str, Any],
        *,
        sandbox_id: str | None = None,
    ) -> list[Any]:
        eff_sid = sandbox_id if sandbox_id is not None else (snapshot.get("sandbox_id") or None)
        mounted_ids = {
            str(p.get("plugin_id"))
            for p in (snapshot.get("plugins") or [])
            if isinstance(p, dict) and str(p.get("status", "active")) == "active"
        }
        adapters: list[Any] = []
        seen_ids: set[int] = set()
        for entry in self.plugin_loader.get_brief_adapters(sandbox_id=eff_sid):
            pid = str(entry.get("plugin_id") or "")
            adapter = entry.get("adapter")
            if adapter is None:
                continue
            if mounted_ids and pid not in mounted_ids:
                continue
            if id(adapter) not in seen_ids:
                seen_ids.add(id(adapter))
                adapters.append(adapter)
        for pid in mounted_ids:
            cat = self.get_catalog_plugin(pid)
            if cat is None:
                continue
            for adapter in cat.brief_adapters:
                if adapter is not None and id(adapter) not in seen_ids:
                    seen_ids.add(id(adapter))
                    adapters.append(adapter)
        return adapters

    def compile_writing_brief(
        self,
        sandbox_id: str,
        *,
        observer_id: str | None = None,
        pov_observer_id: str | None = None,
        t: float | None = None,
        branch_id: str = "main",
        revision_id: str | None = None,
        focus_entity_ids: list[str] | None = None,
        chapter_id: str | None = None,
        target_container_id: str | None = None,
        query_vector: list[float] | tuple[float, ...] | None = None,
        vector_model_id: str = "default",
        vector_top_k: int = 5,
    ) -> dict[str, Any]:
        eff_observer = str(pov_observer_id or observer_id or "omniscient")
        snap = self.get_snapshot(sandbox_id)
        graph = self.graph_cache.get_or_build(
            sandbox_id, snap, branch_id=branch_id, revision_id=revision_id, t=t
        )
        focus_ids = list(focus_entity_ids) if focus_entity_ids else []
        if target_container_id and str(target_container_id) not in focus_ids:
            focus_ids.append(str(target_container_id))
        adapters = self._active_brief_adapters(snap, sandbox_id=sandbox_id)

        compiler = _optional_import("world_sandbox.writer.brief_compiler", "compile_writing_brief")
        if callable(compiler):
            vec_hits: list[dict[str, Any]] = []
            if query_vector is not None:
                vec_hits = self.search_vectors(
                    sandbox_id,
                    query_vector,
                    model_id=vector_model_id,
                    top_k=vector_top_k,
                )
            res = compiler(
                snap,
                observer_id=eff_observer,
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
                focus_entity_ids=focus_ids or None,
                chapter_id=chapter_id,
                brief_adapters=adapters,
                graph_index=graph,
                target_container_id=target_container_id,
                vector_hits=vec_hits,
            )
            if isinstance(res, dict):
                res.setdefault("sandbox_id", sandbox_id)
                res.setdefault("pov_observer_id", eff_observer)
                res.setdefault("observer_id", eff_observer)
                return res

        # Pure structural fallback if brief_compiler module is not yet present
        scene = project_scene(
            snap,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
            observer_id=eff_observer,
        )
        return {
            "sandbox_id": sandbox_id,
            "observer_id": eff_observer,
            "pov_observer_id": eff_observer,
            "t": scene["query"]["t"],
            "branch_id": branch_id,
            "revision_id": scene["query"]["revision_id"],
            "chapter_id": chapter_id,
            "summary": f"Scene context for {eff_observer} at t={scene['query']['t']}",
            "known_facts": [f"{n['name']} ({n['entity_type']})" for n in scene["nodes"][:12]],
            "anti_spoiler_guards": [],
            "constraints": [f"Law {law['rule_profile_id']}@{law['scope_ref']}" for law in scene["active_laws"]],
            "participants": [{"id": n["id"], "name": n["name"]} for n in scene["nodes"][:12]],
            "residual_scars": scene["active_scars"],
            "plugin_summaries": [],
            "prompt_text": f"Observer={eff_observer}, t={scene['query']['t']}, nodes={len(scene['nodes'])}",
            "receipt": scene["receipt"],
        }

    def check_scene_feasibility(
        self,
        sandbox_id: str,
        proposed_commands: list[dict[str, Any]] | None = None,
        *,
        observer_id: str | None = None,
        pov_observer_id: str | None = None,
        t: float | None = None,
        branch_id: str = "main",
        revision_id: str | None = None,
        chapter_id: str | None = None,
        target_container_id: str | None = None,
        proposed_action: str | None = None,
    ) -> dict[str, Any]:
        eff_observer = str(pov_observer_id or observer_id or "omniscient")
        snap = self.get_snapshot(sandbox_id)

        cmds = list(proposed_commands) if proposed_commands is not None else []
        if not cmds:
            if target_container_id and eff_observer != "omniscient":
                cmds.append(
                    {
                        "command_type": "set_anchor",
                        "payload": {
                            "anchor_id": f"probe_anc_{uuid.uuid4().hex[:8]}",
                            "entity_id": eff_observer,
                            "container_id": str(target_container_id),
                            "valid_from": t,
                            "branch_id": branch_id,
                            "revision_id": revision_id or "rev_0",
                        },
                    }
                )
            if proposed_action:
                cmds.append(
                    {
                        "command_type": "add_event",
                        "payload": {
                            "event_id": f"probe_ev_{uuid.uuid4().hex[:8]}",
                            "label": str(proposed_action),
                            "scope_entity_id": target_container_id or (
                                eff_observer if eff_observer != "omniscient" else None
                            ),
                            "participant_ids": (
                                [eff_observer] if eff_observer != "omniscient" else []
                            ),
                            "occurred_at": t,
                            "branch_id": branch_id,
                            "revision_id": revision_id or "rev_0",
                            "metadata": {"chapter_id": chapter_id} if chapter_id else {},
                        },
                    }
                )

        checker = _optional_import("world_sandbox.writer.feasibility", "check_scene_feasibility")
        if callable(checker):
            res = checker(
                snap,
                cmds,
                evaluator_pipeline=self.evaluator_pipeline,
                command_bus=self.command_bus,
                sandbox_id=sandbox_id,
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
                observer_id=eff_observer,
            )
            if isinstance(res, dict):
                res.setdefault("feasible", bool(res.get("ok", True)))
                res.setdefault("ok", bool(res.get("feasible", True)))
                return res

        rehearsal = self.rehearse(
            sandbox_id,
            cmds,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
        )
        return {
            "sandbox_id": sandbox_id,
            "feasible": bool(rehearsal["ok"]),
            "ok": bool(rehearsal["ok"]),
            "diagnostics": rehearsal["diagnostics"],
            "proposals": rehearsal["proposals"],
            "receipt": rehearsal["receipt"],
            "checked_commands": len(cmds),
        }

    def propose_chapter_delta(
        self,
        sandbox_id: str,
        *,
        chapter_id: str,
        summary_commands: list[dict[str, Any]],
        t: float | None = None,
        branch_id: str = "main",
        revision_id: str | None = None,
    ) -> dict[str, Any]:
        snap = self.get_snapshot(sandbox_id)
        proposer = _optional_import("world_sandbox.writer.feasibility", "propose_chapter_delta")
        if callable(proposer):
            res = proposer(
                snap,
                chapter_id=chapter_id,
                summary_commands=summary_commands,
                t=t,
                branch_id=branch_id,
                revision_id=revision_id,
                evaluator_pipeline=self.evaluator_pipeline,
            )
            if isinstance(res, dict):
                return res

        rehearsal = self.rehearse(
            sandbox_id,
            summary_commands,
            t=t,
            branch_id=branch_id,
            revision_id=revision_id,
        )
        return {
            "sandbox_id": sandbox_id,
            "chapter_id": str(chapter_id),
            "commands": copy.deepcopy(summary_commands),
            "ok": bool(rehearsal["ok"]),
            "diagnostics": rehearsal["diagnostics"],
            "proposals": rehearsal["proposals"],
            "receipt": rehearsal["receipt"],
        }

    def upsert_chapter(
        self,
        sandbox_id: str,
        chapter_id: str,
        *,
        title: str = "",
        summary: str = "",
        order_key: float | None = None,
        world_time: float | None = None,
        branch_id: str = "main",
        revision_id: str = "rev_0",
        entity_ids: list[str] | None = None,
        event_ids: list[str] | None = None,
        content: str = "",
        metadata: dict[str, Any] | None = None,
        sync_status: str = "DIRTY",
        sync_order_structure: bool = True,
        force_exempt: bool = False,
        **kwargs: Any,
    ) -> dict[str, Any]:
        mm = self.manuscript_manager
        if (
            mm is not None
            and hasattr(mm, "load_from_snapshot")
            and hasattr(mm, "upsert_chapter")
            and hasattr(mm, "to_commands")
        ):
            try:
                snap = self.get_snapshot(sandbox_id)
            except KeyError:
                snap = {}
            mm.load_from_snapshot(snap)
            existing = mm.get_chapter(str(chapter_id)) if hasattr(mm, "get_chapter") else None
            managed = mm.upsert_chapter(
                str(chapter_id),
                title=title,
                content=content,
                world_time=world_time,
                order_key=order_key,
                entity_ids=entity_ids,
                event_ids=event_ids,
                branch_id=str(branch_id),
                revision_id=str(revision_id),
                sync_status=sync_status,
                metadata=metadata,
            )
            eff_summary = (
                str(summary)
                if summary != ""
                else str(existing.get("summary") or "") if isinstance(existing, dict) else ""
            )
            managed["summary"] = eff_summary
            if kwargs:
                extra = copy.deepcopy(kwargs)
                extra.pop("chapter_id", None)
                managed.update(extra)
            if isinstance(getattr(mm, "_chapters", None), dict) and str(chapter_id) in mm._chapters:
                mm._chapters[str(chapter_id)] = copy.deepcopy(managed)
            cmds = mm.to_commands(
                str(chapter_id),
                sync_order_structure=bool(sync_order_structure),
            )
            if cmds and cmds[0].get("command_type") == "upsert_chapter":
                cmds[0]["payload"] = copy.deepcopy(managed)
            return self.commit(
                sandbox_id,
                cmds,
                branch_id=str(branch_id),
                revision_id=str(revision_id),
                force_exempt=force_exempt,
            )

        rec: dict[str, Any] = {
            "chapter_id": str(chapter_id),
            "title": str(title or chapter_id),
            "summary": str(summary),
            "order_key": float(order_key) if order_key is not None else None,
            "world_time": float(world_time) if world_time is not None else None,
            "branch_id": str(branch_id),
            "revision_id": str(revision_id),
            "entity_ids": list(entity_ids or []),
            "event_ids": list(event_ids or []),
            "content": str(content),
            "sync_status": str(sync_status),
            "metadata": copy.deepcopy(metadata or {}),
        }
        rec.update(kwargs)
        return self._commit_record(sandbox_id, "upsert_chapter", rec, force_exempt=force_exempt)

    def list_chapters(self, sandbox_id: str) -> list[dict[str, Any]]:
        snap = self.get_snapshot(sandbox_id)
        chapters = list(snap.get("chapters") or [])
        chapters.sort(
            key=lambda c: (
                float(c["order_key"]) if c.get("order_key") is not None else float("inf"),
                str(c.get("chapter_id") or ""),
            )
        )
        return copy.deepcopy(chapters)

    # ------------------------------------------------------------------
    # Group 9: Cross-domain Bridge Translation & Plugin Lifecycle
    # ------------------------------------------------------------------

    def translate_cross_domain(
        self,
        sandbox_id: str,
        attrs: dict[str, Any],
        source_domain: str,
        target_domain: str,
        *,
        bridge: Any = None,
        dormant_attrs: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        snap = self.get_snapshot(sandbox_id)
        active, dormant, receipt = self.plugin_loader.translate_cross_domain(
            attrs,
            source_domain,
            target_domain,
            bridge=bridge,
            snapshot=snap,
            dormant_attrs=dormant_attrs,
            sandbox_id=sandbox_id,
        )
        receipt_dict = (
            receipt.to_dict()
            if isinstance(receipt, EvaluationReceipt) or hasattr(receipt, "to_dict")
            else dict(receipt)
        )
        return {
            "sandbox_id": sandbox_id,
            "source_domain": str(source_domain),
            "target_domain": str(target_domain),
            "active_attrs": active,
            "dormant_opaque": dormant,
            "receipt": receipt_dict,
        }

    def mount_plugin(
        self,
        sandbox_id: str,
        plugin_or_id: str | Path | dict[str, Any] | PluginBundle,
        *,
        config: dict[str, Any] | None = None,
        trusted: bool = False,
        allowed_roots: list[str | Path] | None = None,
        force_exempt: bool = False,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"trusted": bool(trusted)}
        if allowed_roots is not None:
            payload["allowed_roots"] = allowed_roots
        if isinstance(plugin_or_id, PluginBundle):
            bundle_copy = copy.deepcopy(plugin_or_id)
            if config:
                bundle_copy.metadata = {**bundle_copy.metadata, "config": copy.deepcopy(config)}
            payload["bundle"] = bundle_copy
        elif isinstance(plugin_or_id, dict):
            payload["manifest"] = copy.deepcopy(plugin_or_id)
            if config:
                payload["config"] = copy.deepcopy(config)
        elif isinstance(plugin_or_id, Path):
            payload["source"] = str(plugin_or_id)
        else:
            pid = str(plugin_or_id).strip()
            cat = self.get_catalog_plugin(pid)
            if cat is not None:
                bundle_copy = copy.deepcopy(cat)
                if config:
                    bundle_copy.metadata = {**bundle_copy.metadata, "config": copy.deepcopy(config)}
                payload["bundle"] = bundle_copy
            else:
                payload["source"] = pid
                payload["plugin_id"] = pid
                if config:
                    payload["config"] = copy.deepcopy(config)

        return self.commit(
            sandbox_id,
            [{"command_type": "mount_plugin", "payload": payload}],
            force_exempt=force_exempt,
        )

    def unmount_plugin(
        self,
        sandbox_id: str,
        plugin_id: str,
        *,
        reason: str = "unmounted",
        force_exempt: bool = False,
    ) -> dict[str, Any]:
        return self.commit(
            sandbox_id,
            [
                {
                    "command_type": "unmount_plugin",
                    "payload": {"plugin_id": str(plugin_id), "reason": str(reason)},
                }
            ],
            force_exempt=force_exempt,
        )

    def get_plugin_projections(
        self, sandbox_id: str | None = None, *, snapshot: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        """Return Slot 4 query projections registered by active plugins in `sandbox_id`.

        Pass `snapshot` when the caller already folded the world once; `list_plugins` would
        otherwise fold the same 7970-fact ledger three times for a single request.
        """
        projections = self.plugin_loader.get_query_projections(sandbox_id=sandbox_id)
        if sandbox_id is not None:
            snap = snapshot if snapshot is not None else self.get_snapshot(sandbox_id)
            for p in snap.get("plugins") or []:
                if not isinstance(p, dict) or str(p.get("status", "active")) != "active":
                    continue
                pid = str(p.get("plugin_id") or "")
                if not pid:
                    continue
                bundle = self.plugin_loader.get_plugin(pid, sandbox_id=sandbox_id)
                if bundle is None:
                    bundle = self.get_catalog_plugin(pid)
                if bundle is not None:
                    for proj_name, proj_fn in bundle.query_projections.items():
                        pname = str(proj_name)
                        if pname not in projections:
                            projections[pname] = {"plugin_id": pid, "projection": proj_fn}
        return projections

    def get_plugin_visual_metadata(
        self, sandbox_id: str | None = None, *, snapshot: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        """Return Slot 6 visual/lens metadata keyed by plugin_id for `sandbox_id`."""
        visual_meta = self.plugin_loader.get_visual_metadata(sandbox_id=sandbox_id)
        if sandbox_id is not None:
            snap = snapshot if snapshot is not None else self.get_snapshot(sandbox_id)
            for p in snap.get("plugins") or []:
                if not isinstance(p, dict) or str(p.get("status", "active")) != "active":
                    continue
                pid = str(p.get("plugin_id") or "")
                if not pid or pid in visual_meta:
                    continue
                vm = p.get("visual_metadata")
                if isinstance(vm, dict) and vm:
                    visual_meta[pid] = copy.deepcopy(vm)
                else:
                    cat = self.get_catalog_plugin(pid)
                    if cat is not None and cat.visual_metadata:
                        visual_meta[pid] = copy.deepcopy(cat.visual_metadata)
        return visual_meta

    def list_plugins(self, sandbox_id: str | None = None) -> dict[str, Any]:
        self.refresh_plugin_catalog()
        mounted: list[dict[str, Any]] = []
        active_ids: set[str] = set()
        snap: dict[str, Any] | None = None

        if sandbox_id is not None:
            snap = self.get_snapshot(sandbox_id)
            for p in snap.get("plugins") or []:
                if isinstance(p, dict):
                    entry = copy.deepcopy(p)
                    pid = str(entry.get("plugin_id") or "")
                    if pid:
                        bundle = self.plugin_loader.get_plugin(pid, sandbox_id=sandbox_id)
                        if bundle is None and str(entry.get("status", "active")) == "active":
                            bundle = self.get_catalog_plugin(pid)
                        if bundle is not None:
                            entry.setdefault(
                                "query_projections",
                                sorted(str(k) for k in bundle.query_projections.keys()),
                            )
                            if not entry.get("visual_metadata") and bundle.visual_metadata:
                                entry["visual_metadata"] = copy.deepcopy(bundle.visual_metadata)
                        else:
                            entry.setdefault("query_projections", [])
                            entry.setdefault("visual_metadata", {})
                    mounted.append(entry)
                    if str(entry.get("status", "active")) == "active" and pid:
                        active_ids.add(pid)
        else:
            for bundle in self.plugin_loader.list_plugins():
                mounted.append(bundle.to_manifest_dict())
                active_ids.add(bundle.plugin_id)

        projections = self.get_plugin_projections(sandbox_id, snapshot=snap if sandbox_id is not None else None)
        visual_meta = self.get_plugin_visual_metadata(sandbox_id, snapshot=snap if sandbox_id is not None else None)

        available: list[dict[str, Any]] = []
        for pid in sorted(self._plugin_catalog.keys()):
            if pid not in active_ids:
                available.append(self._plugin_catalog[pid].to_manifest_dict())

        return {
            "sandbox_id": sandbox_id,
            "mounted": mounted,
            "available": available,
            "plugins": mounted,
            "query_projections": sorted(projections.keys()),
            "visual_metadata": visual_meta,
        }


    # ------------------------------------------------------------------
    # Staging queue & float16 vector search wrappers
    # ------------------------------------------------------------------

    def stage_commands(
        self,
        sandbox_id: str,
        commands: list[dict[str, Any]],
        *,
        reason: str = "",
        confidence: float | None = None,
        metadata: dict[str, Any] | None = None,
        staging_id: str | None = None,
    ) -> dict[str, Any]:
        """Park candidate commands in staging for human/high-risk review before canonical commit."""
        return self.store.add_staging_item(
            sandbox_id,
            commands,
            reason=reason,
            confidence=confidence,
            metadata=metadata,
            staging_id=staging_id,
        )

    def list_staging(
        self,
        sandbox_id: str,
        *,
        status: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        """List staged command batches for a sandbox."""
        return self.store.list_staging_items(sandbox_id, status=status, limit=limit)

    def approve_staging(
        self,
        sandbox_id: str,
        staging_id: str,
        *,
        resolution_note: str = "approved",
        force_exempt: bool = False,
        exemption_proofs: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        """Approve a staged batch and commit it atomically through the single write gateway."""
        item = self.store.get_staging_item(sandbox_id, staging_id)
        if item is None:
            raise ValueError(f"Staging item '{staging_id}' not found in sandbox '{sandbox_id}'")
        if item["status"] != "pending":
            raise ValueError(f"Staging item '{staging_id}' is already '{item['status']}'")
        res = self.commit(
            sandbox_id,
            item["commands"],
            force_exempt=force_exempt,
            exemption_proofs=exemption_proofs,
        )
        if res.get("committed"):
            self.store.update_staging_status(
                sandbox_id,
                staging_id,
                "approved",
                resolution_note=resolution_note,
            )
        return {"staging_id": staging_id, "commit_result": res}

    def reject_staging(
        self,
        sandbox_id: str,
        staging_id: str,
        *,
        resolution_note: str = "rejected",
    ) -> bool:
        """Reject a staged batch without touching canonical facts."""
        return self.store.update_staging_status(
            sandbox_id,
            staging_id,
            "rejected",
            resolution_note=resolution_note,
        )

    def upsert_vector(
        self,
        sandbox_id: str,
        kind: str,
        record_id: str,
        vector: list[float] | tuple[float, ...],
        *,
        model_id: str = "default",
    ) -> dict[str, Any]:
        """Store a float16 embedding vector alongside canonical facts."""
        return self.store.upsert_vector(sandbox_id, kind, record_id, vector, model_id=model_id)

    def search_vectors(
        self,
        sandbox_id: str,
        query_vector: list[float] | tuple[float, ...],
        *,
        model_id: str = "default",
        kinds: list[str] | None = None,
        allowed_record_ids: set[str] | list[str] | None = None,
        top_k: int = 10,
    ) -> list[dict[str, Any]]:
        """Run symbol-filtered float16 cosine similarity search (gracefully returns [] if empty)."""
        return self.store.search_vectors(
            sandbox_id,
            query_vector,
            model_id=model_id,
            kinds=kinds,
            allowed_record_ids=allowed_record_ids,
            top_k=top_k,
        )

    def evaluate_partial_order(
        self,
        sandbox_id: str,
        *,
        events: list[dict[str, Any]] | None = None,
        order_edges: list[dict[str, Any]] | None = None,
        query_pairs: list[tuple[str, str]] | list[list[str]] | None = None,
    ) -> dict[str, Any]:
        """Evaluate causal/temporal partial order (before/after/overlaps/incomparable + cycle check)."""
        from world_sandbox.kernel.temporal import evaluate_partial_order as _eval_po

        if events is None or order_edges is None:
            snap = self.get_snapshot(sandbox_id)
            if events is None:
                events = [ev for ev in (snap.get("events") or []) if isinstance(ev, dict)]
            if order_edges is None:
                order_edges = [
                    e
                    for e in (snap.get("edges") or [])
                    if isinstance(e, dict)
                    and str(e.get("relation") or e.get("relation_type") or e.get("contract_id") or e.get("kind") or "").lower()
                    in ("causes", "precedes", "before", "triggers", "causal_precedence", "after", "caused_by", "follows", "same_instant", "simultaneous", "overlaps", "during")
                ]
        norm_pairs = (
            [(str(p[0]), str(p[1])) for p in query_pairs if isinstance(p, (list, tuple)) and len(p) == 2]
            if query_pairs is not None
            else None
        )
        return _eval_po(events=events, order_edges=order_edges, query_pairs=norm_pairs)
