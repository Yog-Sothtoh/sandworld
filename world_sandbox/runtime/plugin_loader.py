"""Dual-track 7-slot plugin loader, Trait negotiation engine, and BridgeContract resolver.

Zone A infrastructure adapter:
- Track 1 (Declarative): loads JSON/YAML manifests (+ optional .lp ASP rule sources) with
  strict security enforcement prohibiting arbitrary code execution.
- Track 2 (Trusted Python SPI): requires explicit `trusted=True` opt-in before importing
  Python modules or plugin files.
- 7-slot PluginBundle lifecycle registry:
  1. schemas_and_registries
  2. math_and_logic_operators
  3. rule_evaluators (callables, declarative specs, and .lp ASP rules)
  4. query_projections
  5. brief_adapters
  6. visual_metadata
  7. composition_and_bridges (traits, incompatible_traits, bridge_contracts)
- Trait negotiation & conflict detector raising TraitConflictError whenever two mounted
  plugins declare incompatible traits on overlapping scopes without explicit LawScopeBinding
  priority or override resolution.
- Cross-domain BridgeContract translator preserving unmapped attributes losslessly as
  `preserve_opaque_dormant` and automatically re-awakening them upon returning to source domain.
- Lossless unmount marking plugin extension records `plugin_absent_opaque` without deleting
  any historical facts.
"""

from __future__ import annotations

import copy
import importlib
import importlib.util
import json
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

from world_sandbox.kernel.laws import TraitConflictError as KernelTraitConflictError
from world_sandbox.kernel.receipt import EvaluationReceipt
from world_sandbox.kernel.relations import BridgeContract


class PluginError(Exception):
    """Base error for plugin loading, mounting, or lifecycle operations."""


class PluginSecurityError(PluginError):
    """Raised when untrusted or declarative input attempts code execution."""


class TraitConflictError(KernelTraitConflictError, PluginError):
    """Raised when two plugins declare incompatible traits on the same scope without override."""

    def __init__(
        self,
        *,
        plugin_a: str,
        plugin_b: str,
        scope_ref: str,
        trait_name: str,
        value_a: Any,
        value_b: Any,
        reason: str = "",
    ) -> None:
        self.plugin_a = plugin_a
        self.plugin_b = plugin_b
        self.scope_ref = scope_ref
        self.trait_name = trait_name
        self.value_a = value_a
        self.value_b = value_b
        self.reason = reason or (
            f"Trait conflict on '{trait_name}' in scope '{scope_ref}' between "
            f"'{plugin_a}' ({value_a!r}) and '{plugin_b}' ({value_b!r}); "
            "declare explicit LawScopeBinding priority or override resolution."
        )
        KernelTraitConflictError.__init__(
            self,
            self.reason,
            conflicts=[
                {
                    "plugin_a": plugin_a,
                    "plugin_b": plugin_b,
                    "scope": scope_ref,
                    "trait": trait_name,
                    "values": [value_a, value_b],
                }
            ],
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "plugin_a": self.plugin_a,
            "plugin_b": self.plugin_b,
            "scope_ref": self.scope_ref,
            "trait_name": self.trait_name,
            "value_a": self.value_a,
            "value_b": self.value_b,
            "reason": self.reason,
        }


_FORBIDDEN_DECLARATIVE_KEYS: frozenset[str] = frozenset(
    {
        "python_module",
        "python_entry",
        "python_file",
        "entrypoint",
        "code",
        "exec",
        "eval",
        "callable",
        "import_path",
        "module",
    }
)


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


