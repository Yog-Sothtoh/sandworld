"""Immutable append-only SQLite (WAL + FTS5) single source of truth for WorldSandbox V3.

Zone A pure infrastructure adapter:
- Strictly append-only `facts` ledger with auto-increment `tx_seq` and SQLite triggers
  prohibiting UPDATE and DELETE on historical fact rows.
- Exact `_ID_KEYS` resolution order + kind-aware primary key lookup so multiple bindings,
  anchors, capabilities, proper-time steps, and state records on one entity never collide.
- Snapshot folding keyed by `(kind, record_id, branch_id, revision_id)` yielding clean flat
  record dicts (never wrapped in nested `{"payload": ...}` envelopes).
- Plugin extension versioning (`plugin_id`, `plugin_semver`, `schema_version`), explicit
  audited schema migration, lossless `plugin_absent_opaque` degradation on unmount,
  snapshot checkpoints / append-only rollback, FTS5 search, and portable JSON export/import.
"""

from __future__ import annotations

import base64
import copy
import hashlib
import json
import math
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from world_sandbox.kernel.ports import FactStorePort


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# Exact resolution priority mandated by v3_api_contract.md Section 3:
# specific record IDs BEFORE generic entity_id / handle_id / id.
_ID_KEYS: tuple[str, ...] = (
    "binding_id",
    "anchor_id",
    "capability_id",
    "state_id",
    "step_id",
    "edge_id",
    "hyperedge_id",
    "morphism_id",
    "bridge_id",
    "claim_id",
    "stance_id",
    "mask_id",
    "scar_id",
    "event_id",
    "read_id",
    "lineage_id",
    "law_binding_id",
    "collection_id",
    "frame_id",
    "manifold_id",
    "branch_id",
    "revision_id",
    "order_id",
    "structure_id",
    "contract_id",
    "plugin_id",
    "chapter_id",
    "arc_id",
    "transition_id",
    "domain_id",
    "entity_id",
    "handle_id",
    "id",
)

# Authoritative primary ID key per canonical collection kind so context fields like
# `branch_id` / `revision_id` / `domain_id` on an entity record never shadow `entity_id`.
_KIND_PRIMARY_ID_KEY: dict[str, str] = {
    "entities": "entity_id",
    "capabilities": "capability_id",
    "spatial_anchors": "anchor_id",
    "states": "state_id",
    "visual_bindings": "binding_id",
    "edges": "edge_id",
    "hyperedges": "hyperedge_id",
    "morphisms": "morphism_id",
    "bridges": "bridge_id",
    "events": "event_id",
    "read_events": "read_id",
    "claims": "claim_id",
    "stances": "stance_id",
    "redactions": "mask_id",
    "scars": "scar_id",
    "branches": "branch_id",
    "revisions": "revision_id",
    "temporal_regimes": "domain_id",
    "order_structures": "order_id",
    "scale_frames": "frame_id",
    "manifolds": "manifold_id",
    "proper_time_steps": "step_id",
    "lineages": "lineage_id",
    "symbolic_collections": "collection_id",
    "derived_domains": "domain_id",
    "law_bindings": "law_binding_id",
    "math_structures": "structure_id",
    "relation_contracts": "contract_id",
    "plugins": "plugin_id",
    "chapters": "chapter_id",
    "narrative_arcs": "arc_id",
    "scene_transitions": "transition_id",
    "scenes": "scene_id",
}

_CONTEXT_ONLY_KEYS: frozenset[str] = frozenset({"branch_id", "revision_id", "domain_id"})

CANONICAL_COLLECTIONS: tuple[str, ...] = (
    "entities",
    "capabilities",
    "spatial_anchors",
    "states",
    "visual_bindings",
    "edges",
    "hyperedges",
    "morphisms",
    "bridges",
    "events",
    "read_events",
    "claims",
    "stances",
    "redactions",
    "scars",
    "branches",
    "revisions",
    "temporal_regimes",
    "order_structures",
    "scale_frames",
    "manifolds",
    "proper_time_steps",
    "lineages",
    "symbolic_collections",
    "derived_domains",
    "law_bindings",
    "math_structures",
    "relation_contracts",
    "plugins",
    "chapters",
    "narrative_arcs",
    "scene_transitions",
    "scenes",
)

CANONICAL_REGISTRIES: tuple[str, ...] = (
    "entity_types",
    "scale_ladders",
    "planes",
    "state_machines",
    "relation_contracts",
    "math_structures",
    "ontological_modes",
    "explanatory_roles",
    "rule_profiles",
    "visual_providers",
)

_KIND_ALIASES: dict[str, str] = {
    "entity": "entities",
    "entities": "entities",
    "capability": "capabilities",
    "capabilities": "capabilities",
    "capability_binding": "capabilities",
    "anchor": "spatial_anchors",
    "spatial_anchor": "spatial_anchors",
    "spatial_anchors": "spatial_anchors",
    "state": "states",
    "state_record": "states",
    "states": "states",
    "visual_binding": "visual_bindings",
    "visual_state_binding": "visual_bindings",
    "visual_bindings": "visual_bindings",
    "edge": "edges",
    "relation_edge": "edges",
    "edges": "edges",
    "hyperedge": "hyperedges",
    "hyperedges": "hyperedges",
    "morphism": "morphisms",
    "morphisms": "morphisms",
    "bridge": "bridges",
    "bridge_contract": "bridges",
    "bridges": "bridges",
    "event": "events",
    "temporal_event": "events",
    "events": "events",
    "read_event": "read_events",
    "observation_read_event": "read_events",
    "read_events": "read_events",
    "claim": "claims",
    "indexed_claim": "claims",
    "claims": "claims",
    "stance": "stances",
    "epistemic_stance": "stances",
    "stances": "stances",
    "redaction": "redactions",
    "redaction_mask": "redactions",
    "redactions": "redactions",
    "scar": "scars",
    "residual_scar": "scars",
    "scars": "scars",
    "branch": "branches",
    "world_branch": "branches",
    "branches": "branches",
    "revision": "revisions",
    "world_revision": "revisions",
    "revisions": "revisions",
    "temporal_regime": "temporal_regimes",
    "temporal_regimes": "temporal_regimes",
    "order_structure": "order_structures",
    "order_structures": "order_structures",
    "scale_frame": "scale_frames",
    "scale_frames": "scale_frames",
    "manifold": "manifolds",
    "manifold_spec": "manifolds",
    "manifolds": "manifolds",
    "proper_time_step": "proper_time_steps",
    "proper_time_steps": "proper_time_steps",
    "lineage": "lineages",
    "lineage_record": "lineages",
    "lineages": "lineages",
    "symbolic_collection": "symbolic_collections",
    "symbolic_collections": "symbolic_collections",
    "derived_domain": "derived_domains",
    "derived_domains": "derived_domains",
    "law_binding": "law_bindings",
    "law_scope_binding": "law_bindings",
    "law_bindings": "law_bindings",
    "math_structure": "math_structures",
    "math_structures": "math_structures",
    "relation_contract": "relation_contracts",
    "relation_contracts": "relation_contracts",
    "plugin": "plugins",
    "plugin_manifest": "plugins",
    "extension_envelope": "plugins",
    "plugins": "plugins",
    "chapter": "chapters",
    "chapters": "chapters",
    "registry": "registries",
    "registries": "registries",
    "extension": "extensions",
    "plugin_extension": "extensions",
    "extensions": "extensions",
}


def normalize_kind(kind: str) -> str:
    """Map singular or alias kind names to canonical WorldSnapshot collection names."""
    raw = str(kind).strip()
    if raw.startswith("registry:"):
        reg_name = raw.split(":", 1)[1].strip()
        return f"registry:{reg_name}"
    lower = raw.lower()
    return _KIND_ALIASES.get(lower, raw)


def _to_plain_dict(record: Any) -> dict[str, Any]:
    """Convert dataclass/object with to_dict() or mapping into a clean flat dict copy."""
    if hasattr(record, "to_dict") and callable(record.to_dict):
        data = record.to_dict()
    elif isinstance(record, dict):
        data = copy.deepcopy(record)
    else:
        raise TypeError(f"Expected dict or object with to_dict(), got {type(record).__name__}")
    if not isinstance(data, dict):
        raise TypeError("Serialized fact record must be a dict")
    return data


def extract_record_id(kind: str, record: dict[str, Any]) -> str:
    """Resolve record_id honoring kind primary ID and _ID_KEYS specificity order."""
    canonical = normalize_kind(kind)

    if canonical.startswith("registry:"):
        for key in ("key", "entry_id", "record_id", "name", "id"):
            val = record.get(key)
            if val is not None and str(val) != "":
                return str(val)

    if canonical == "registries":
        reg_name = str(record.get("registry_name") or record.get("registry") or "")
        entry_key = (
            record.get("key")
            or record.get("entry_id")
            or record.get("name")
            or record.get("id")
        )
        if reg_name and entry_key is not None and str(entry_key) != "":
            return f"{reg_name}:{entry_key}"

    primary = _KIND_PRIMARY_ID_KEY.get(canonical)
    if primary is not None:
        val = record.get(primary)
        if val is not None and str(val) != "":
            return str(val)

    # First pass over _ID_KEYS skipping context keys unless this kind owns them
    allow_context = canonical in ("branches", "revisions", "temporal_regimes", "derived_domains")
    for key in _ID_KEYS:
        if key in _CONTEXT_ONLY_KEYS and not allow_context:
            continue
        val = record.get(key)
        if val is not None and str(val) != "":
            return str(val)

    # Second pass fallback including context keys if nothing else exists
    for key in _ID_KEYS:
        val = record.get(key)
        if val is not None and str(val) != "":
            return str(val)

    return f"rec_{uuid.uuid4().hex[:12]}"


