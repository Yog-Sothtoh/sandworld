"""Ten open registries and plugin trait conflict validator for Layer 1."""

from __future__ import annotations

import copy
from dataclasses import dataclass, field
from typing import Any

from world_sandbox.kernel.laws import (
    LawScopeBinding,
    PluginManifest,
    TraitConflictError,
    detect_trait_conflicts,
)

REGISTRY_NAMES: tuple[str, ...] = (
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


@dataclass
class OpenRegistry:
    """Version-tagged open dictionary registry supporting audited extensions."""

    name: str
    entries: dict[str, dict[str, Any]] = field(default_factory=dict)

    def register(
        self,
        key: str,
        spec: dict[str, Any],
        *,
        plugin_id: str | None = None,
        plugin_semver: str | None = None,
        allow_override: bool = True,
    ) -> dict[str, Any]:
        key_str = str(key)
        if not allow_override and key_str in self.entries:
            raise ValueError(f"Registry '{self.name}' already contains '{key_str}'")
        entry = copy.deepcopy(dict(spec or {}))
        entry.setdefault("id", key_str)
        if plugin_id is not None:
            entry["_plugin_id"] = plugin_id
        if plugin_semver is not None:
            entry["_plugin_semver"] = plugin_semver
        self.entries[key_str] = entry
        return copy.deepcopy(entry)

    def get(self, key: str, default: Any = None) -> Any:
        return copy.deepcopy(self.entries.get(key, default))

    def has(self, key: str) -> bool:
        return key in self.entries

    def list_keys(self) -> list[str]:
        return sorted(self.entries.keys())

    def to_dict(self) -> dict[str, dict[str, Any]]:
        return copy.deepcopy(self.entries)

    @classmethod
    def from_dict(cls, name: str, data: dict[str, Any] | None) -> OpenRegistry:
        entries = {
            str(k): copy.deepcopy(dict(v)) if isinstance(v, dict) else {"value": v}
            for k, v in (data or {}).items()
        }
        return cls(name=name, entries=entries)


@dataclass
class RegistrySet:
    """All ten canonical open registries for a WorldSandbox instance."""

    entity_types: dict[str, dict[str, Any]] = field(default_factory=dict)
    scale_ladders: dict[str, dict[str, Any]] = field(default_factory=dict)
    planes: dict[str, dict[str, Any]] = field(default_factory=dict)
    state_machines: dict[str, dict[str, Any]] = field(default_factory=dict)
    relation_contracts: dict[str, dict[str, Any]] = field(default_factory=dict)
    math_structures: dict[str, dict[str, Any]] = field(default_factory=dict)
    ontological_modes: dict[str, dict[str, Any]] = field(default_factory=dict)
    explanatory_roles: dict[str, dict[str, Any]] = field(default_factory=dict)
    rule_profiles: dict[str, dict[str, Any]] = field(default_factory=dict)
    visual_providers: dict[str, dict[str, Any]] = field(default_factory=dict)

    @classmethod
    def default(cls) -> RegistrySet:
        """Build a domain-neutral default RegistrySet with only structural primitives."""
        return cls(
            entity_types={
                "generic": {"id": "generic", "label": "Generic Entity"},
            },
            scale_ladders={},
            planes={
                "objective": {"id": "objective", "label": "Objective Plane"},
                "subjective": {"id": "subjective", "label": "Subjective Plane"},
                "memory": {"id": "memory", "label": "Memory Plane"},
                "dream_hallucination": {"id": "dream_hallucination", "label": "Dream / Hallucination Plane"},
                "hypothetical": {"id": "hypothetical", "label": "Hypothetical / Prophetic Plane"},
                "epistolary": {"id": "epistolary", "label": "Epistolary / Document Plane"},
                "conceptual": {"id": "conceptual", "label": "Conceptual Plane"},
                "meta_narrative": {"id": "meta_narrative", "label": "Meta-Narrative Plane"},
            },
            state_machines={},
            relation_contracts={
                "containment": {
                    "contract_id": "containment",
                    "version": "1.0.0",
                    "co_occupancy": "exclusive",
                    "separability": "separable",
                },
                "traversal": {
                    "contract_id": "traversal",
                    "version": "1.0.0",
                    "co_occupancy": "shared",
                    "separability": "separable",
                },
                "causal": {
                    "contract_id": "causal",
                    "version": "1.0.0",
                    "co_occupancy": "shared",
                    "separability": "separable",
                },
                "ownership": {
                    "contract_id": "ownership",
                    "version": "1.0.0",
                    "co_occupancy": "exclusive",
                    "separability": "separable",
                },
                "custody": {
                    "contract_id": "custody",
                    "version": "1.0.0",
                    "co_occupancy": "exclusive",
                    "separability": "separable",
                },
                "controls": {
                    "contract_id": "controls",
                    "version": "1.0.0",
                    "co_occupancy": "shared",
                    "separability": "separable",
                },
                "grounding": {
                    "contract_id": "grounding",
                    "version": "1.0.0",
                    "co_occupancy": "shared",
                    "separability": "source_independent_target_dependent",
                },
                "emanation": {
                    "contract_id": "emanation",
                    "version": "1.0.0",
                    "co_occupancy": "shared",
                    "separability": "source_independent_target_dependent",
                    "traits": ["non_depleting_source", "sustaining_dependency"],
                },
                "participates_in": {
                    "contract_id": "participates_in",
                    "version": "1.0.0",
                    "co_occupancy": "shared",
                    "separability": "source_independent_target_dependent",
                    "traits": ["archetype_instantiation"],
                },
                "imprints_upon": {
                    "contract_id": "imprints_upon",
                    "version": "1.0.0",
                    "co_occupancy": "overlapping_multilayer",
                    "separability": "separable",
                    "mutates_target_qualities": False,
                    "traits": ["quality_neutral_target"],
                },
                "mixture": {
                    "contract_id": "mixture",
                    "version": "1.0.0",
                    "co_occupancy": "interpenetrating",
                    "separability": "inseparable_co_principle",
                    "traits": ["proportional_dominance"],
                },
                "sympathetic_resonance": {
                    "contract_id": "sympathetic_resonance",
                    "version": "1.0.0",
                    "co_occupancy": "shared",
                    "separability": "separable",
                    "traits": ["cross_domain_coupling"],
                },
            },
            math_structures={},
            ontological_modes={
                "existent": {"id": "existent", "label": "Existent"},
                "subsistent": {"id": "subsistent", "label": "Subsistent"},
                "privation": {"id": "privation", "label": "Privation"},
                "beyond_being": {"id": "beyond_being", "label": "Beyond Being (Transcendent)"},
                "eternal_archetype": {"id": "eternal_archetype", "label": "Eternal Archetype"},
                "receptacle_neutral": {
                    "id": "receptacle_neutral",
                    "label": "Quality-Neutral Receptacle",
                    "traits": ["quality_neutral_immutable"],
                },
                "non_existent_active": {
                    "id": "non_existent_active",
                    "label": "Non-Existent Active",
                },
            },
            explanatory_roles={
                "efficient": {"id": "efficient", "label": "Efficient"},
                "material": {"id": "material", "label": "Material"},
                "formal": {"id": "formal", "label": "Formal"},
                "final": {"id": "final", "label": "Final"},
                "atemporal_grounding": {
                    "id": "atemporal_grounding",
                    "label": "Atemporal Grounding",
                },
                "emanation": {"id": "emanation", "label": "Emanation"},
                "uncaused": {"id": "uncaused", "label": "Uncaused"},
                "retrocausal": {"id": "retrocausal", "label": "Retrocausal"},
            },
            rule_profiles={},
            visual_providers={
                "parametric": {"id": "parametric", "kind": "builtin"},
                "map_2d": {"id": "map_2d", "kind": "builtin"},
                "mesh_3d": {"id": "mesh_3d", "kind": "builtin"},
                "procedural_plugin": {"id": "procedural_plugin", "kind": "spi"},
            },
        )

    def _get_bucket(self, registry_name: str) -> dict[str, dict[str, Any]]:
        if registry_name not in REGISTRY_NAMES:
            raise KeyError(f"Unknown registry: {registry_name}")
        return getattr(self, registry_name)

    def register(
        self,
        registry_name: str,
        key: str,
        spec: dict[str, Any],
        *,
        plugin_id: str | None = None,
        plugin_semver: str | None = None,
        allow_override: bool = True,
    ) -> dict[str, Any]:
        bucket = self._get_bucket(registry_name)
        key_str = str(key)
        if not allow_override and key_str in bucket:
            raise ValueError(f"Registry '{registry_name}' already contains '{key_str}'")
        entry = copy.deepcopy(dict(spec or {}))
        entry.setdefault("id", key_str)
        if plugin_id is not None:
            entry["_plugin_id"] = plugin_id
        if plugin_semver is not None:
            entry["_plugin_semver"] = plugin_semver
        bucket[key_str] = entry
        return copy.deepcopy(entry)

    def get(self, registry_name: str, key: str, default: Any = None) -> Any:
        bucket = self._get_bucket(registry_name)
        if key not in bucket:
            return default
        return copy.deepcopy(bucket[key])

    def merge(self, other: RegistrySet) -> RegistrySet:
        merged = RegistrySet.from_dict(self.to_dict())
        for name in REGISTRY_NAMES:
            target_bucket = getattr(merged, name)
            for k, v in getattr(other, name).items():
                target_bucket[str(k)] = copy.deepcopy(v)
        return merged

    @staticmethod
    def validate_plugin_traits(
        manifests: list[PluginManifest],
        law_bindings: list[LawScopeBinding] | None = None,
        *,
        raise_on_conflict: bool = True,
    ) -> list[dict[str, Any]]:
        """Validate mounted plugin trait compatibility and optionally raise TraitConflictError."""
        conflicts = detect_trait_conflicts(manifests, law_bindings)
        if conflicts and raise_on_conflict:
            summary = "; ".join(
                f"{c['plugin_a']} vs {c['plugin_b']} on {c['trait']}@{c['scope']}"
                for c in conflicts
            )
            raise TraitConflictError(f"Unarbitrated plugin trait conflict: {summary}", conflicts)
        return conflicts

    def to_dict(self) -> dict[str, dict[str, dict[str, Any]]]:
        return {name: copy.deepcopy(getattr(self, name)) for name in REGISTRY_NAMES}

    @classmethod
    def from_dict(cls, data: dict[str, Any] | None) -> RegistrySet:
        raw = data or {}
        kwargs: dict[str, dict[str, dict[str, Any]]] = {}
        for name in REGISTRY_NAMES:
            bucket = raw.get(name) or {}
            kwargs[name] = {
                str(k): copy.deepcopy(dict(v)) if isinstance(v, dict) else {"value": v}
                for k, v in bucket.items()
            }
        return cls(**kwargs)