@dataclass
class PluginBundle:
    """Unified 7-slot plugin lifecycle bundle for declarative and trusted-code plugins."""

    plugin_id: str
    plugin_semver: str = "1.0.0"
    schema_version: str = "1.0.0"
    track: str = "declarative"  # "declarative" | "trusted_code"
    title: str = ""
    description: str = ""
    scope_refs: list[str] = field(default_factory=lambda: ["global"])
    status: str = "active"
    source_path: str | None = None

    # 7 standard lifecycle slots
    schemas_and_registries: dict[str, Any] = field(default_factory=dict)
    math_and_logic_operators: dict[str, Any] = field(default_factory=dict)
    rule_evaluators: dict[str, Any] = field(default_factory=dict)
    query_projections: dict[str, Any] = field(default_factory=dict)
    brief_adapters: list[Any] = field(default_factory=list)
    visual_metadata: dict[str, Any] = field(default_factory=dict)
    composition_and_bridges: dict[str, Any] = field(default_factory=dict)

    # Convenience top-level fields synchronized with slot 3 and slot 7
    traits: dict[str, Any] = field(default_factory=dict)
    incompatible_traits: dict[str, Any] | list[str] = field(default_factory=list)
    bridge_contracts: list[dict[str, Any]] = field(default_factory=list)
    asp_rules: list[str] = field(default_factory=list)
    asp_files: list[str] = field(default_factory=list)
    rule_profiles: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def all_traits(self) -> dict[str, Any]:
        merged = dict(self.composition_and_bridges.get("traits") or {})
        merged.update(self.traits)
        return merged

    def all_incompatible_traits(self) -> dict[str, list[Any] | None]:
        """Normalize incompatible_traits declarations into {trait_name: forbidden_values | None}."""
        out: dict[str, list[Any] | None] = {}
        sources = [
            self.composition_and_bridges.get("incompatible_traits"),
            self.incompatible_traits,
        ]
        for src in sources:
            if isinstance(src, list):
                for item in src:
                    if isinstance(item, str) and item.strip():
                        out[item.strip()] = None
            elif isinstance(src, dict):
                for k, v in src.items():
                    if v is None:
                        out[str(k)] = None
                    elif isinstance(v, (list, tuple, set)):
                        out[str(k)] = list(v)
                    else:
                        out[str(k)] = [v]
        return out

    def all_bridges(self) -> list[dict[str, Any]]:
        raw: list[Any] = []
        raw.extend(self.composition_and_bridges.get("bridge_contracts") or [])
        raw.extend(self.bridge_contracts or [])
        seen: set[str] = set()
        result: list[dict[str, Any]] = []
        for item in raw:
            bdict = item.to_dict() if hasattr(item, "to_dict") else dict(item)
            bid = str(bdict.get("bridge_id") or f"{bdict.get('source_domain')}->{bdict.get('target_domain')}")
            if bid in seen:
                continue
            seen.add(bid)
            result.append(bdict)
        return result

    def profile_ids(self) -> set[str]:
        ids: set[str] = {self.plugin_id}
        ids.update(str(p) for p in self.rule_profiles)
        ids.update(str(k) for k in self.rule_evaluators.keys())
        reg_profiles = self.schemas_and_registries.get("rule_profiles")
        if isinstance(reg_profiles, dict):
            ids.update(str(k) for k in reg_profiles.keys())
        return ids

    def declared_slots(self) -> list[str]:
        slots: list[str] = []
        if self.schemas_and_registries:
            slots.append("schemas_and_registries")
        if self.math_and_logic_operators:
            slots.append("math_and_logic_operators")
        if self.rule_evaluators or self.asp_rules or self.asp_files:
            slots.append("rule_evaluators")
        if self.query_projections:
            slots.append("query_projections")
        if self.brief_adapters:
            slots.append("brief_adapters")
        if self.visual_metadata:
            slots.append("visual_metadata")
        if self.composition_and_bridges or self.all_traits() or self.all_bridges():
            slots.append("composition_and_bridges")
        return slots

    def to_manifest_dict(self) -> dict[str, Any]:
        """JSON-safe manifest summary suitable for SQLite ledger persistence."""
        return {
            "plugin_id": self.plugin_id,
            "plugin_semver": self.plugin_semver,
            "schema_version": self.schema_version,
            "track": self.track,
            "title": self.title or self.plugin_id,
            "description": self.description,
            "scope_refs": list(self.scope_refs or ["global"]),
            "status": self.status,
            "traits": copy.deepcopy(self.all_traits()),
            "incompatible_traits": copy.deepcopy(self.incompatible_traits),
            "rule_profiles": sorted(self.profile_ids()),
            "slots": self.declared_slots(),
            "query_projections": sorted(str(k) for k in self.query_projections.keys()),
            "visual_metadata": copy.deepcopy(self.visual_metadata),
            "bridge_ids": [b.get("bridge_id") for b in self.all_bridges() if b.get("bridge_id")],
            "asp_rule_count": len(self.asp_rules),
            "asp_rules": list(self.asp_rules) if self.track == "declarative" else [],
            "rule_evaluators": {
                str(k): copy.deepcopy(v)
                for k, v in self.rule_evaluators.items()
                if isinstance(v, dict)
            },
            "metadata": copy.deepcopy(self.metadata),
        }

    def to_dict(self) -> dict[str, Any]:
        return self.to_manifest_dict()

    @classmethod
    def from_dict(cls, data: dict[str, Any], *, track: str = "declarative", source_path: str | None = None) -> PluginBundle:
        pid = str(data.get("plugin_id") or "").strip()
        if not pid:
            raise PluginError("Plugin manifest requires a non-empty 'plugin_id'")
        slots = data.get("slots") if isinstance(data.get("slots"), dict) else {}
        comp = copy.deepcopy(
            data.get("composition_and_bridges")
            or slots.get("composition_and_bridges")
            or {}
        )
        return cls(
            plugin_id=pid,
            plugin_semver=str(data.get("plugin_semver") or data.get("version") or "1.0.0"),
            schema_version=str(data.get("schema_version") or "1.0.0"),
            track=track,
            title=str(data.get("title") or pid),
            description=str(data.get("description") or ""),
            scope_refs=list(data.get("scope_refs") or ["global"]),
            status=str(data.get("status") or "active"),
            source_path=source_path,
            schemas_and_registries=copy.deepcopy(
                data.get("schemas_and_registries")
                or slots.get("schemas_and_registries")
                or data.get("registries")
                or {}
            ),
            math_and_logic_operators=copy.deepcopy(
                data.get("math_and_logic_operators")
                or slots.get("math_and_logic_operators")
                or {}
            ),
            rule_evaluators=copy.deepcopy(
                data.get("rule_evaluators")
                or slots.get("rule_evaluators")
                or {}
            ),
            query_projections=copy.deepcopy(
                data.get("query_projections")
                or slots.get("query_projections")
                or {}
            ),
            brief_adapters=copy.deepcopy(
                data.get("brief_adapters")
                or slots.get("brief_adapters")
                or []
            ),
            visual_metadata=copy.deepcopy(
                data.get("visual_metadata")
                or slots.get("visual_metadata")
                or {}
            ),
            composition_and_bridges=comp,
            traits=copy.deepcopy(data.get("traits") or comp.get("traits") or {}),
            incompatible_traits=copy.deepcopy(
                data.get("incompatible_traits") or comp.get("incompatible_traits") or []
            ),
            bridge_contracts=copy.deepcopy(
                data.get("bridge_contracts") or comp.get("bridge_contracts") or []
            ),
            asp_rules=list(data.get("asp_rules") or []),
            asp_files=list(data.get("asp_files") or []),
            rule_profiles=list(data.get("rule_profiles") or []),
            metadata=copy.deepcopy(data.get("metadata") or {}),
        )


_MAX_DECLARATIVE_DEPTH: int = 64