def _default_registries() -> dict[str, dict[str, Any]]:
    """Build baseline 10-registry dictionary, incorporating standard defaults if available."""
    base: dict[str, dict[str, Any]] = {name: {} for name in CANONICAL_REGISTRIES}
    try:
        from world_sandbox.packs.standard.registries import RegistrySet

        std = RegistrySet.default().to_dict()
        if isinstance(std, dict):
            for name in CANONICAL_REGISTRIES:
                val = std.get(name)
                if isinstance(val, dict):
                    base[name] = copy.deepcopy(val)
    except Exception:
        pass
    return base


def _apply_plugin_degradation(
    record: dict[str, Any],
    *,
    fact_plugin_id: str | None,
    fact_plugin_semver: str | None,
    fact_schema_version: str | None,
    active_plugins: set[str] | None,
    inactive_plugins: set[str],
    canonical_kind: str,
    record_is_private: bool = False,
) -> dict[str, Any]:
    """Losslessly degrade extension records whose owning plugin is absent or unmounted.

    `record_is_private=True` promises the caller holds the only reference (e.g. a dict just
    produced by `json.loads` inside `fold_fact_rows`), so the status edits can happen in place
    instead of paying a full deepcopy per fact. Folding 7970 facts spent 4.2 s in deepcopy -
    over 90% of every snapshot request - for records that were already exclusively owned.
    """
    out = record if record_is_private else copy.deepcopy(record)

    def _is_absent(pid: str | None) -> bool:
        if not pid:
            return False
        if pid in inactive_plugins:
            return True
        if active_plugins is not None and pid not in active_plugins:
            return True
        return False

    # 1. Record-level plugin ownership (excluding plugin manifest rows themselves)
    if canonical_kind != "plugins":
        rec_pid = fact_plugin_id or out.get("plugin_id")
        if rec_pid and _is_absent(str(rec_pid)):
            if canonical_kind == "extensions" or "plugin_id" in out or "status" in out:
                out["status"] = "plugin_absent_opaque"
                out.setdefault("plugin_id", str(rec_pid))
                if fact_plugin_semver:
                    out.setdefault("plugin_semver", fact_plugin_semver)
                if fact_schema_version:
                    out.setdefault("schema_version", fact_schema_version)
            else:
                out["_extension_envelope"] = {
                    "plugin_id": str(rec_pid),
                    "plugin_semver": fact_plugin_semver or out.get("plugin_semver") or "1.0.0",
                    "schema_version": fact_schema_version or out.get("schema_version") or "1.0.0",
                    "status": "plugin_absent_opaque",
                }

    # 2. Nested ExtensionEnvelope dicts inside entity attrs (e.g. attrs["extensions"] or attrs[k])
    attrs = out.get("attrs")
    if isinstance(attrs, dict):
        for k, v in list(attrs.items()):
            if isinstance(v, dict) and "plugin_id" in v and "schema_version" in v:
                pid = str(v["plugin_id"])
                if _is_absent(pid):
                    v["status"] = "plugin_absent_opaque"
                elif active_plugins is not None and pid in active_plugins and v.get("status") == "plugin_absent_opaque":
                    v["status"] = "active"
            elif k in ("extensions", "_extensions") and isinstance(v, dict):
                for ek, ev in v.items():
                    if isinstance(ev, dict) and "plugin_id" in ev:
                        pid = str(ev["plugin_id"])
                        if _is_absent(pid):
                            ev["status"] = "plugin_absent_opaque"
                        elif active_plugins is not None and pid in active_plugins and ev.get("status") == "plugin_absent_opaque":
                            ev["status"] = "active"
    return out


def _extract_fts_fields(kind: str, record: dict[str, Any]) -> tuple[str, str]:
    """Extract searchable title and body text for FTS5 indexing."""
    title_parts: list[str] = []
    for k in ("name", "title", "label", "subject_id", "predicate", "chapter_id", "plugin_id"):
        v = record.get(k)
        if v is not None and str(v).strip():
            title_parts.append(str(v).strip())

    body_parts: list[str] = []
    for k in (
        "description",
        "summary",
        "content",
        "text",
        "body",
        "reason",
        "notes",
        "value",
        "entity_type",
        "ontological_mode",
        "explanatory_role",
        "modality",
        "stance",
        "rule_profile_id",
        "scope_ref",
        "contract_id",
    ):
        v = record.get(k)
        if v is not None:
            if isinstance(v, (dict, list)):
                body_parts.append(json.dumps(v, ensure_ascii=False, allow_nan=False))
            elif str(v).strip():
                body_parts.append(str(v).strip())

    tags = record.get("tags")
    if isinstance(tags, list) and tags:
        body_parts.append(" ".join(str(t) for t in tags))

    attrs = record.get("attrs")
    if isinstance(attrs, dict) and attrs:
        body_parts.append(json.dumps(attrs, ensure_ascii=False, allow_nan=False))

    return " | ".join(title_parts), " ".join(body_parts)


def fold_fact_rows(
    sandbox_meta: dict[str, Any],
    rows: list[dict[str, Any]],
    *,
    active_plugin_ids: set[str] | None = None,
    rows_are_private: bool = False,
) -> dict[str, Any]:
    """Fold ordered fact dicts into a canonical flat WorldSnapshot dictionary.

    Used identically by SQLiteFactStore.snapshot() and CommandBus.rehearse() dry-run
    projection to guarantee zero drift between preview and committed state.

    `rows_are_private=True` means every `row["fact"]` was freshly parsed for this call and is not
    referenced anywhere else (the ledger read path), which lets the fold take ownership instead of
    deep-copying all 7970 payloads - that copy alone was 4.2 s of a 5 s snapshot request.
    """
    folded: dict[tuple[str, str, str, str], dict[str, Any]] = {}
    latest_tx_seq = int(sandbox_meta.get("latest_tx_seq", 0))

    for row in rows:
        tx_seq = int(row.get("tx_seq", 0))
        if tx_seq > latest_tx_seq:
            latest_tx_seq = tx_seq

        canonical_kind = normalize_kind(str(row["kind"]))
        record_id = str(row["record_id"])
        branch_id = str(row.get("branch_id") or "main")
        revision_id = str(row.get("revision_id") or "rev_0")
        tombstone = int(row.get("tombstone") or 0)

        fold_key = (canonical_kind, record_id, branch_id, revision_id)
        if tombstone:
            folded.pop(fold_key, None)
            continue

        raw_fact = row.get("fact")
        # Rows straight out of the ledger carry `fact_json`; parsing it here already produces a
        # dict nobody else references, so the defensive deepcopy below can be skipped. Rows that
        # arrive with a live `fact` dict (CommandBus rehearsal) are caller-owned and still copied.
        record_is_private = rows_are_private or raw_fact is None
        if raw_fact is None and "fact_json" in row:
            raw_fact = json.loads(row["fact_json"])
        if not isinstance(raw_fact, dict):
            continue

        folded[fold_key] = {
            "kind": canonical_kind,
            "record_id": record_id,
            "branch_id": branch_id,
            "revision_id": revision_id,
            "plugin_id": row.get("plugin_id"),
            "plugin_semver": row.get("plugin_semver"),
            "schema_version": row.get("schema_version") or "1.0.0",
            "tx_seq": tx_seq,
            "record_is_private": record_is_private,
            "record": raw_fact if record_is_private else copy.deepcopy(raw_fact),
        }

    # Determine active and explicitly-unmounted plugins
    # Preserve distinction: active_plugin_ids is None (unspecified) vs set() (0 active plugins)
    active_plugins: set[str] | None = set(active_plugin_ids) if active_plugin_ids is not None else None
    inactive_plugins: set[str] = set()
    for (ckind, _rid, _bid, _rev), entry in folded.items():
        if ckind == "plugins":
            rec = entry["record"]
            pid = str(rec.get("plugin_id") or entry["record_id"])
            status = str(rec.get("status") or "active")
            if status == "active":
                if active_plugin_ids is None:
                    if active_plugins is None:
                        active_plugins = set()
                    active_plugins.add(pid)
            else:
                inactive_plugins.add(pid)
                if active_plugins is not None:
                    active_plugins.discard(pid)

    snapshot: dict[str, Any] = {
        "sandbox_id": str(sandbox_meta.get("sandbox_id") or ""),
        "title": str(sandbox_meta.get("title") or ""),
        "description": str(sandbox_meta.get("description") or ""),
        "metadata": copy.deepcopy(dict(sandbox_meta.get("metadata") or {})),
    }
    for col in CANONICAL_COLLECTIONS:
        snapshot[col] = []
    snapshot["registries"] = _default_registries()
    extensions: list[dict[str, Any]] = []

    # Preserve deterministic tx_seq order across folded items
    ordered_entries = sorted(folded.values(), key=lambda e: (e["tx_seq"], e["kind"], e["record_id"]))

    for entry in ordered_entries:
        ckind = entry["kind"]
        rec = _apply_plugin_degradation(
            entry["record"],
            fact_plugin_id=entry["plugin_id"],
            fact_plugin_semver=entry["plugin_semver"],
            fact_schema_version=entry["schema_version"],
            active_plugins=active_plugins,
            inactive_plugins=inactive_plugins,
            canonical_kind=ckind,
            record_is_private=bool(entry.get("record_is_private")),
        )

        if ckind.startswith("registry:"):
            reg_name = ckind.split(":", 1)[1]
            reg_bucket = snapshot["registries"].setdefault(reg_name, {})
            entry_key = str(rec.get("key") or entry["record_id"])
            spec = rec.get("spec")
            if isinstance(spec, dict):
                entry_val = copy.deepcopy(spec)
                if "_extension_envelope" in rec:
                    entry_val["_extension_envelope"] = copy.deepcopy(rec["_extension_envelope"])
                if rec.get("status") == "plugin_absent_opaque":
                    entry_val["status"] = "plugin_absent_opaque"
                reg_bucket[entry_key] = entry_val
            else:
                reg_bucket[entry_key] = rec
            continue

        if ckind == "registries":
            reg_name = str(rec.get("registry_name") or rec.get("registry") or "")
            entry_key = str(rec.get("key") or entry["record_id"])
            if reg_name:
                reg_bucket = snapshot["registries"].setdefault(reg_name, {})
                spec = rec.get("spec")
                if isinstance(spec, dict):
                    entry_val = copy.deepcopy(spec)
                    if "_extension_envelope" in rec:
                        entry_val["_extension_envelope"] = copy.deepcopy(rec["_extension_envelope"])
                    if rec.get("status") == "plugin_absent_opaque":
                        entry_val["status"] = "plugin_absent_opaque"
                    reg_bucket[entry_key] = entry_val
                else:
                    reg_bucket[entry_key] = rec
            continue

        if ckind in snapshot and isinstance(snapshot[ckind], list):
            snapshot[ckind].append(rec)
            # Keep relation_contracts and math_structures synchronized into registries too
            if ckind == "relation_contracts":
                cid = str(rec.get("contract_id") or entry["record_id"])
                snapshot["registries"]["relation_contracts"][cid] = copy.deepcopy(rec)
            elif ckind == "math_structures":
                sid = str(rec.get("structure_id") or entry["record_id"])
                snapshot["registries"]["math_structures"][sid] = copy.deepcopy(rec)
        elif ckind == "extensions":
            extensions.append(rec)
        else:
            # Unknown custom plugin collection preserved losslessly under extensions
            ext_rec = dict(rec)
            ext_rec.setdefault("_kind", ckind)
            extensions.append(ext_rec)

    # Auto-derive geospatial backdrop sites from live entities carrying attrs.geo.{lat, lon}
    if snapshot.get("manifolds"):
        auto_sites: list[dict[str, Any]] | None = None
        for mf in snapshot["manifolds"]:
            if not isinstance(mf, dict):
                continue
            bspec = mf.get("backdrop_spec")
            if not isinstance(bspec, dict):
                continue
            params = bspec.get("params")
            if not isinstance(params, dict):
                continue
            if params.get("sites") == "auto" or params.get("auto_sync_geo_sites") is True:
                if auto_sites is None:
                    auto_sites = []
                    for ent in snapshot.get("entities") or []:
                        if not isinstance(ent, dict):
                            continue
                        geo = (ent.get("attrs") or {}).get("geo")
                        if isinstance(geo, dict) and "lat" in geo and "lon" in geo:
                            try:
                                auto_sites.append(
                                    {
                                        "entity_id": str(ent.get("entity_id") or ""),
                                        "name": str(ent.get("name") or ent.get("entity_id") or ""),
                                        "lat": float(geo["lat"]),
                                        "lon": float(geo["lon"]),
                                        "alt_m": float(geo.get("alt_m", 0.0)),
                                    }
                                )
                            except (TypeError, ValueError):
                                continue
                params["sites"] = copy.deepcopy(auto_sites)

    if extensions:
        snapshot["extensions"] = extensions
    snapshot["latest_tx_seq"] = latest_tx_seq
    return snapshot


