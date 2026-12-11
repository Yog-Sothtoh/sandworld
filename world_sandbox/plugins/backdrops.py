"""Open domain-neutral Backdrop Provider SPI and registry (Zone A).

Supports generic backdrop rendering modes (`topological_box`, `map_2d`, `mesh_3d`,
`procedural_plugin`) via dynamic `renderer_url` resolution with zero hardcoded
geographic, planetary, or vendor-specific provider names.
"""

from __future__ import annotations

import copy
import json
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

VALID_BACKDROP_MODES: tuple[str, ...] = (
    "topological_box",
    "map_2d",
    "mesh_3d",
    "procedural_plugin",
)


@dataclass
class BackdropSpec:
    """Self-describing backdrop provider specification consumed by 3D/2D viewports."""

    provider_id: str
    mode: str = "topological_box"
    renderer_url: str | None = None
    label: str = ""
    description: str = ""
    params: dict[str, Any] = field(default_factory=dict)
    supports_xray: bool = False
    offline_capable: bool = True
    metadata: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.mode not in VALID_BACKDROP_MODES:
            raise ValueError(
                f"Invalid backdrop mode '{self.mode}'; expected one of {VALID_BACKDROP_MODES}"
            )
        if not self.label:
            self.label = self.provider_id

    def to_dict(self) -> dict[str, Any]:
        return {
            "provider_id": self.provider_id,
            "mode": self.mode,
            "renderer_url": self.renderer_url,
            "label": self.label,
            "description": self.description,
            "params": copy.deepcopy(self.params),
            "supports_xray": self.supports_xray,
            "offline_capable": self.offline_capable,
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> BackdropSpec:
        merged_params: dict[str, Any] = {}
        if isinstance(data.get("defaults"), dict):
            merged_params.update(copy.deepcopy(data["defaults"]))
        if isinstance(data.get("params"), dict):
            merged_params.update(copy.deepcopy(data["params"]))
        meta = copy.deepcopy(dict(data.get("metadata") or {}))
        plugin_id = data.get("plugin_id") or data.get("_plugin_id")
        if plugin_id is not None and str(plugin_id).strip():
            meta.setdefault("plugin_id", str(plugin_id).strip())
        return cls(
            provider_id=str(data.get("provider_id") or data.get("id") or "topological_box"),
            mode=str(data.get("mode") or "topological_box"),
            renderer_url=(
                str(data["renderer_url"]) if data.get("renderer_url") is not None else None
            ),
            label=str(data.get("label") or ""),
            description=str(data.get("description") or ""),
            params=merged_params,
            supports_xray=bool(data.get("supports_xray", False)),
            offline_capable=bool(data.get("offline_capable", True)),
            metadata=meta,
        )


DEFAULT_BACKDROP_SPEC = BackdropSpec(
    provider_id="topological_box",
    mode="topological_box",
    renderer_url=None,
    label="Topological Container Frame",
    description="Domain-neutral architectural container framing with zero geographical assumptions.",
    params={},
    supports_xray=True,
    offline_capable=True,
)


_NON_PROVIDER_REGISTRY_BUCKETS = frozenset(
    {"entity_types", "relation_contracts", "rule_profiles", "state_machines", "capability_types"}
)


def _extract_visual_providers(registries: dict[str, Any] | None) -> dict[str, dict[str, Any]]:
    """Extract `visual_providers` mapping from snapshot, registries dict, or direct provider map."""
    if not isinstance(registries, dict):
        return {}
    if isinstance(registries.get("visual_providers"), dict):
        raw = registries["visual_providers"]
    elif isinstance(registries.get("registries"), dict) and isinstance(
        registries["registries"].get("visual_providers"), dict
    ):
        raw = registries["registries"]["visual_providers"]
    elif not any(k in _NON_PROVIDER_REGISTRY_BUCKETS for k in registries.keys()):
        raw = registries
    else:
        return {}
    return {
        str(k): dict(v)
        for k, v in raw.items()
        if isinstance(v, dict)
    }


def _spec_from_visual_provider(provider_key: str, entry: dict[str, Any]) -> BackdropSpec:
    pid = str(entry.get("provider_id") or entry.get("id") or provider_key).strip() or str(provider_key)
    raw_mode = str(entry.get("mode") or "").strip()
    if raw_mode in VALID_BACKDROP_MODES:
        mode = raw_mode
    elif pid in VALID_BACKDROP_MODES:
        mode = pid
    elif pid == "parametric" and str(entry.get("kind") or "") == "builtin":
        mode = "topological_box"
    else:
        mode = "procedural_plugin"
    params: dict[str, Any] = {}
    if isinstance(entry.get("defaults"), dict):
        params.update(copy.deepcopy(entry["defaults"]))
    if isinstance(entry.get("params"), dict):
        params.update(copy.deepcopy(entry["params"]))
    meta = copy.deepcopy(dict(entry.get("metadata") or {}))
    plugin_id = entry.get("plugin_id") or entry.get("_plugin_id")
    if plugin_id is not None and str(plugin_id).strip():
        meta["plugin_id"] = str(plugin_id).strip()
    if entry.get("kind") is not None:
        meta.setdefault("kind", str(entry["kind"]))
    return BackdropSpec(
        provider_id=pid,
        mode=mode,
        renderer_url=(
            str(entry["renderer_url"]) if entry.get("renderer_url") is not None else None
        ),
        label=str(entry.get("label") or pid),
        description=str(entry.get("description") or ""),
        params=params,
        supports_xray=bool(entry.get("supports_xray", False)),
        offline_capable=bool(entry.get("offline_capable", True)),
        metadata=meta,
    )


class BackdropRegistry:
    """Thread-safe open registry for generic and opt-in procedural backdrop providers."""

    def __init__(self, *, include_default: bool = True) -> None:
        self._lock = threading.RLock()
        self._providers: dict[str, BackdropSpec] = {}
        if include_default:
            self._providers[DEFAULT_BACKDROP_SPEC.provider_id] = copy.deepcopy(
                DEFAULT_BACKDROP_SPEC
            )

    def register(self, spec: BackdropSpec | dict[str, Any]) -> BackdropSpec:
        parsed = spec if isinstance(spec, BackdropSpec) else BackdropSpec.from_dict(dict(spec))
        with self._lock:
            self._providers[parsed.provider_id] = copy.deepcopy(parsed)
        return copy.deepcopy(parsed)

    def unregister(self, provider_id: str) -> bool:
        with self._lock:
            return self._providers.pop(str(provider_id), None) is not None

    def has(self, provider_id: str, *, registries: dict[str, Any] | None = None) -> bool:
        return self.get(provider_id, registries=registries) is not None

    def get(self, provider_id: str, *, registries: dict[str, Any] | None = None) -> BackdropSpec | None:
        pid = str(provider_id)
        with self._lock:
            static_found = copy.deepcopy(self._providers.get(pid))
        dyn_map = _extract_visual_providers(registries)
        dyn_entry = dyn_map.get(pid)
        if dyn_entry is None:
            return static_found
        dyn_spec = _spec_from_visual_provider(pid, dyn_entry)
        if static_found is None:
            return dyn_spec
        merged_params = copy.deepcopy(static_found.params)
        merged_params.update(copy.deepcopy(dyn_spec.params))
        merged_meta = copy.deepcopy(static_found.metadata)
        merged_meta.update(copy.deepcopy(dyn_spec.metadata))
        return BackdropSpec(
            provider_id=static_found.provider_id,
            mode=dyn_spec.mode if dyn_entry.get("mode") in VALID_BACKDROP_MODES else static_found.mode,
            renderer_url=dyn_spec.renderer_url if dyn_spec.renderer_url is not None else static_found.renderer_url,
            label=str(dyn_entry.get("label")) if dyn_entry.get("label") else static_found.label,
            description=str(dyn_entry.get("description")) if dyn_entry.get("description") else static_found.description,
            params=merged_params,
            supports_xray=bool(dyn_entry.get("supports_xray", static_found.supports_xray)),
            offline_capable=bool(dyn_entry.get("offline_capable", static_found.offline_capable)),
            metadata=merged_meta,
        )

    def list_providers(self, *, registries: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        with self._lock:
            pids = set(self._providers.keys())
        pids.update(_extract_visual_providers(registries).keys())
        out: list[dict[str, Any]] = []
        for pid in sorted(pids):
            spec = self.get(pid, registries=registries)
            if spec is not None:
                out.append(spec.to_dict())
        return out

    def load_manifest(self, path: str | Path) -> BackdropSpec:
        """Load and register a declarative backdrop manifest (manifest.json / manifest.yaml)."""
        p = Path(path).resolve()
        if p.is_dir():
            for name in ("manifest.json", "manifest.yaml", "manifest.yml"):
                cand = p / name
                if cand.is_file():
                    p = cand
                    break
            else:
                raise FileNotFoundError(f"No backdrop manifest found in {p}")
        text = p.read_text(encoding="utf-8")
        if p.suffix.lower() == ".json":
            raw = json.loads(text)
        else:
            raw = yaml.safe_load(text) or {}
        if not isinstance(raw, dict):
            raise ValueError(f"Backdrop manifest at {p} must decode to a JSON/YAML object")
        return self.register(raw)

    def resolve_backdrop(
        self,
        backdrop_spec: dict[str, Any] | None,
        registries: dict[str, Any] | None = None,
    ) -> dict[str, Any] | None:
        """Resolve a manifold's `backdrop_spec` against static and dynamic visual_providers.

        Merges registered provider defaults (including `plugin_id`, `renderer_url`, and
        default `params`/`defaults`) with per-manifold overrides without assuming any
        specific provider name.
        """
        if not backdrop_spec or not isinstance(backdrop_spec, dict):
            return None
        pid = str(backdrop_spec.get("provider_id") or "").strip()
        registered = self.get(pid, registries=registries) if pid else None
        if registered is not None:
            merged_params = copy.deepcopy(registered.params)
            if isinstance(backdrop_spec.get("defaults"), dict):
                merged_params.update(copy.deepcopy(backdrop_spec["defaults"]))
            if isinstance(backdrop_spec.get("params"), dict):
                merged_params.update(copy.deepcopy(backdrop_spec["params"]))
            result: dict[str, Any] = {
                "provider_id": registered.provider_id,
                "mode": str(backdrop_spec.get("mode") or registered.mode),
                "renderer_url": backdrop_spec.get("renderer_url") or registered.renderer_url,
                "label": str(backdrop_spec.get("label") or registered.label),
                "params": merged_params,
                "supports_xray": bool(
                    backdrop_spec.get("supports_xray", registered.supports_xray)
                ),
                "offline_capable": bool(
                    backdrop_spec.get("offline_capable", registered.offline_capable)
                ),
            }
            plugin_id = backdrop_spec.get("plugin_id") or registered.metadata.get("plugin_id")
            if plugin_id is not None and str(plugin_id).strip():
                result["plugin_id"] = str(plugin_id).strip()
            return result
        # Pass-through unregistered declarative spec if it supplies explicit mode/renderer_url
        fallback_params: dict[str, Any] = {}
        if isinstance(backdrop_spec.get("defaults"), dict):
            fallback_params.update(copy.deepcopy(backdrop_spec["defaults"]))
        if isinstance(backdrop_spec.get("params"), dict):
            fallback_params.update(copy.deepcopy(backdrop_spec["params"]))
        out: dict[str, Any] = {
            "provider_id": pid or "custom",
            "mode": str(backdrop_spec.get("mode") or "procedural_plugin"),
            "renderer_url": backdrop_spec.get("renderer_url"),
            "label": str(backdrop_spec.get("label") or pid or "Custom Backdrop"),
            "params": fallback_params,
            "supports_xray": bool(backdrop_spec.get("supports_xray", False)),
            "offline_capable": bool(backdrop_spec.get("offline_capable", True)),
        }
        if backdrop_spec.get("plugin_id") is not None and str(backdrop_spec["plugin_id"]).strip():
            out["plugin_id"] = str(backdrop_spec["plugin_id"]).strip()
        return out