def _assert_declarative_safe(
    obj: Any,
    path: str = "root",
    *,
    _depth: int = 0,
    max_depth: int = _MAX_DECLARATIVE_DEPTH,
) -> None:
    """Recursively reject executable keys, callables, or excessive nesting in declarative payloads."""
    if _depth > max_depth:
        raise PluginSecurityError(
            f"Declarative plugin payload exceeded maximum nesting depth ({max_depth}) at '{path}'"
        )
    if callable(obj):
        raise PluginSecurityError(
            f"Declarative plugin payload cannot contain callable objects at '{path}'"
        )
    if isinstance(obj, dict):
        for k, v in obj.items():
            if callable(k):
                raise PluginSecurityError(
                    f"Declarative plugin payload cannot contain callable keys at '{path}'"
                )
            key_lower = str(k).strip().lower()
            if key_lower in _FORBIDDEN_DECLARATIVE_KEYS:
                raise PluginSecurityError(
                    f"Declarative plugin rejected forbidden executable field '{k}' at '{path}'"
                )
            _assert_declarative_safe(v, f"{path}.{k}", _depth=_depth + 1, max_depth=max_depth)
    elif isinstance(obj, (list, tuple, set, frozenset)):
        for i, item in enumerate(obj):
            _assert_declarative_safe(item, f"{path}[{i}]", _depth=_depth + 1, max_depth=max_depth)


def _scopes_overlap(scopes_a: list[str], scopes_b: list[str]) -> list[str]:
    sa = set(scopes_a or ["global"])
    sb = set(scopes_b or ["global"])
    overlaps: list[str] = []
    if "global" in sa and "global" in sb:
        overlaps.append("global")
    elif "global" in sa:
        overlaps.extend(sorted(sb))
    elif "global" in sb:
        overlaps.extend(sorted(sa))
    else:
        overlaps.extend(sorted(sa & sb))
    return overlaps


def _binding_matches_plugin(binding: dict[str, Any], bundle: PluginBundle) -> bool:
    profiles = bundle.profile_ids()
    rp = str(binding.get("rule_profile_id") or "")
    params = binding.get("parameters") or {}
    if rp in profiles:
        return True
    if str(params.get("plugin_id") or "") == bundle.plugin_id:
        return True
    return False


def _binding_matches_scope(binding: dict[str, Any], scope_ref: str) -> bool:
    bs = str(binding.get("scope_ref") or "global")
    return bs == scope_ref or bs == "global" or scope_ref == "global"


def _has_explicit_law_resolution(
    bundle_a: PluginBundle,
    bundle_b: PluginBundle,
    scope_ref: str,
    trait_name: str,
    law_bindings: list[dict[str, Any]] | None,
) -> bool:
    """Check whether active LawScopeBindings explicitly negotiate priority or override."""
    if not law_bindings:
        return False

    active = [
        b
        for b in law_bindings
        if isinstance(b, dict)
        and b.get("active", True)
        and _binding_matches_scope(b, scope_ref)
    ]
    if not active:
        return False

    bindings_a = [b for b in active if _binding_matches_plugin(b, bundle_a)]
    bindings_b = [b for b in active if _binding_matches_plugin(b, bundle_b)]

    # 1. Explicit override declaration in binding parameters
    for b_list, other in ((bindings_a, bundle_b), (bindings_b, bundle_a)):
        other_ids = other.profile_ids()
        for b in b_list:
            params = b.get("parameters") or {}
            overrides = set()
            for key in ("overrides", "override_plugins", "override_profiles"):
                val = params.get(key)
                if isinstance(val, (list, tuple, set)):
                    overrides.update(str(x) for x in val)
                elif isinstance(val, str):
                    overrides.add(val)
            single = params.get("override_plugin") or params.get("override_profile")
            if single:
                overrides.add(str(single))
            if overrides & other_ids or "*" in overrides:
                return True
            resolved_traits = params.get("resolved_traits")
            if isinstance(resolved_traits, (list, tuple, set)) and trait_name in resolved_traits:
                return True

    # 2. Both plugins have explicit active bindings on this scope with distinct priority
    if bindings_a and bindings_b:
        prio_a = max(int(b.get("priority", 100)) for b in bindings_a)
        prio_b = max(int(b.get("priority", 100)) for b in bindings_b)
        if prio_a != prio_b:
            return True

    return False