class SQLiteFactStore(FactStorePort):
    """Thread-safe immutable append-only SQLite (WAL + FTS5) fact ledger."""

    PORTABLE_FORMAT = "world_sandbox_v3_portable"
    PORTABLE_FORMAT_VERSION = "3.0.0"

    def __init__(self, db_path: str | Path = ":memory:") -> None:
        self.db_path = str(db_path)
        self._lock = threading.RLock()
        # Folded-snapshot cache. The ledger is append-only, so (row_count, max_tx_seq) is a
        # complete validity token: any append or rollback changes at least one of them. The HTTP
        # server issues five overlapping snapshot reads on page load; without this each one
        # re-parsed and re-folded all 7970 facts under the GIL.
        self._snapshot_cache: dict[tuple[Any, ...], tuple[tuple[int, int], dict[str, Any]]] = {}
        self._snapshot_cache_limit = 4
        if self.db_path != ":memory:":
            Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._configure_and_init_schema()

    def _configure_and_init_schema(self) -> None:
        with self._lock:
            cur = self._conn.cursor()
            if self.db_path != ":memory:":
                cur.execute("PRAGMA journal_mode=WAL;")
            cur.execute("PRAGMA foreign_keys=ON;")
            cur.execute("PRAGMA busy_timeout=5000;")

            cur.executescript(
                """
                CREATE TABLE IF NOT EXISTS sandboxes (
                    sandbox_id TEXT PRIMARY KEY,
                    title TEXT NOT NULL DEFAULT '',
                    description TEXT NOT NULL DEFAULT '',
                    metadata_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS facts (
                    tx_seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    sandbox_id TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    record_id TEXT NOT NULL,
                    branch_id TEXT NOT NULL DEFAULT 'main',
                    revision_id TEXT NOT NULL DEFAULT 'rev_0',
                    plane_id TEXT NOT NULL DEFAULT 'objective',
                    valid_from REAL,
                    valid_to REAL,
                    plugin_id TEXT,
                    plugin_semver TEXT,
                    schema_version TEXT NOT NULL DEFAULT '1.0.0',
                    tombstone INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    fact_json TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_facts_sandbox_seq
                    ON facts(sandbox_id, tx_seq);
                CREATE INDEX IF NOT EXISTS idx_facts_fold_key
                    ON facts(sandbox_id, kind, record_id, branch_id, revision_id);
                CREATE INDEX IF NOT EXISTS idx_facts_branch_rev
                    ON facts(sandbox_id, branch_id, revision_id);
                CREATE INDEX IF NOT EXISTS idx_facts_valid_window
                    ON facts(sandbox_id, valid_from, valid_to);
                CREATE INDEX IF NOT EXISTS idx_facts_plugin
                    ON facts(sandbox_id, plugin_id, plugin_semver, schema_version);
                CREATE INDEX IF NOT EXISTS idx_facts_plane
                    ON facts(sandbox_id, plane_id);

                CREATE TRIGGER IF NOT EXISTS trg_facts_no_update
                BEFORE UPDATE ON facts
                BEGIN
                    SELECT RAISE(ABORT, 'facts table is strictly append-only; UPDATE is prohibited');
                END;

                CREATE TRIGGER IF NOT EXISTS trg_facts_no_delete
                BEFORE DELETE ON facts
                BEGIN
                    SELECT RAISE(ABORT, 'facts table is strictly append-only; DELETE is prohibited');
                END;

                CREATE TABLE IF NOT EXISTS snapshots (
                    checkpoint_id TEXT PRIMARY KEY,
                    sandbox_id TEXT NOT NULL,
                    at_tx_seq INTEGER NOT NULL,
                    label TEXT NOT NULL DEFAULT '',
                    snapshot_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_snapshots_sandbox_seq
                    ON snapshots(sandbox_id, at_tx_seq);

                CREATE VIRTUAL TABLE IF NOT EXISTS facts_fts USING fts5(
                    sandbox_id UNINDEXED,
                    tx_seq UNINDEXED,
                    kind UNINDEXED,
                    record_id UNINDEXED,
                    branch_id UNINDEXED,
                    revision_id UNINDEXED,
                    title,
                    body
                );

                CREATE TABLE IF NOT EXISTS staging_items (
                    staging_id TEXT PRIMARY KEY,
                    sandbox_id TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',
                    commands_json TEXT NOT NULL,
                    reason TEXT NOT NULL DEFAULT '',
                    confidence REAL,
                    metadata_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL,
                    resolved_at TEXT,
                    resolution_note TEXT NOT NULL DEFAULT ''
                );

                CREATE INDEX IF NOT EXISTS idx_staging_sandbox_status
                    ON staging_items(sandbox_id, status);

                CREATE TABLE IF NOT EXISTS fact_vectors (
                    sandbox_id TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    record_id TEXT NOT NULL,
                    model_id TEXT NOT NULL DEFAULT 'default',
                    dim INTEGER NOT NULL,
                    vec_f16 BLOB NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (sandbox_id, kind, record_id, model_id)
                );

                CREATE INDEX IF NOT EXISTS idx_fact_vectors_sandbox_model
                    ON fact_vectors(sandbox_id, model_id);
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def __enter__(self) -> SQLiteFactStore:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()

    # ------------------------------------------------------------------
    # Sandbox metadata operations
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
        sid = str(sandbox_id).strip()
        if not sid:
            raise ValueError("sandbox_id must be non-empty")
        now = _utc_now_iso()
        meta_json = json.dumps(metadata or {}, ensure_ascii=False, allow_nan=False)
        with self._lock:
            existing = self.get_sandbox(sid)
            if existing is not None:
                if exist_ok:
                    return existing
                raise ValueError(f"Sandbox '{sid}' already exists")
            self._conn.execute(
                """
                INSERT INTO sandboxes (sandbox_id, title, description, metadata_json, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (sid, str(title), str(description), meta_json, now),
            )
            self._conn.commit()
            return self.get_sandbox(sid) or {}

    def ensure_sandbox(
        self,
        sandbox_id: str,
        *,
        title: str = "",
        description: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        return self.create_sandbox(
            sandbox_id,
            title=title or sandbox_id,
            description=description,
            metadata=metadata,
            exist_ok=True,
        )

    def get_sandbox(self, sandbox_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT sandbox_id, title, description, metadata_json, created_at FROM sandboxes WHERE sandbox_id = ?",
                (str(sandbox_id),),
            ).fetchone()
            if row is None:
                return None
            return {
                "sandbox_id": row["sandbox_id"],
                "title": row["title"],
                "description": row["description"],
                "metadata": json.loads(row["metadata_json"] or "{}"),
                "created_at": row["created_at"],
            }

    def list_sandboxes(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT sandbox_id, title, description, metadata_json, created_at FROM sandboxes ORDER BY created_at ASC, sandbox_id ASC"
            ).fetchall()
            out: list[dict[str, Any]] = []
            for row in rows:
                seq_row = self._conn.execute(
                    "SELECT COALESCE(MAX(tx_seq), 0) AS max_seq, COUNT(*) AS cnt FROM facts WHERE sandbox_id = ?",
                    (row["sandbox_id"],),
                ).fetchone()
                out.append(
                    {
                        "sandbox_id": row["sandbox_id"],
                        "title": row["title"],
                        "description": row["description"],
                        "metadata": json.loads(row["metadata_json"] or "{}"),
                        "created_at": row["created_at"],
                        "latest_tx_seq": int(seq_row["max_seq"]) if seq_row else 0,
                        "fact_count": int(seq_row["cnt"]) if seq_row else 0,
                    }
                )
            return out

    def update_sandbox_metadata(
        self,
        sandbox_id: str,
        *,
        title: str | None = None,
        description: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            existing = self.get_sandbox(sandbox_id)
            if existing is None:
                raise KeyError(f"Sandbox '{sandbox_id}' does not exist")
            new_title = existing["title"] if title is None else str(title)
            new_desc = existing["description"] if description is None else str(description)
            new_meta = dict(existing["metadata"])
            if metadata is not None:
                new_meta.update(metadata)
            self._conn.execute(
                """
                UPDATE sandboxes
                SET title = ?, description = ?, metadata_json = ?
                WHERE sandbox_id = ?
                """,
                (new_title, new_desc, json.dumps(new_meta, ensure_ascii=False, allow_nan=False), str(sandbox_id)),
            )
            self._conn.commit()
            return self.get_sandbox(sandbox_id) or {}

    # ------------------------------------------------------------------
    # Append-only fact writes
    # ------------------------------------------------------------------

    def _prepare_fact_row(
        self,
        sandbox_id: str,
        kind: str,
        record: Any,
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
        created_at: str | None = None,
    ) -> dict[str, Any]:
        canonical_kind = normalize_kind(kind)
        flat = _to_plain_dict(record)
        rid = str(record_id) if record_id else extract_record_id(canonical_kind, flat)

        bid = str(branch_id if branch_id is not None else (flat.get("branch_id") or "main"))
        rev = str(revision_id if revision_id is not None else (flat.get("revision_id") or "rev_0"))
        pid_plane = str(plane_id if plane_id is not None else (flat.get("plane_id") or "objective"))

        vf = valid_from if valid_from is not None else flat.get("valid_from")
        vt = valid_to if valid_to is not None else flat.get("valid_to")
        vf_f = float(vf) if vf is not None else None
        vt_f = float(vt) if vt is not None else None
        if vf_f is not None and not math.isfinite(vf_f):
            raise ValueError(f"valid_from must be finite, got {vf_f!r}")
        if vt_f is not None and not math.isfinite(vt_f):
            raise ValueError(f"valid_to must be finite, got {vt_f!r}")

        plug_id = plugin_id if plugin_id is not None else flat.get("plugin_id")
        plug_ver = plugin_semver if plugin_semver is not None else flat.get("plugin_semver")
        sch_ver = str(schema_version or flat.get("schema_version") or "1.0.0")

        return {
            "sandbox_id": str(sandbox_id),
            "kind": canonical_kind,
            "record_id": rid,
            "branch_id": bid,
            "revision_id": rev,
            "plane_id": pid_plane,
            "valid_from": vf_f,
            "valid_to": vt_f,
            "plugin_id": str(plug_id) if plug_id else None,
            "plugin_semver": str(plug_ver) if plug_ver else None,
            "schema_version": sch_ver,
            "tombstone": 1 if tombstone else 0,
            "created_at": created_at or _utc_now_iso(),
            "fact": flat,
            "fact_json": json.dumps(flat, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
        }

    def append_fact(
        self,
        sandbox_id: str,
        kind: str,
        payload: Any = None,
        *,
        record: Any = None,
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
    ) -> int:
        """Append a single immutable fact row and return its monotonic tx_seq."""
        actual_record = record if payload is None else payload
        if actual_record is None:
            actual_record = {}
        seqs = self.append_facts(
            sandbox_id,
            [
                {
                    "kind": kind,
                    "record": actual_record,
                    "record_id": record_id,
                    "branch_id": branch_id,
                    "revision_id": revision_id,
                    "plane_id": plane_id,
                    "valid_from": valid_from,
                    "valid_to": valid_to,
                    "plugin_id": plugin_id,
                    "plugin_semver": plugin_semver,
                    "schema_version": schema_version,
                    "tombstone": tombstone,
                }
            ],
        )
        return seqs[0]

    def append_facts(
        self,
        sandbox_id: str,
        items: list[dict[str, Any]],
    ) -> list[int]:
        """Atomically append a batch of facts to `facts` and `facts_fts`."""
        if not items:
            return []
        sid = str(sandbox_id)
        with self._lock:
            self.ensure_sandbox(sid)
            prepared = [
                self._prepare_fact_row(
                    sid,
                    kind=item["kind"],
                    record=item.get("record", item.get("fact", {})),
                    record_id=item.get("record_id"),
                    branch_id=item.get("branch_id"),
                    revision_id=item.get("revision_id"),
                    plane_id=item.get("plane_id"),
                    valid_from=item.get("valid_from"),
                    valid_to=item.get("valid_to"),
                    plugin_id=item.get("plugin_id"),
                    plugin_semver=item.get("plugin_semver"),
                    schema_version=item.get("schema_version"),
                    tombstone=bool(item.get("tombstone", False)),
                    created_at=item.get("created_at"),
                )
                for item in items
            ]

            tx_seqs: list[int] = []
            cur = self._conn.cursor()
            try:
                for row in prepared:
                    cur.execute(
                        """
                        INSERT INTO facts (
                            sandbox_id, kind, record_id, branch_id, revision_id,
                            plane_id, valid_from, valid_to, plugin_id, plugin_semver,
                            schema_version, tombstone, created_at, fact_json
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            row["sandbox_id"],
                            row["kind"],
                            row["record_id"],
                            row["branch_id"],
                            row["revision_id"],
                            row["plane_id"],
                            row["valid_from"],
                            row["valid_to"],
                            row["plugin_id"],
                            row["plugin_semver"],
                            row["schema_version"],
                            row["tombstone"],
                            row["created_at"],
                            row["fact_json"],
                        ),
                    )
                    tx_seq = int(cur.lastrowid)
                    tx_seqs.append(tx_seq)

                    if not row["tombstone"]:
                        title_txt, body_txt = _extract_fts_fields(row["kind"], row["fact"])
                        if title_txt or body_txt:
                            cur.execute(
                                """
                                INSERT INTO facts_fts (
                                    sandbox_id, tx_seq, kind, record_id,
                                    branch_id, revision_id, title, body
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                                """,
                                (
                                    row["sandbox_id"],
                                    tx_seq,
                                    row["kind"],
                                    row["record_id"],
                                    row["branch_id"],
                                    row["revision_id"],
                                    title_txt,
                                    body_txt,
                                ),
                            )
                self._conn.commit()
            except Exception:
                self._conn.rollback()
                raise
            return tx_seqs

    # ------------------------------------------------------------------
    # Queries, FTS5 search, and normalized snapshot folding
    # ------------------------------------------------------------------

    def get_facts(
        self,
        sandbox_id: str,
        *,
        since_tx_seq: int = 0,
        up_to_tx_seq: int | None = None,
        kind: str | None = None,
        branch_id: str | None = None,
        revision_id: str | None = None,
        plugin_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """Read raw ordered fact rows from the append-only ledger."""
        clauses = ["sandbox_id = ?", "tx_seq > ?"]
        params: list[Any] = [str(sandbox_id), int(since_tx_seq)]

        if up_to_tx_seq is not None:
            clauses.append("tx_seq <= ?")
            params.append(int(up_to_tx_seq))
        if kind is not None:
            clauses.append("kind = ?")
            params.append(normalize_kind(kind))
        if branch_id is not None:
            clauses.append("branch_id = ?")
            params.append(str(branch_id))
        if revision_id is not None:
            clauses.append("revision_id = ?")
            params.append(str(revision_id))
        if plugin_id is not None:
            clauses.append("plugin_id = ?")
            params.append(str(plugin_id))

        sql = (
            "SELECT tx_seq, sandbox_id, kind, record_id, branch_id, revision_id, "
            "plane_id, valid_from, valid_to, plugin_id, plugin_semver, schema_version, "
            "tombstone, created_at, fact_json FROM facts "
            f"WHERE {' AND '.join(clauses)} ORDER BY tx_seq ASC"
        )
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
            out: list[dict[str, Any]] = []
            for r in rows:
                out.append(
                    {
                        "tx_seq": int(r["tx_seq"]),
                        "sandbox_id": r["sandbox_id"],
                        "kind": r["kind"],
                        "record_id": r["record_id"],
                        "branch_id": r["branch_id"],
                        "revision_id": r["revision_id"],
                        "plane_id": r["plane_id"],
                        "valid_from": r["valid_from"],
                        "valid_to": r["valid_to"],
                        "plugin_id": r["plugin_id"],
                        "plugin_semver": r["plugin_semver"],
                        "schema_version": r["schema_version"],
                        "tombstone": int(r["tombstone"]),
                        "created_at": r["created_at"],
                        "fact": json.loads(r["fact_json"]),
                    }
                )
            return out

    def latest_tx_seq(self, sandbox_id: str) -> int:
        with self._lock:
            row = self._conn.execute(
                "SELECT COALESCE(MAX(tx_seq), 0) AS max_seq FROM facts WHERE sandbox_id = ?",
                (str(sandbox_id),),
            ).fetchone()
            return int(row["max_seq"]) if row else 0

    def _facts_version(self, sandbox_id: str, up_to_tx_seq: int | None) -> tuple[int, int]:
        """Cheap validity token for the folded-snapshot cache: (row count, max tx_seq)."""
        sql = "SELECT COUNT(*) AS n, COALESCE(MAX(tx_seq), 0) AS m FROM facts WHERE sandbox_id = ?"
        params: list[Any] = [str(sandbox_id)]
        if up_to_tx_seq is not None:
            sql += " AND tx_seq <= ?"
            params.append(int(up_to_tx_seq))
        row = self._conn.execute(sql, params).fetchone()
        return (int(row["n"]), int(row["m"]))

    def snapshot(
        self,
        sandbox_id: str,
        *,
        up_to_tx_seq: int | None = None,
        active_plugin_ids: set[str] | None = None,
    ) -> dict[str, Any]:
        """Reconstruct a clean normalized WorldSnapshot dict up to optional tx_seq."""
        sid = str(sandbox_id)
        with self._lock:
            meta = self.get_sandbox(sid)
            if meta is None:
                meta = {"sandbox_id": sid, "title": "", "description": "", "metadata": {}}
            # Sandbox metadata lives in its own table, so the fact-ledger token alone is not enough:
            # create_sandbox(exist_ok=True, metadata=...) must invalidate too.
            meta_sig = hashlib.sha1(
                json.dumps(
                    [meta.get("title"), meta.get("description"), meta.get("metadata")],
                    sort_keys=True,
                    default=str,
                ).encode("utf-8")
            ).hexdigest()[:12]
            cache_key = (
                sid,
                up_to_tx_seq,
                None if active_plugin_ids is None else tuple(sorted(active_plugin_ids)),
            )
            version = (*self._facts_version(sid, up_to_tx_seq), meta_sig)
            cached = self._snapshot_cache.get(cache_key)
            if cached is not None and cached[0] == version:
                # Hand out a private copy: callers (views, exporters) are free to mutate it.
                return copy.deepcopy(cached[1])

            rows = self.get_facts(sid, up_to_tx_seq=up_to_tx_seq)
            snap = fold_fact_rows(meta, rows, active_plugin_ids=active_plugin_ids, rows_are_private=True)

            if len(self._snapshot_cache) >= self._snapshot_cache_limit:
                self._snapshot_cache.clear()
            self._snapshot_cache[cache_key] = (version, snap)
            return copy.deepcopy(snap)

    def search_text(
        self,
        sandbox_id: str,
        query: str,
        limit: int = 20,
        *,
        kinds: list[str] | tuple[str, ...] | None = None,
    ) -> list[dict[str, Any]]:
        """Full-text search alias matching FactStorePort.search_text()."""
        return self.search_fts(sandbox_id, query, kinds=kinds, limit=limit)

    def search_fts(
        self,
        sandbox_id: str,
        query: str,
        *,
        kinds: list[str] | tuple[str, ...] | None = None,
        limit: int = 25,
    ) -> list[dict[str, Any]]:
        """Full-text search across live folded claims, events, entities, chapters, and facts.

        Filters out tombstoned, rolled-back, and superseded historical fact rows,
        deduplicates by latest live record BEFORE applying `limit`, and automatically
        falls back to safe substring matching on live records for CJK / non-ASCII queries.
        """
        q_text = str(query or "").strip()
        if not q_text:
            return []

        max_limit = max(1, int(limit))
        norm_kinds = [normalize_kind(k) for k in kinds] if kinds else None
        norm_kind_set = set(norm_kinds) if norm_kinds else None

        def _run_query(match_expr: str) -> list[sqlite3.Row]:
            clauses = ["sandbox_id = ?", "facts_fts MATCH ?"]
            params: list[Any] = [str(sandbox_id), match_expr]
            if norm_kinds:
                placeholders = ",".join("?" for _ in norm_kinds)
                clauses.append(f"kind IN ({placeholders})")
                params.extend(norm_kinds)
            sql = (
                "SELECT tx_seq, kind, record_id, branch_id, revision_id, title, body, "
                "bm25(facts_fts) AS rank "
                f"FROM facts_fts WHERE {' AND '.join(clauses)} "
                "ORDER BY rank ASC, tx_seq DESC"
            )
            return self._conn.execute(sql, params).fetchall()

        with self._lock:
            # Build currently surviving folded records map keyed by (kind, record_id, branch_id, revision_id)
            all_facts = self.get_facts(str(sandbox_id))
            live_folded: dict[tuple[str, str, str, str], dict[str, Any]] = {}
            for frow in all_facts:
                if norm_kind_set is not None and frow["kind"] not in norm_kind_set:
                    continue
                fkey = (frow["kind"], frow["record_id"], frow["branch_id"], frow["revision_id"])
                if frow["tombstone"]:
                    live_folded.pop(fkey, None)
                else:
                    live_folded[fkey] = frow

            if not live_folded:
                return []

            rows: list[sqlite3.Row] = []
            try:
                rows = _run_query(q_text)
            except sqlite3.OperationalError:
                # Escape arbitrary user punctuation into a safe phrase token query
                escaped = '"' + q_text.replace('"', '""') + '"'
                try:
                    rows = _run_query(escaped)
                except sqlite3.OperationalError:
                    rows = []

            results: list[dict[str, Any]] = []
            seen: set[tuple[str, str, str, str]] = set()
            for r in rows:
                dedup_key = (r["kind"], r["record_id"], r["branch_id"], r["revision_id"])
                live_row = live_folded.get(dedup_key)
                if live_row is None or int(r["tx_seq"]) != int(live_row["tx_seq"]):
                    continue
                if dedup_key in seen:
                    continue
                seen.add(dedup_key)
                results.append(
                    {
                        "tx_seq": int(r["tx_seq"]),
                        "kind": r["kind"],
                        "record_id": r["record_id"],
                        "branch_id": r["branch_id"],
                        "revision_id": r["revision_id"],
                        "title": r["title"],
                        "snippet": r["body"][:240],
                        "rank": float(r["rank"]),
                    }
                )
                if len(results) >= max_limit:
                    break

            # Non-ASCII (e.g., Chinese/CJK) safe substring supplement against live folded records
            if len(results) < max_limit and any(ord(ch) > 127 for ch in q_text):
                terms = [tok.lower() for tok in q_text.split() if tok]
                if not terms:
                    terms = [q_text.lower()]
                fallback_hits: list[dict[str, Any]] = []
                for fkey, live_row in live_folded.items():
                    if fkey in seen:
                        continue
                    title_txt, body_txt = _extract_fts_fields(live_row["kind"], live_row["fact"])
                    title_low = title_txt.lower()
                    haystack = f"{title_low}\n{body_txt.lower()}"
                    if all(term in haystack for term in terms):
                        rank_score = -1.0 if all(term in title_low for term in terms) else -0.5
                        fallback_hits.append(
                            {
                                "tx_seq": int(live_row["tx_seq"]),
                                "kind": live_row["kind"],
                                "record_id": live_row["record_id"],
                                "branch_id": live_row["branch_id"],
                                "revision_id": live_row["revision_id"],
                                "title": title_txt,
                                "snippet": body_txt[:240],
                                "rank": rank_score,
                            }
                        )
                fallback_hits.sort(key=lambda item: (item["rank"], -item["tx_seq"]))
                results.extend(fallback_hits[: max_limit - len(results)])

            return results

    # ------------------------------------------------------------------
    # Plugin extension versioning, audited migration & lossless unmount
    # ------------------------------------------------------------------

    def mark_plugin_unmounted(
        self,
        sandbox_id: str,
        plugin_id: str,
        *,
        plugin_semver: str | None = None,
        schema_version: str = "1.0.0",
        reason: str = "unmounted",
    ) -> dict[str, Any]:
        """Mark a plugin unmounted without deleting any historical extension facts."""
        sid = str(sandbox_id)
        pid = str(plugin_id)
        with self._lock:
            existing_rows = self.get_facts(sid, kind="plugins")
            prev_manifest: dict[str, Any] = {}
            for r in existing_rows:
                if r["record_id"] == pid and not r["tombstone"]:
                    prev_manifest = dict(r["fact"])

            semver = plugin_semver or str(prev_manifest.get("plugin_semver") or "1.0.0")
            sver = str(prev_manifest.get("schema_version") or schema_version)

            degraded = dict(prev_manifest)
            degraded.update(
                {
                    "plugin_id": pid,
                    "plugin_semver": semver,
                    "schema_version": sver,
                    "status": "plugin_absent_opaque",
                    "unmounted_at": _utc_now_iso(),
                    "unmount_reason": reason,
                }
            )
            tx_seq = self.append_fact(
                sid,
                "plugins",
                degraded,
                record_id=pid,
                plugin_id=pid,
                plugin_semver=semver,
                schema_version=sver,
            )
            ext_facts = self.get_facts(sid, plugin_id=pid)
            preserved = sum(1 for f in ext_facts if f["kind"] != "plugins" and not f["tombstone"])
            return {
                "plugin_id": pid,
                "status": "plugin_absent_opaque",
                "tx_seq": tx_seq,
                "preserved_extension_facts": preserved,
            }

    def migrate_plugin_schema(
        self,
        sandbox_id: str,
        plugin_id: str,
        *,
        from_schema_version: str,
        to_schema_version: str,
        migrator: Callable[[dict[str, Any]], dict[str, Any]],
        target_semver: str | None = None,
        actor: str = "schema_migrator",
    ) -> dict[str, Any]:
        """Explicitly and auditably migrate active plugin facts to a new schema_version.

        Appends migrated facts as new ledger rows; historical rows remain untouched.
        """
        sid = str(sandbox_id)
        pid = str(plugin_id)
        with self._lock:
            rows = self.get_facts(sid, plugin_id=pid)
            # Fold to active records matching (plugin_id, from_schema_version)
            folded: dict[tuple[str, str, str, str], dict[str, Any]] = {}
            for r in rows:
                if r["kind"] == "plugins":
                    continue
                fkey = (r["kind"], r["record_id"], r["branch_id"], r["revision_id"])
                if r["tombstone"]:
                    folded.pop(fkey, None)
                else:
                    folded[fkey] = r

            batch: list[dict[str, Any]] = []
            migrated_ids: list[str] = []
            for r in folded.values():
                if str(r["schema_version"]) != str(from_schema_version):
                    continue
                migrated_rec = migrator(copy.deepcopy(r["fact"]))
                if not isinstance(migrated_rec, dict):
                    raise TypeError("migrator must return a dict")
                migrated_rec["schema_version"] = str(to_schema_version)
                if target_semver:
                    migrated_rec["plugin_semver"] = str(target_semver)
                batch.append(
                    {
                        "kind": r["kind"],
                        "record": migrated_rec,
                        "record_id": r["record_id"],
                        "branch_id": r["branch_id"],
                        "revision_id": r["revision_id"],
                        "plane_id": r["plane_id"],
                        "valid_from": r["valid_from"],
                        "valid_to": r["valid_to"],
                        "plugin_id": pid,
                        "plugin_semver": target_semver or r["plugin_semver"],
                        "schema_version": str(to_schema_version),
                    }
                )
                migrated_ids.append(r["record_id"])

            tx_seqs: list[int] = []
            if batch:
                tx_seqs = self.append_facts(sid, batch)

            audit_record = {
                "migration_id": f"mig_{uuid.uuid4().hex[:10]}",
                "plugin_id": pid,
                "from_schema_version": str(from_schema_version),
                "to_schema_version": str(to_schema_version),
                "target_semver": target_semver,
                "migrated_count": len(migrated_ids),
                "migrated_record_ids": migrated_ids,
                "tx_seqs": tx_seqs,
                "actor": actor,
                "migrated_at": _utc_now_iso(),
            }
            audit_tx = self.append_fact(
                sid,
                "extensions",
                {"extension_type": "schema_migration_audit", **audit_record},
                record_id=audit_record["migration_id"],
                plugin_id=pid,
                plugin_semver=target_semver,
                schema_version=str(to_schema_version),
            )
            audit_record["audit_tx_seq"] = audit_tx
            return audit_record

    # ------------------------------------------------------------------
    # Checkpoints & append-only compensating rollback
    # ------------------------------------------------------------------

    def create_checkpoint(self, sandbox_id: str, *, label: str = "") -> dict[str, Any]:
        sid = str(sandbox_id)
        with self._lock:
            if self.get_sandbox(sid) is None:
                raise KeyError(f"Sandbox '{sid}' does not exist")
            snap = self.snapshot(sid)
            cid = f"chk_{uuid.uuid4().hex[:12]}"
            now = _utc_now_iso()
            at_seq = int(snap["latest_tx_seq"])
            self._conn.execute(
                """
                INSERT INTO snapshots (checkpoint_id, sandbox_id, at_tx_seq, label, snapshot_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (cid, sid, at_seq, str(label), json.dumps(snap, ensure_ascii=False, allow_nan=False), now),
            )
            self._conn.commit()
            return {
                "checkpoint_id": cid,
                "sandbox_id": sid,
                "at_tx_seq": at_seq,
                "label": str(label),
                "created_at": now,
            }

    def list_checkpoints(self, sandbox_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT checkpoint_id, sandbox_id, at_tx_seq, label, created_at
                FROM snapshots WHERE sandbox_id = ? ORDER BY at_tx_seq ASC, created_at ASC
                """,
                (str(sandbox_id),),
            ).fetchall()
            return [dict(r) for r in rows]

    def get_checkpoint(self, checkpoint_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT checkpoint_id, sandbox_id, at_tx_seq, label, snapshot_json, created_at
                FROM snapshots WHERE checkpoint_id = ?
                """,
                (str(checkpoint_id),),
            ).fetchone()
            if row is None:
                return None
            return {
                "checkpoint_id": row["checkpoint_id"],
                "sandbox_id": row["sandbox_id"],
                "at_tx_seq": int(row["at_tx_seq"]),
                "label": row["label"],
                "snapshot": json.loads(row["snapshot_json"]),
                "created_at": row["created_at"],
            }

    def rollback_to_tx_seq(
        self,
        sandbox_id: str,
        target_tx_seq: int,
        *,
        reason: str = "rollback",
    ) -> dict[str, Any]:
        """Restore folded state to target_tx_seq via compensating append-only facts.

        Historical facts are NEVER deleted or updated.
        """
        target_seq = int(target_tx_seq)
        if target_seq < 0:
            raise ValueError(f"target_tx_seq must be >= 0, got {target_seq}")
        sid = str(sandbox_id)
        with self._lock:
            if self.get_sandbox(sid) is None:
                raise KeyError(f"Sandbox '{sid}' does not exist")
            all_rows = self.get_facts(sid)
            target_folded: dict[tuple[str, str, str, str], dict[str, Any]] = {}
            current_folded: dict[tuple[str, str, str, str], dict[str, Any]] = {}

            for r in all_rows:
                fkey = (r["kind"], r["record_id"], r["branch_id"], r["revision_id"])
                if r["tombstone"]:
                    current_folded.pop(fkey, None)
                    if r["tx_seq"] <= target_seq:
                        target_folded.pop(fkey, None)
                else:
                    current_folded[fkey] = r
                    if r["tx_seq"] <= target_seq:
                        target_folded[fkey] = r

            def _row_differs(cur_r: dict[str, Any], tgt_r: dict[str, Any]) -> bool:
                if cur_r["fact"] != tgt_r["fact"]:
                    return True
                for col in (
                    "plane_id",
                    "valid_from",
                    "valid_to",
                    "plugin_id",
                    "plugin_semver",
                    "schema_version",
                ):
                    if cur_r.get(col) != tgt_r.get(col):
                        return True
                return False

            compensating: list[dict[str, Any]] = []
            # Tombstone records that did not exist at target_tx_seq
            for fkey, cur_row in current_folded.items():
                if fkey not in target_folded:
                    compensating.append(
                        {
                            "kind": cur_row["kind"],
                            "record": {"_rollback_reason": reason, "record_id": cur_row["record_id"]},
                            "record_id": cur_row["record_id"],
                            "branch_id": cur_row["branch_id"],
                            "revision_id": cur_row["revision_id"],
                            "plane_id": cur_row["plane_id"],
                            "plugin_id": cur_row["plugin_id"],
                            "plugin_semver": cur_row["plugin_semver"],
                            "schema_version": cur_row["schema_version"],
                            "tombstone": True,
                        }
                    )

            # Re-append records whose state or column metadata changed or were tombstoned after target_tx_seq
            for fkey, tgt_row in target_folded.items():
                cur_row = current_folded.get(fkey)
                if cur_row is None or _row_differs(cur_row, tgt_row):
                    compensating.append(
                        {
                            "kind": tgt_row["kind"],
                            "record": copy.deepcopy(tgt_row["fact"]),
                            "record_id": tgt_row["record_id"],
                            "branch_id": tgt_row["branch_id"],
                            "revision_id": tgt_row["revision_id"],
                            "plane_id": tgt_row["plane_id"],
                            "valid_from": tgt_row["valid_from"],
                            "valid_to": tgt_row["valid_to"],
                            "plugin_id": tgt_row["plugin_id"],
                            "plugin_semver": tgt_row["plugin_semver"],
                            "schema_version": tgt_row["schema_version"],
                            "tombstone": False,
                        }
                    )

            tx_seqs = self.append_facts(sid, compensating)
            return {
                "sandbox_id": sid,
                "target_tx_seq": target_seq,
                "compensating_facts": len(tx_seqs),
                "tx_seqs": tx_seqs,
                "latest_tx_seq": self.latest_tx_seq(sid),
                "reason": reason,
            }

    # ------------------------------------------------------------------
    # Portable single-file JSON export / import (lossless round-trip)
    # ------------------------------------------------------------------

    def export_sandbox_dict(self, sandbox_id: str) -> dict[str, Any]:
        """Export a complete portable single-file JSON-ready dictionary for a sandbox."""
        sid = str(sandbox_id)
        with self._lock:
            meta = self.get_sandbox(sid)
            if meta is None:
                raise KeyError(f"Sandbox '{sid}' does not exist")
            facts = self.get_facts(sid)
            checkpoints = self.list_checkpoints(sid)
            staging_rows = self._conn.execute(
                """
                SELECT staging_id, status, commands_json, reason, confidence,
                       metadata_json, created_at, resolved_at, resolution_note
                FROM staging_items
                WHERE sandbox_id = ?
                ORDER BY created_at ASC, staging_id ASC
                """,
                (sid,),
            ).fetchall()
            staging_items = [
                {
                    "staging_id": str(r["staging_id"]),
                    "status": str(r["status"]),
                    "commands": json.loads(r["commands_json"]) if r["commands_json"] else [],
                    "reason": str(r["reason"] or ""),
                    "confidence": float(r["confidence"]) if r["confidence"] is not None else None,
                    "metadata": json.loads(r["metadata_json"]) if r["metadata_json"] else {},
                    "created_at": str(r["created_at"] or ""),
                    "resolved_at": str(r["resolved_at"]) if r["resolved_at"] is not None else None,
                    "resolution_note": str(r["resolution_note"] or ""),
                }
                for r in staging_rows
            ]
            vec_rows = self._conn.execute(
                """
                SELECT kind, record_id, model_id, dim, vec_f16, updated_at
                FROM fact_vectors
                WHERE sandbox_id = ?
                ORDER BY kind ASC, record_id ASC, model_id ASC
                """,
                (sid,),
            ).fetchall()
            fact_vectors = [
                {
                    "kind": str(r["kind"]),
                    "record_id": str(r["record_id"]),
                    "model_id": str(r["model_id"]),
                    "dim": int(r["dim"]),
                    "vec_f16_b64": base64.b64encode(bytes(r["vec_f16"])).decode("ascii"),
                    "updated_at": str(r["updated_at"] or ""),
                }
                for r in vec_rows
            ]
            return {
                "format": self.PORTABLE_FORMAT,
                "format_version": self.PORTABLE_FORMAT_VERSION,
                "exported_at": _utc_now_iso(),
                "sandbox": meta,
                "facts": facts,
                "checkpoints": checkpoints,
                "staging_items": staging_items,
                "fact_vectors": fact_vectors,
                "summary": {
                    "fact_count": len(facts),
                    "latest_tx_seq": facts[-1]["tx_seq"] if facts else 0,
                    "staging_count": len(staging_items),
                    "vector_count": len(fact_vectors),
                },
            }

    def import_sandbox_dict(
        self,
        payload: dict[str, Any],
        *,
        sandbox_id: str | None = None,
        target_sandbox_id: str | None = None,
    ) -> dict[str, Any]:
        """Import a portable sandbox dict with full lossless fact & envelope fidelity.

        Never deletes existing facts; raises ValueError if target sandbox already has facts.
        """
        if not isinstance(payload, dict):
            raise TypeError("Portable import payload must be a dict")
        fmt = payload.get("format")
        if fmt is not None and fmt != self.PORTABLE_FORMAT:
            raise ValueError(f"Unsupported portable format: {fmt!r}")

        sb_meta = payload.get("sandbox") or {}
        chosen_id = target_sandbox_id or sandbox_id or sb_meta.get("sandbox_id") or ""
        sid = str(chosen_id).strip()
        if not sid:
            raise ValueError("target_sandbox_id or payload['sandbox']['sandbox_id'] is required")

        facts_in = payload.get("facts")
        if not isinstance(facts_in, list):
            raise ValueError("Portable payload must contain a 'facts' list")

        with self._lock:
            existing_facts = self.get_facts(sid)
            if existing_facts:
                raise ValueError(
                    f"Sandbox '{sid}' already contains {len(existing_facts)} facts; "
                    "import into a fresh target_sandbox_id to preserve append-only immutability"
                )
            imp_title = str(sb_meta.get("title") or sid)
            imp_desc = str(sb_meta.get("description") or "")
            imp_meta = dict(sb_meta.get("metadata") or {})
            existed_before = self.get_sandbox(sid) is not None
            self.create_sandbox(
                sid,
                title=imp_title,
                description=imp_desc,
                metadata=imp_meta,
                exist_ok=True,
            )
            if existed_before:
                self.update_sandbox_metadata(
                    sid,
                    title=imp_title,
                    description=imp_desc,
                    metadata=imp_meta,
                )

            ordered = sorted(facts_in, key=lambda r: int(r.get("tx_seq", 0)))
            batch: list[dict[str, Any]] = []
            for row in ordered:
                rec = row.get("fact")
                if rec is None and "fact_json" in row:
                    rec = json.loads(row["fact_json"])
                if not isinstance(rec, dict):
                    rec = {}
                batch.append(
                    {
                        "kind": row["kind"],
                        "record": rec,
                        "record_id": row.get("record_id"),
                        "branch_id": row.get("branch_id", "main"),
                        "revision_id": row.get("revision_id", "rev_0"),
                        "plane_id": row.get("plane_id", "objective"),
                        "valid_from": row.get("valid_from"),
                        "valid_to": row.get("valid_to"),
                        "plugin_id": row.get("plugin_id"),
                        "plugin_semver": row.get("plugin_semver"),
                        "schema_version": row.get("schema_version", "1.0.0"),
                        "tombstone": bool(row.get("tombstone", False)),
                        "created_at": row.get("created_at"),
                    }
                )

            tx_seqs = self.append_facts(sid, batch)

            # Restore checkpoints from portable export bundle with remapped tx_seqs
            checkpoints_in = payload.get("checkpoints")
            imported_checkpoints = 0
            if isinstance(checkpoints_in, list) and checkpoints_in:
                orig_seqs = [int(r.get("tx_seq", 0)) for r in ordered]
                for chk in checkpoints_in:
                    if not isinstance(chk, dict):
                        continue
                    orig_at = int(chk.get("at_tx_seq", 0))
                    new_at_seq = 0
                    for idx, oseq in enumerate(orig_seqs):
                        if oseq <= orig_at and idx < len(tx_seqs):
                            new_at_seq = int(tx_seqs[idx])
                    raw_cid = str(chk.get("checkpoint_id") or "").strip()
                    if raw_cid:
                        exists = self._conn.execute(
                            "SELECT 1 FROM snapshots WHERE checkpoint_id = ?",
                            (raw_cid,),
                        ).fetchone()
                        cid = f"chk_{uuid.uuid4().hex[:12]}" if exists is not None else raw_cid
                    else:
                        cid = f"chk_{uuid.uuid4().hex[:12]}"

                    raw_snap = chk.get("snapshot")
                    if isinstance(raw_snap, dict):
                        snap_data = copy.deepcopy(raw_snap)
                        snap_data["sandbox_id"] = sid
                        snap_data["latest_tx_seq"] = new_at_seq
                    else:
                        snap_data = self.snapshot(sid, up_to_tx_seq=new_at_seq)

                    self._conn.execute(
                        """
                        INSERT INTO snapshots (checkpoint_id, sandbox_id, at_tx_seq, label, snapshot_json, created_at)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (
                            cid,
                            sid,
                            new_at_seq,
                            str(chk.get("label") or ""),
                            json.dumps(snap_data, ensure_ascii=False, allow_nan=False),
                            str(chk.get("created_at") or _utc_now_iso()),
                        ),
                    )
                    imported_checkpoints += 1
                self._conn.commit()

            # Restore staging_items if present
            staging_in = payload.get("staging_items")
            imported_staging = 0
            if isinstance(staging_in, list) and staging_in:
                for stg in staging_in:
                    if not isinstance(stg, dict):
                        continue
                    raw_stg_id = str(stg.get("staging_id") or "").strip()
                    if raw_stg_id:
                        exists = self._conn.execute(
                            "SELECT 1 FROM staging_items WHERE staging_id = ?",
                            (raw_stg_id,),
                        ).fetchone()
                        stg_id = f"stg_{uuid.uuid4().hex[:12]}" if exists is not None else raw_stg_id
                    else:
                        stg_id = f"stg_{uuid.uuid4().hex[:12]}"
                    cmds_raw = stg.get("commands")
                    cmds_json = (
                        stg["commands_json"]
                        if isinstance(stg.get("commands_json"), str)
                        else json.dumps(list(cmds_raw or []), ensure_ascii=False, sort_keys=True)
                    )
                    meta_raw = stg.get("metadata")
                    meta_json = (
                        stg["metadata_json"]
                        if isinstance(stg.get("metadata_json"), str)
                        else json.dumps(dict(meta_raw or {}), ensure_ascii=False, sort_keys=True)
                    )
                    self._conn.execute(
                        """
                        INSERT INTO staging_items (
                            staging_id, sandbox_id, status, commands_json, reason,
                            confidence, metadata_json, created_at, resolved_at, resolution_note
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            stg_id,
                            sid,
                            str(stg.get("status") or "pending"),
                            cmds_json,
                            str(stg.get("reason") or ""),
                            float(stg["confidence"]) if stg.get("confidence") is not None else None,
                            meta_json,
                            str(stg.get("created_at") or _utc_now_iso()),
                            str(stg["resolved_at"]) if stg.get("resolved_at") is not None else None,
                            str(stg.get("resolution_note") or ""),
                        ),
                    )
                    imported_staging += 1
                self._conn.commit()

            # Restore fact_vectors if present
            vectors_in = payload.get("fact_vectors")
            imported_vectors = 0
            if isinstance(vectors_in, list) and vectors_in:
                for vec in vectors_in:
                    if not isinstance(vec, dict):
                        continue
                    kind_v = str(vec.get("kind") or "").strip()
                    rid_v = str(vec.get("record_id") or "").strip()
                    if not kind_v or not rid_v:
                        continue
                    model_v = str(vec.get("model_id") or "default")
                    b64 = vec.get("vec_f16_b64")
                    if isinstance(b64, str) and b64:
                        blob = base64.b64decode(b64.encode("ascii"))
                        dim_v = int(vec.get("dim") or (len(blob) // 2))
                        self._conn.execute(
                            """
                            INSERT INTO fact_vectors (sandbox_id, kind, record_id, model_id, dim, vec_f16, updated_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                            ON CONFLICT(sandbox_id, kind, record_id, model_id)
                            DO UPDATE SET dim = excluded.dim, vec_f16 = excluded.vec_f16, updated_at = excluded.updated_at
                            """,
                            (
                                sid,
                                kind_v,
                                rid_v,
                                model_v,
                                dim_v,
                                blob,
                                str(vec.get("updated_at") or _utc_now_iso()),
                            ),
                        )
                        imported_vectors += 1
                    elif isinstance(vec.get("vector"), (list, tuple)):
                        self.upsert_vector(sid, kind_v, rid_v, vec["vector"], model_id=model_v)
                        imported_vectors += 1
                self._conn.commit()

            return {
                "sandbox_id": sid,
                "imported_facts": len(tx_seqs),
                "imported_checkpoints": imported_checkpoints,
                "imported_staging_items": imported_staging,
                "imported_vectors": imported_vectors,
                "tx_seqs": tx_seqs,
                "latest_tx_seq": tx_seqs[-1] if tx_seqs else 0,
            }


    # ------------------------------------------------------------------
    # Staging queue (human-in-the-loop review before canonical commit)
    # ------------------------------------------------------------------

    def add_staging_item(
        self,
        sandbox_id: str,
        commands: list[dict[str, Any]],
        *,
        reason: str = "",
        confidence: float | None = None,
        metadata: dict[str, Any] | None = None,
        staging_id: str | None = None,
    ) -> dict[str, Any]:
        sid = str(staging_id or f"stg_{uuid.uuid4().hex[:12]}")
        now = _utc_now_iso()
        cmds_json = json.dumps(list(commands), ensure_ascii=False, sort_keys=True)
        meta_json = json.dumps(dict(metadata or {}), ensure_ascii=False, sort_keys=True)
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO staging_items (
                    staging_id, sandbox_id, status, commands_json, reason,
                    confidence, metadata_json, created_at
                ) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?)
                """,
                (sid, sandbox_id, cmds_json, str(reason), confidence, meta_json, now),
            )
            self._conn.commit()
        return {
            "staging_id": sid,
            "sandbox_id": sandbox_id,
            "status": "pending",
            "commands": copy.deepcopy(list(commands)),
            "reason": str(reason),
            "confidence": confidence,
            "metadata": copy.deepcopy(dict(metadata or {})),
            "created_at": now,
        }

    def get_staging_item(self, sandbox_id: str, staging_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT staging_id, sandbox_id, status, commands_json, reason,
                       confidence, metadata_json, created_at, resolved_at, resolution_note
                FROM staging_items WHERE sandbox_id = ? AND staging_id = ?
                """,
                (sandbox_id, staging_id),
            ).fetchone()
        if row is None:
            return None
        return {
            "staging_id": row["staging_id"],
            "sandbox_id": row["sandbox_id"],
            "status": row["status"],
            "commands": json.loads(row["commands_json"]),
            "reason": row["reason"],
            "confidence": row["confidence"],
            "metadata": json.loads(row["metadata_json"] or "{}"),
            "created_at": row["created_at"],
            "resolved_at": row["resolved_at"],
            "resolution_note": row["resolution_note"],
        }

    def list_staging_items(
        self,
        sandbox_id: str,
        *,
        status: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        clauses = ["sandbox_id = ?"]
        params: list[Any] = [sandbox_id]
        if status is not None:
            clauses.append("status = ?")
            params.append(str(status))
        params.append(max(1, int(limit)))
        with self._lock:
            rows = self._conn.execute(
                f"""
                SELECT staging_id, sandbox_id, status, commands_json, reason,
                       confidence, metadata_json, created_at, resolved_at, resolution_note
                FROM staging_items
                WHERE {' AND '.join(clauses)}
                ORDER BY created_at DESC
                LIMIT ?
                """,
                params,
            ).fetchall()
        return [
            {
                "staging_id": r["staging_id"],
                "sandbox_id": r["sandbox_id"],
                "status": r["status"],
                "commands": json.loads(r["commands_json"]),
                "reason": r["reason"],
                "confidence": r["confidence"],
                "metadata": json.loads(r["metadata_json"] or "{}"),
                "created_at": r["created_at"],
                "resolved_at": r["resolved_at"],
                "resolution_note": r["resolution_note"],
            }
            for r in rows
        ]

    def update_staging_status(
        self,
        sandbox_id: str,
        staging_id: str,
        status: str,
        *,
        resolution_note: str = "",
    ) -> bool:
        now = _utc_now_iso()
        with self._lock:
            cur = self._conn.execute(
                """
                UPDATE staging_items
                SET status = ?, resolved_at = ?, resolution_note = ?
                WHERE sandbox_id = ? AND staging_id = ?
                """,
                (str(status), now, str(resolution_note), sandbox_id, staging_id),
            )
            self._conn.commit()
            return cur.rowcount > 0

    # ------------------------------------------------------------------
    # Co-located float16 vector store & cosine search (graceful fallback)
    # ------------------------------------------------------------------

    def upsert_vector(
        self,
        sandbox_id: str,
        kind: str,
        record_id: str,
        vector: list[float] | tuple[float, ...],
        *,
        model_id: str = "default",
    ) -> dict[str, Any]:
        import struct

        vals = [float(x) for x in vector]
        if not vals:
            raise ValueError("vector must be non-empty")
        blob = struct.pack(f"<{len(vals)}e", *vals)
        norm_kind = normalize_kind(kind)
        now = _utc_now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO fact_vectors (sandbox_id, kind, record_id, model_id, dim, vec_f16, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(sandbox_id, kind, record_id, model_id)
                DO UPDATE SET dim = excluded.dim, vec_f16 = excluded.vec_f16, updated_at = excluded.updated_at
                """,
                (sandbox_id, norm_kind, str(record_id), str(model_id), len(vals), blob, now),
            )
            self._conn.commit()
        return {
            "sandbox_id": sandbox_id,
            "kind": norm_kind,
            "record_id": str(record_id),
            "model_id": str(model_id),
            "dim": len(vals),
            "bytes": len(blob),
        }

    def search_vectors(
        self,
        sandbox_id: str,
        query_vector: list[float] | tuple[float, ...],
        *,
        model_id: str = "default",
        kinds: list[str] | None = None,
        allowed_record_ids: set[str] | list[str] | None = None,
        top_k: int = 10,
        include_retired: bool = False,
    ) -> list[dict[str, Any]]:
        import math as _math
        import struct

        q = [float(x) for x in query_vector]
        if not q:
            return []
        q_norm = _math.sqrt(sum(v * v for v in q))
        if q_norm == 0.0:
            return []
        q_dim = len(q)

        clauses = ["sandbox_id = ?", "model_id = ?", "dim = ?"]
        params: list[Any] = [sandbox_id, str(model_id), q_dim]
        if kinds:
            norm_kinds = [normalize_kind(k) for k in kinds]
            placeholders = ", ".join("?" for _ in norm_kinds)
            clauses.append(f"kind IN ({placeholders})")
            params.extend(norm_kinds)
        allowed_set = {str(x) for x in allowed_record_ids} if allowed_record_ids is not None else None

        with self._lock:
            rows = self._conn.execute(
                f"SELECT kind, record_id, dim, vec_f16 FROM fact_vectors WHERE {' AND '.join(clauses)}",
                params,
            ).fetchall()
            tombstoned_keys: set[tuple[str, str]] = set()
            if not include_retired and rows:
                t_rows = self._conn.execute(
                    """
                    SELECT kind, record_id, tombstone
                    FROM facts
                    WHERE sandbox_id = ? AND record_id IS NOT NULL
                    ORDER BY tx_seq ASC
                    """,
                    (sandbox_id,),
                ).fetchall()
                latest_tomb: dict[tuple[str, str], int] = {}
                for tr in t_rows:
                    latest_tomb[(normalize_kind(str(tr["kind"])), str(tr["record_id"]))] = int(tr["tombstone"] or 0)
                tombstoned_keys = {k for k, v in latest_tomb.items() if v != 0}

        scored: list[dict[str, Any]] = []
        for r in rows:
            rid = str(r["record_id"])
            rkind = normalize_kind(str(r["kind"]))
            if not include_retired and (rkind, rid) in tombstoned_keys:
                continue
            if allowed_set is not None and rid not in allowed_set:
                continue
            vec = struct.unpack(f"<{int(r['dim'])}e", r["vec_f16"])
            v_norm = _math.sqrt(sum(v * v for v in vec))
            if v_norm == 0.0:
                continue
            sim = sum(a * b for a, b in zip(q, vec)) / (q_norm * v_norm)
            scored.append(
                {
                    "kind": str(r["kind"]),
                    "record_id": rid,
                    "score": round(float(sim), 6),
                    "model_id": str(model_id),
                }
            )
        scored.sort(key=lambda item: item["score"], reverse=True)
        return scored[: max(1, int(top_k))]