class PluginLoader:
    """Thread-safe dual-track 7-slot plugin registry, trait negotiator, and bridge resolver.

    Internally buckets plugins and bridge contracts by `sandbox_id` so mounting/unmounting
    in sandbox A never pollutes sandbox B, while preserving full backward compatibility
    when `sandbox_id` is omitted (default bucket).
    """

    _DEFAULT_BUCKET = "__default__"

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._plugins_by_sandbox: dict[str, dict[str, PluginBundle]] = {
            self._DEFAULT_BUCKET: {}
        }
        self._bridges_by_sandbox: dict[str, dict[str, dict[str, Any]]] = {
            self._DEFAULT_BUCKET: {}
        }
        # Backward-compatible aliases to the default bucket
        self._plugins: dict[str, PluginBundle] = self._plugins_by_sandbox[self._DEFAULT_BUCKET]
        self._bridges: dict[str, dict[str, Any]] = self._bridges_by_sandbox[self._DEFAULT_BUCKET]

    def _bucket_key(self, sandbox_id: str | None = None) -> str:
        if sandbox_id is None:
            return self._DEFAULT_BUCKET
        sid = str(sandbox_id).strip()
        return sid if sid else self._DEFAULT_BUCKET

    def _plugins_for(self, sandbox_id: str | None = None) -> dict[str, PluginBundle]:
        key = self._bucket_key(sandbox_id)
        return self._plugins_by_sandbox.setdefault(key, {})

    def _bridges_for(self, sandbox_id: str | None = None) -> dict[str, dict[str, Any]]:
        key = self._bucket_key(sandbox_id)
        return self._bridges_by_sandbox.setdefault(key, {})

    def clear_sandbox(self, sandbox_id: str) -> None:
        """Remove all runtime plugin and bridge entries for a specific sandbox."""
        key = self._bucket_key(sandbox_id)
        with self._lock:
            if key == self._DEFAULT_BUCKET:
                self._plugins.clear()
                self._bridges.clear()
            else:
                self._plugins_by_sandbox.pop(key, None)
                self._bridges_by_sandbox.pop(key, None)

    def replace_sandbox_plugins(
        self,
        sandbox_id: str | None,
        bundles: list[PluginBundle] | tuple[PluginBundle, ...] | Any,
        *,
        allow_conflicts: bool = False,
        law_bindings: list[dict[str, Any]] | None = None,
    ) -> list[dict[str, Any]]:
        """Atomically replace a sandbox's plugin & bridge buckets under a single lock.

        When `allow_conflicts=False`, validates all incoming bundles against each other
        before mutating state so a TraitConflictError never leaves a half-committed bucket.
        When `allow_conflicts=True`, skips TraitConflictError checks (for rollback/import
        restoration of historically force-exempted plugins).
        """
        bundle_list = list(bundles or [])
        key = self._bucket_key(sandbox_id)
        with self._lock:
            new_plugins: dict[str, PluginBundle] = {}
            new_bridges: dict[str, dict[str, Any]] = {}

            for bundle in bundle_list:
                if not isinstance(bundle, PluginBundle):
                    raise PluginError(
                        f"replace_sandbox_plugins expects PluginBundle instances, got {type(bundle).__name__}"
                    )
                if not allow_conflicts:
                    conflicts = self.detect_trait_conflicts(
                        bundle,
                        law_bindings=law_bindings,
                        existing_bundles=list(new_plugins.values()),
                        sandbox_id=sandbox_id,
                    )
                    if conflicts:
                        raise conflicts[0]
                new_plugins[bundle.plugin_id] = bundle
                for bdict in bundle.all_bridges():
                    bcopy = copy.deepcopy(dict(bdict))
                    bid = str(
                        bcopy.get("bridge_id")
                        or f"bridge:{bcopy.get('source_domain', '')}->{bcopy.get('target_domain', '')}"
                    )
                    bcopy["bridge_id"] = bid
                    new_bridges[bid] = bcopy

            for bundle in new_plugins.values():
                bundle.status = "active"

            if key == self._DEFAULT_BUCKET:
                self._plugins.clear()
                self._plugins.update(new_plugins)
                self._bridges.clear()
                self._bridges.update(new_bridges)
            else:
                if new_plugins:
                    self._plugins_by_sandbox[key] = new_plugins
                else:
                    self._plugins_by_sandbox.pop(key, None)
                if new_bridges:
                    self._bridges_by_sandbox[key] = new_bridges
                else:
                    self._bridges_by_sandbox.pop(key, None)

            return [b.to_manifest_dict() for b in new_plugins.values()]

    # ------------------------------------------------------------------
    # Track 1: Declarative JSON / YAML (+ optional .lp ASP) loader
    # ------------------------------------------------------------------

    def load_declarative(
        self,
        source: str | Path | dict[str, Any],
        *,
        allowed_roots: list[str | Path] | tuple[str | Path, ...] | None = None,
    ) -> PluginBundle:
        """Load a declarative JSON/YAML (+ optional .lp) plugin with zero code execution."""
        base_dir: Path | None = None
        source_path_str: str | None = None

        if isinstance(source, dict):
            raw = copy.deepcopy(source)
        else:
            raw_str = str(source)
            if "\x00" in raw_str:
                raise PluginSecurityError("Declarative plugin path cannot contain null bytes")
            raw_path = Path(source)
            if ".." in raw_path.parts:
                raise PluginSecurityError(
                    f"Declarative plugin path traversal ('..') is prohibited: '{source}'"
                )
            p = raw_path.resolve()
            if allowed_roots is not None:
                permitted = False
                for root in allowed_roots:
                    try:
                        p.relative_to(Path(root).resolve())
                        permitted = True
                        break
                    except ValueError:
                        continue
                if not permitted:
                    raise PluginSecurityError(
                        f"Declarative plugin path '{p}' is outside allowed_roots"
                    )
            if not p.exists():
                raise PluginError(f"Declarative plugin path not found: {p}")
            if p.is_dir():
                base_dir = p
                manifest_file = None
                for cand in ("plugin.yaml", "plugin.yml", "plugin.json", "manifest.yaml", "manifest.json"):
                    cp = p / cand
                    if cp.is_file():
                        resolved_cp = cp.resolve()
                        try:
                            resolved_cp.relative_to(p)
                        except ValueError as exc:
                            raise PluginSecurityError(
                                f"Plugin manifest '{cand}' escapes plugin directory '{p}'"
                            ) from exc
                        manifest_file = resolved_cp
                        break
                if manifest_file is None:
                    raise PluginError(f"No plugin manifest (plugin.yaml/plugin.json) found in {p}")
                source_path_str = str(manifest_file)
                raw = self._parse_declarative_file(manifest_file)
            else:
                base_dir = p.parent
                source_path_str = str(p)
                raw = self._parse_declarative_file(p)

        if not isinstance(raw, dict):
            raise PluginError("Declarative plugin manifest must decode to a mapping")

        _assert_declarative_safe(raw)
        bundle = PluginBundle.from_dict(raw, track="declarative", source_path=source_path_str)

        # Safely load optional .lp ASP rules from base_dir
        if base_dir is not None:
            loaded_files: set[Path] = set()
            explicit_files = list(bundle.asp_files)
            if not explicit_files and Path(source).is_dir():
                explicit_files = [str(lp.name) for lp in sorted(base_dir.glob("*.lp"))]

            resolved_asp_files: list[str] = []
            for rel in explicit_files:
                lp_path = (base_dir / rel).resolve()
                try:
                    lp_path.relative_to(base_dir)
                except ValueError as exc:
                    raise PluginSecurityError(
                        f"ASP rule file '{rel}' escapes plugin directory '{base_dir}'"
                    ) from exc
                if lp_path.suffix.lower() != ".lp":
                    raise PluginSecurityError(
                        f"Declarative loader only loads .lp rule files, got '{lp_path.name}'"
                    )
                if not lp_path.is_file():
                    raise PluginError(f"ASP rule file not found: {lp_path}")
                if lp_path not in loaded_files:
                    loaded_files.add(lp_path)
                    bundle.asp_rules.append(lp_path.read_text(encoding="utf-8"))
                    resolved_asp_files.append(str(lp_path))
            bundle.asp_files = resolved_asp_files

        return bundle

    @staticmethod
    def _parse_declarative_file(path: Path) -> dict[str, Any]:
        suffix = path.suffix.lower()
        text = path.read_text(encoding="utf-8")
        if suffix == ".json":
            return json.loads(text)
        if suffix in (".yaml", ".yml"):
            loaded = yaml.safe_load(text)
            return loaded if isinstance(loaded, dict) else {}
        raise PluginSecurityError(
            f"Unsupported declarative plugin file extension '{suffix}'; expected .json, .yaml, or .yml"
        )

    # ------------------------------------------------------------------
    # Track 2: Explicitly-trusted Python SPI plugin loader
    # ------------------------------------------------------------------

    def load_trusted_python(
        self,
        source: str | Path | PluginBundle,
        *,
        trusted: bool = False,
        allowed_roots: list[str | Path] | None = None,
    ) -> PluginBundle:
        """Load an explicitly trusted Python SPI plugin bundle."""
        if not trusted:
            raise PluginSecurityError(
                "Python SPI plugins require explicit trusted=True authorization"
            )

        if isinstance(source, PluginBundle):
            source.track = "trusted_code"
            return source

        module: Any
        source_path_str: str | None = None

        if isinstance(source, Path) or (
            isinstance(source, str) and (source.endswith(".py") or Path(source).is_file())
        ):
            py_path = Path(source).resolve()
            if not py_path.is_file():
                raise PluginError(f"Trusted Python plugin file not found: {py_path}")
            if allowed_roots is not None:
                permitted = False
                for root in allowed_roots:
                    try:
                        py_path.relative_to(Path(root).resolve())
                        permitted = True
                        break
                    except ValueError:
                        continue
                if not permitted:
                    raise PluginSecurityError(
                        f"Trusted Python plugin '{py_path}' is outside allowed_roots"
                    )
            source_path_str = str(py_path)
            mod_name = f"ws_trusted_plugin_{py_path.stem}_{abs(hash(str(py_path)))}"
            spec = importlib.util.spec_from_file_location(mod_name, py_path)
            if spec is None or spec.loader is None:
                raise PluginError(f"Could not construct import spec for {py_path}")
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
        else:
            mod_path = str(source).strip()
            if not mod_path:
                raise PluginError("Empty Python plugin module identifier")
            source_path_str = mod_path
            module = importlib.import_module(mod_path)

        bundle_obj: Any = None
        for attr in ("create_plugin_bundle", "get_plugin_bundle", "register_plugin"):
            fn = getattr(module, attr, None)
            if callable(fn):
                bundle_obj = fn()
                break
        if bundle_obj is None and hasattr(module, "PLUGIN_BUNDLE"):
            bundle_obj = getattr(module, "PLUGIN_BUNDLE")

        if isinstance(bundle_obj, PluginBundle):
            bundle_obj.track = "trusted_code"
            if bundle_obj.source_path is None:
                bundle_obj.source_path = source_path_str
            return bundle_obj
        if isinstance(bundle_obj, dict):
            return PluginBundle.from_dict(
                bundle_obj,
                track="trusted_code",
                source_path=source_path_str,
            )
        raise PluginError(
            f"Trusted Python plugin '{source}' did not expose create_plugin_bundle() or PLUGIN_BUNDLE"
        )

    # ------------------------------------------------------------------
    # Trait negotiation & mount / unmount lifecycle
    # ------------------------------------------------------------------

    def detect_trait_conflicts(
        self,
        candidate: PluginBundle,
        *,
        law_bindings: list[dict[str, Any]] | None = None,
        existing_bundles: list[PluginBundle] | None = None,
        sandbox_id: str | None = None,
    ) -> list[TraitConflictError]:
        """Check `candidate` against mounted plugins for unresolved Trait conflicts."""
        with self._lock:
            bucket = self._plugins_for(sandbox_id)
            peers = (
                list(existing_bundles)
                if existing_bundles is not None
                else [p for pid, p in bucket.items() if pid != candidate.plugin_id]
            )

        cand_traits = candidate.all_traits()
        cand_incompat = candidate.all_incompatible_traits()
        conflicts: list[TraitConflictError] = []

        for peer in peers:
            if peer.plugin_id == candidate.plugin_id:
                continue
            overlaps = _scopes_overlap(candidate.scope_refs, peer.scope_refs)
            if not overlaps:
                continue

            peer_traits = peer.all_traits()
            peer_incompat = peer.all_incompatible_traits()

            for scope in overlaps:
                # 0. Exclusive group check (aligned with kernel.laws.detect_trait_conflicts)
                grp_a = cand_traits.get("exclusive_group")
                grp_b = peer_traits.get("exclusive_group")
                if grp_a and grp_b and grp_a == grp_b:
                    if not _has_explicit_law_resolution(candidate, peer, scope, "exclusive_group", law_bindings):
                        conflicts.append(
                            TraitConflictError(
                                plugin_a=candidate.plugin_id,
                                plugin_b=peer.plugin_id,
                                scope_ref=scope,
                                trait_name="exclusive_group",
                                value_a=grp_a,
                                value_b=grp_b,
                            )
                        )
                        continue

                # 0b. provides_traits vs incompatible_traits check
                prov_a = set(cand_traits.get("provides_traits") or [])
                prov_b = set(peer_traits.get("provides_traits") or [])
                inc_a_set = set(cand_traits.get("incompatible_traits") or []) | set(cand_incompat.keys())
                inc_b_set = set(peer_traits.get("incompatible_traits") or []) | set(peer_incompat.keys())
                clash = (inc_a_set & prov_b) | (inc_b_set & prov_a)
                for c_trait in sorted(clash):
                    if not _has_explicit_law_resolution(candidate, peer, scope, c_trait, law_bindings):
                        conflicts.append(
                            TraitConflictError(
                                plugin_a=candidate.plugin_id,
                                plugin_b=peer.plugin_id,
                                scope_ref=scope,
                                trait_name=c_trait,
                                value_a="provided/incompatible",
                                value_b="incompatible/provided",
                            )
                        )

                # 1. Shared trait key with distinct values
                meta_keys = {"scope", "provides_traits", "incompatible_traits", "exclusive_group"}
                shared_keys = sorted((set(cand_traits.keys()) & set(peer_traits.keys())) - meta_keys)
                for tkey in shared_keys:
                    va = cand_traits[tkey]
                    vb = peer_traits[tkey]
                    if va == vb:
                        continue
                    if _has_explicit_law_resolution(candidate, peer, scope, tkey, law_bindings):
                        continue
                    conflicts.append(
                        TraitConflictError(
                            plugin_a=candidate.plugin_id,
                            plugin_b=peer.plugin_id,
                            scope_ref=scope,
                            trait_name=tkey,
                            value_a=va,
                            value_b=vb,
                        )
                    )

                # 2. Candidate declares incompatibility with a trait carried by peer
                for tkey, forbidden_vals in cand_incompat.items():
                    if tkey not in peer_traits:
                        continue
                    pval = peer_traits[tkey]
                    if forbidden_vals is not None and pval not in forbidden_vals:
                        continue
                    if _has_explicit_law_resolution(candidate, peer, scope, tkey, law_bindings):
                        continue
                    conflicts.append(
                        TraitConflictError(
                            plugin_a=candidate.plugin_id,
                            plugin_b=peer.plugin_id,
                            scope_ref=scope,
                            trait_name=tkey,
                            value_a=f"incompatible({forbidden_vals or '*'})",
                            value_b=pval,
                        )
                    )

                # 3. Peer declares incompatibility with a trait carried by candidate
                for tkey, forbidden_vals in peer_incompat.items():
                    if tkey not in cand_traits:
                        continue
                    cval = cand_traits[tkey]
                    if forbidden_vals is not None and cval not in forbidden_vals:
                        continue
                    if _has_explicit_law_resolution(candidate, peer, scope, tkey, law_bindings):
                        continue
                    conflicts.append(
                        TraitConflictError(
                            plugin_a=peer.plugin_id,
                            plugin_b=candidate.plugin_id,
                            scope_ref=scope,
                            trait_name=tkey,
                            value_a=f"incompatible({forbidden_vals or '*'})",
                            value_b=cval,
                        )
                    )

        return conflicts

    def detect_rule_conflicts(
        self,
        candidate: PluginBundle,
        *,
        sandbox_id: str | None = None,
    ) -> list[PluginError]:
        """Validate rule_id uniqueness, hard_invariant protection, and acyclic supersedes."""
        errors: list[PluginError] = []
        existing_bundles = {
            pid: b
            for pid, b in self._plugins_for(sandbox_id).items()
            if pid != candidate.plugin_id
        }

        def _extract_rule_meta(spec: Any) -> tuple[str, list[str]]:
            if isinstance(spec, dict):
                pclass = str(spec.get("policy_class") or "exemptible_default").strip().lower()
                raw_sup = spec.get("supersedes") or []
                if isinstance(raw_sup, str):
                    sup = [raw_sup]
                elif isinstance(raw_sup, list):
                    sup = [str(x) for x in raw_sup if x]
                else:
                    sup = []
                return pclass, sup
            return "exemptible_default", []

        existing_rules: dict[str, tuple[str, str, list[str]]] = {}
        for pid, b in existing_bundles.items():
            for rid, spec in (b.rule_evaluators or {}).items():
                pclass, sup = _extract_rule_meta(spec)
                existing_rules[str(rid)] = (pid, pclass, sup)

        all_supersedes: dict[str, list[str]] = {
            rid: list(sup) for rid, (_, _, sup) in existing_rules.items()
        }
        all_policy: dict[str, str] = {
            rid: pclass for rid, (_, pclass, _) in existing_rules.items()
        }

        for rid_raw, spec in (candidate.rule_evaluators or {}).items():
            rid = str(rid_raw)
            pclass, sup = _extract_rule_meta(spec)
            if rid in existing_rules and rid not in sup:
                owner_pid = existing_rules[rid][0]
                errors.append(
                    PluginError(
                        f"Duplicate rule_id '{rid}' from plugin '{candidate.plugin_id}' "
                        f"conflicts with existing plugin '{owner_pid}' without explicit supersedes"
                    )
                )
            for target_rid in sup:
                if all_policy.get(target_rid) == "hard_invariant":
                    errors.append(
                        PluginError(
                            f"Rule '{rid}' in plugin '{candidate.plugin_id}' cannot supersede "
                            f"hard_invariant rule '{target_rid}'"
                        )
                    )
            all_supersedes[rid] = list(sup)
            all_policy[rid] = pclass

        # Cycle check on supersedes graph
        color: dict[str, int] = {}
        def _has_cycle(node: str) -> bool:
            color[node] = 1
            for nxt in all_supersedes.get(node, []):
                st = color.get(nxt, 0)
                if st == 1:
                    return True
                if st == 0 and _has_cycle(nxt):
                    return True
            color[node] = 2
            return False

        for node in list(all_supersedes.keys()):
            if color.get(node, 0) == 0 and _has_cycle(node):
                errors.append(
                    PluginError(
                        f"Cyclic supersedes chain detected involving rule '{node}' "
                        f"when mounting plugin '{candidate.plugin_id}'"
                    )
                )
                break

        return errors

    def mount_plugin(
        self,
        plugin: PluginBundle | str | Path | dict[str, Any],
        *,
        trusted: bool = False,
        allowed_roots: list[str | Path] | None = None,
        law_bindings: list[dict[str, Any]] | None = None,
        store: Any = None,
        sandbox_id: str | None = None,
    ) -> dict[str, Any]:
        """Validate traits, mount a plugin across all 7 slots, and optionally record in store."""
        if isinstance(plugin, PluginBundle):
            bundle = plugin
        elif trusted:
            bundle = self.load_trusted_python(
                plugin,
                trusted=True,
                allowed_roots=allowed_roots,
            )
        else:
            bundle = self.load_declarative(plugin, allowed_roots=allowed_roots)

        with self._lock:
            conflicts = self.detect_trait_conflicts(
                bundle,
                law_bindings=law_bindings,
                sandbox_id=sandbox_id,
            )
            if conflicts:
                raise conflicts[0]
            rule_conflicts = self.detect_rule_conflicts(bundle, sandbox_id=sandbox_id)
            if rule_conflicts:
                raise rule_conflicts[0]

            bundle.status = "active"
            self._plugins_for(sandbox_id)[bundle.plugin_id] = bundle
            for bdict in bundle.all_bridges():
                self.register_bridge(bdict, sandbox_id=sandbox_id)

            manifest = bundle.to_manifest_dict()
            tx_seq: int | None = None
            if store is not None and sandbox_id is not None:
                tx_seq = store.append_fact(
                    sandbox_id,
                    "plugins",
                    manifest,
                    record_id=bundle.plugin_id,
                    plugin_id=bundle.plugin_id,
                    plugin_semver=bundle.plugin_semver,
                    schema_version=bundle.schema_version,
                )

            return {
                "plugin_id": bundle.plugin_id,
                "plugin_semver": bundle.plugin_semver,
                "schema_version": bundle.schema_version,
                "track": bundle.track,
                "status": "active",
                "slots": bundle.declared_slots(),
                "traits": bundle.all_traits(),
                "tx_seq": tx_seq,
                "manifest": manifest,
            }

    def unmount_plugin(
        self,
        plugin_id: str,
        *,
        store: Any = None,
        sandbox_id: str | None = None,
        reason: str = "unmounted",
    ) -> dict[str, Any]:
        """Unmount plugin cleanly, degrading persisted extension records to plugin_absent_opaque."""
        pid = str(plugin_id)
        with self._lock:
            removed = self._plugins_for(sandbox_id).pop(pid, None)
            semver = removed.plugin_semver if removed else None
            sver = removed.schema_version if removed else "1.0.0"

            if store is not None and sandbox_id is not None:
                return store.mark_plugin_unmounted(
                    sandbox_id,
                    pid,
                    plugin_semver=semver,
                    schema_version=sver,
                    reason=reason,
                )

            return {
                "plugin_id": pid,
                "status": "plugin_absent_opaque",
                "was_mounted": removed is not None,
                "preserved_extension_facts": 0,
            }

    # ------------------------------------------------------------------
    # Cross-domain BridgeContract resolver
    # ------------------------------------------------------------------

    def register_bridge(self, bridge: Any, *, sandbox_id: str | None = None) -> dict[str, Any]:
        bdict = bridge.to_dict() if hasattr(bridge, "to_dict") else copy.deepcopy(dict(bridge))
        bid = str(
            bdict.get("bridge_id")
            or f"bridge:{bdict.get('source_domain', '')}->{bdict.get('target_domain', '')}"
        )
        bdict["bridge_id"] = bid
        with self._lock:
            self._bridges_for(sandbox_id)[bid] = bdict
        return bdict

    def find_bridge(
        self,
        source_domain: str,
        target_domain: str,
        *,
        snapshot: dict[str, Any] | None = None,
        sandbox_id: str | None = None,
    ) -> dict[str, Any] | None:
        src = str(source_domain)
        dst = str(target_domain)
        candidates: list[dict[str, Any]] = []
        if snapshot is not None:
            for b in snapshot.get("bridges", []):
                if isinstance(b, dict):
                    candidates.append(b)
        with self._lock:
            candidates.extend(self._bridges_for(sandbox_id).values())

        for b in candidates:
            if str(b.get("source_domain")) == src and str(b.get("target_domain")) == dst:
                return copy.deepcopy(b)
        # Support bidirectional lookup matching kernel BridgeContract.translate_attrs
        for b in candidates:
            if str(b.get("source_domain")) == dst and str(b.get("target_domain")) == src:
                return copy.deepcopy(b)
        return None

    def translate_cross_domain(
        self,
        attrs: dict[str, Any],
        source_domain: str,
        target_domain: str,
        *,
        bridge: Any = None,
        snapshot: dict[str, Any] | None = None,
        dormant_attrs: dict[str, Any] | None = None,
        sandbox_id: str | None = None,
    ) -> tuple[dict[str, Any], dict[str, Any], Any]:
        """Translate entity attributes across heterogeneous domains via BridgeContract.

        Unmapped attributes are preserved losslessly under `dormant_opaque` with status
        `preserve_opaque_dormant`; returning to `source_domain` wakes dormant attributes.
        Returns `(active_attrs, dormant_opaque, EvaluationReceipt)`.
        """
        src = str(source_domain)
        dst = str(target_domain)
        dormant_out: dict[str, Any] = copy.deepcopy(dormant_attrs) if dormant_attrs else {}

        # Extract any previously dormant attrs belonging to target_domain so returning wakes them
        awakened: dict[str, Any] = {}
        existing_for_dst = dormant_out.pop(dst, None)
        if isinstance(existing_for_dst, dict):
            if existing_for_dst.get("status") == "preserve_opaque_dormant" and isinstance(
                existing_for_dst.get("attrs"), dict
            ):
                awakened.update(copy.deepcopy(existing_for_dst["attrs"]))
            else:
                awakened.update(copy.deepcopy(existing_for_dst))

        if src == dst:
            merged = dict(awakened)
            merged.update(copy.deepcopy(attrs))
            receipt = _make_receipt(
                status="verified",
                details={"source_domain": src, "target_domain": dst, "awakened_keys": sorted(awakened.keys())},
            )
            return merged, dormant_out, receipt

        bdict: dict[str, Any] | None
        if bridge is not None:
            bdict = bridge.to_dict() if hasattr(bridge, "to_dict") else copy.deepcopy(dict(bridge))
        else:
            bdict = self.find_bridge(src, dst, snapshot=snapshot, sandbox_id=sandbox_id)

        if bdict is None:
            # No explicit bridge contract: preserve all source attrs as opaque dormant safely
            dormant_out[src] = {
                "status": "preserve_opaque_dormant",
                "source_domain": src,
                "attrs": copy.deepcopy(attrs),
            }
            lossy = [f"unmapped:{src}.{k}" for k in sorted(attrs.keys())]
            receipt = _make_receipt(
                status="schematic",
                assumptions=[f"No BridgeContract declared for {src} -> {dst}; attributes kept opaque dormant"],
                lossy_omissions=lossy,
                details={
                    "source_domain": src,
                    "target_domain": dst,
                    "bridge_id": None,
                    "unmapped_policy": "preserve_opaque_dormant",
                    "awakened_keys": sorted(awakened.keys()),
                },
            )
            return awakened, dormant_out, receipt

        # Delegate to kernel BridgeContract for canonical bidirectional mapping & fidelity receipt
        bc = BridgeContract.from_dict(bdict)
        forward_attrs = copy.deepcopy(attrs)
        if dormant_out:
            # Expose awakened or remaining dormant payloads using kernel convention too
            forward_attrs["__dormant_opaque__"] = {
                dom: (
                    val["attrs"]
                    if isinstance(val, dict) and val.get("status") == "preserve_opaque_dormant"
                    else val
                )
                for dom, val in dormant_out.items()
            }
        active_mapped, unmapped_raw, bc_receipt = bc.translate_attrs(forward_attrs, source_domain=src)
        active_attrs: dict[str, Any] = dict(awakened)
        active_attrs.update(active_mapped)

        if unmapped_raw and bc.unmapped_policy == "preserve_opaque_dormant":
            dormant_out[src] = {
                "status": "preserve_opaque_dormant",
                "source_domain": src,
                "bridge_id": bc.bridge_id,
                "attrs": unmapped_raw,
            }

        bc_receipt.details["awakened_keys"] = sorted(awakened.keys())
        return active_attrs, dormant_out, bc_receipt

    # ------------------------------------------------------------------
    # 7-slot query accessors
    # ------------------------------------------------------------------

    def get_plugin(self, plugin_id: str, *, sandbox_id: str | None = None) -> PluginBundle | None:
        with self._lock:
            return self._plugins_for(sandbox_id).get(str(plugin_id))

    def list_plugins(self, *, sandbox_id: str | None = None) -> list[PluginBundle]:
        with self._lock:
            return list(self._plugins_for(sandbox_id).values())

    def active_plugin_ids(self, *, sandbox_id: str | None = None) -> set[str]:
        with self._lock:
            return set(self._plugins_for(sandbox_id).keys())

    def get_rule_evaluators(self, *, sandbox_id: str | None = None) -> dict[str, Any]:
        """Collect all Slot 3 rule evaluators mapped by rule_profile_id, honoring supersedes."""
        with self._lock:
            out: dict[str, Any] = {}
            superseded_ids: set[str] = set()
            for bundle in self._plugins_for(sandbox_id).values():
                for rid, fn in bundle.rule_evaluators.items():
                    if isinstance(fn, dict):
                        raw_sup = fn.get("supersedes") or []
                        if isinstance(raw_sup, str):
                            superseded_ids.add(raw_sup)
                        elif isinstance(raw_sup, list):
                            for s in raw_sup:
                                if s and str(s) != str(rid):
                                    superseded_ids.add(str(s))
                    out[str(rid)] = {
                        "rule_profile_id": str(rid),
                        "plugin_id": bundle.plugin_id,
                        "evaluator": fn,
                        "scope_refs": list(bundle.scope_refs),
                    }
            for sid in superseded_ids:
                out.pop(sid, None)
            return out

    def get_asp_rules(self, *, sandbox_id: str | None = None) -> list[dict[str, Any]]:
        """Collect all Slot 3 declarative ASP .lp rule sources across mounted plugins."""
        with self._lock:
            out: list[dict[str, Any]] = []
            for bundle in self._plugins_for(sandbox_id).values():
                for idx, src in enumerate(bundle.asp_rules):
                    out.append(
                        {
                            "plugin_id": bundle.plugin_id,
                            "index": idx,
                            "source": src,
                            "scope_refs": list(bundle.scope_refs),
                        }
                    )
            return out

    def get_brief_adapters(self, *, sandbox_id: str | None = None) -> list[dict[str, Any]]:
        """Collect all Slot 5 writer brief adapters."""
        with self._lock:
            out: list[dict[str, Any]] = []
            for bundle in self._plugins_for(sandbox_id).values():
                for adapter in bundle.brief_adapters:
                    out.append({"plugin_id": bundle.plugin_id, "adapter": adapter})
            return out

    def get_query_projections(self, *, sandbox_id: str | None = None) -> dict[str, Any]:
        """Collect all Slot 4 query/graph projections."""
        with self._lock:
            out: dict[str, Any] = {}
            for bundle in self._plugins_for(sandbox_id).values():
                for name, proj in bundle.query_projections.items():
                    out[str(name)] = {"plugin_id": bundle.plugin_id, "projection": proj}
            return out

    def get_visual_metadata(self, *, sandbox_id: str | None = None) -> dict[str, Any]:
        """Collect all Slot 6 visual/lens metadata keyed by plugin_id."""
        with self._lock:
            return {
                pid: copy.deepcopy(bundle.visual_metadata)
                for pid, bundle in self._plugins_for(sandbox_id).items()
                if bundle.visual_metadata
            }

    def get_math_and_logic_operators(self, *, sandbox_id: str | None = None) -> dict[str, Any]:
        """Collect all Slot 2 math & logic operators."""
        with self._lock:
            out: dict[str, Any] = {}
            for bundle in self._plugins_for(sandbox_id).values():
                for op_name, op_impl in bundle.math_and_logic_operators.items():
                    out[str(op_name)] = op_impl
            return out

    def get_bridges(self, *, sandbox_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            return [copy.deepcopy(b) for b in self._bridges_for(sandbox_id).values()]
