"""Domain-neutral Standard Pack entities, orthogonal capabilities, states, visuals, and lineage."""

from __future__ import annotations

import copy
from dataclasses import dataclass, field
from typing import Any

from world_sandbox.kernel.handles import ScopedHandle

STANDARD_CAPABILITY_TYPES: tuple[str, ...] = (
    "Container",
    "Occupant",
    "Distributed",
    "Passage",
    "Conceptual",
    "Agency",
    "ResourceField",
)

STANDARD_VISUAL_MODES: tuple[str, ...] = (
    "parametric",
    "map_2d",
    "mesh_3d",
    "procedural_plugin",
)

STANDARD_SHAPES: tuple[str, ...] = (
    "box",
    "sphere",
    "cylinder",
    "prism",
    "plate",
    "ring",
    "octahedron",
    "torus",
    "plane",
)

STANDARD_FOCUS_TIERS: tuple[str, ...] = (
    "protagonist",
    "major",
    "standard",
    "background",
)


@dataclass
class Entity:
    """Domain-neutral world entity with orthogonal ontological mode and substrate binding."""

    entity_id: str
    name: str
    entity_type: str = "generic"
    domain_id: str = "default"
    plane_id: str = "objective"
    in_world_exists: bool = True
    ontological_mode: str = "existent"
    predication_policy: str = "normal"
    focus_tier: str = "standard"
    reifies_ref: dict[str, Any] | None = None
    substrate_binding: dict[str, Any] | None = None
    observer_class: str | None = None
    tags: list[str] = field(default_factory=list)
    attrs: dict[str, Any] = field(default_factory=dict)
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"
    record_exists: bool = True

    def to_scoped_handle(self) -> ScopedHandle:
        return ScopedHandle(
            handle_id=self.entity_id,
            domain_id=self.domain_id,
            record_exists=self.record_exists,
            in_world_exists=self.in_world_exists,
            ontological_mode=self.ontological_mode,
            predication_policy=self.predication_policy,
            metadata={"entity_type": self.entity_type, "plane_id": self.plane_id},
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "entity_id": self.entity_id,
            "name": self.name,
            "entity_type": self.entity_type,
            "domain_id": self.domain_id,
            "plane_id": self.plane_id,
            "in_world_exists": self.in_world_exists,
            "record_exists": self.record_exists,
            "ontological_mode": self.ontological_mode,
            "predication_policy": self.predication_policy,
            "focus_tier": self.focus_tier,
            "reifies_ref": copy.deepcopy(self.reifies_ref),
            "substrate_binding": copy.deepcopy(self.substrate_binding),
            "observer_class": self.observer_class,
            "tags": list(self.tags),
            "attrs": copy.deepcopy(self.attrs),
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Entity:
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        reifies = data.get("reifies_ref")
        substrate = data.get("substrate_binding")
        return cls(
            entity_id=str(data.get("entity_id", "")),
            name=str(data.get("name", "")),
            entity_type=str(data.get("entity_type", "generic")),
            domain_id=str(data.get("domain_id", "default")),
            plane_id=str(data.get("plane_id", "objective")),
            in_world_exists=bool(data.get("in_world_exists", True)),
            ontological_mode=str(data.get("ontological_mode", "existent")),
            predication_policy=str(data.get("predication_policy", "normal")),
            focus_tier=str(data.get("focus_tier", "standard")),
            reifies_ref=copy.deepcopy(dict(reifies)) if isinstance(reifies, dict) else None,
            substrate_binding=(
                copy.deepcopy(dict(substrate)) if isinstance(substrate, dict) else None
            ),
            observer_class=(
                str(data["observer_class"]) if data.get("observer_class") is not None else None
            ),
            tags=[str(t) for t in (data.get("tags") or [])],
            attrs=copy.deepcopy(dict(data.get("attrs") or {})),
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
            record_exists=bool(data.get("record_exists", True)),
        )


@dataclass
class CapabilityBinding:
    """Contextual orthogonal capability bound to an entity over a bi-temporal window."""

    capability_id: str
    entity_id: str
    capability_type: str = "Occupant"
    scope_ref: str = "self"
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"
    grounding: dict[str, Any] = field(default_factory=dict)
    config: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "capability_id": self.capability_id,
            "entity_id": self.entity_id,
            "capability_type": self.capability_type,
            "scope_ref": self.scope_ref,
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
            "grounding": copy.deepcopy(self.grounding),
            "config": copy.deepcopy(self.config),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> CapabilityBinding:
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        return cls(
            capability_id=str(data.get("capability_id", "")),
            entity_id=str(data.get("entity_id", "")),
            capability_type=str(data.get("capability_type", "Occupant")),
            scope_ref=str(data.get("scope_ref", "self")),
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
            grounding=copy.deepcopy(dict(data.get("grounding") or {})),
            config=copy.deepcopy(dict(data.get("config") or {})),
        )


@dataclass
class StateRecord:
    """Bi-temporal state machine record attached to an entity."""

    state_id: str
    entity_id: str
    machine_id: str
    value: Any
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"
    plane_id: str = "objective"
    modality: str = "actual"

    def to_dict(self) -> dict[str, Any]:
        return {
            "state_id": self.state_id,
            "entity_id": self.entity_id,
            "machine_id": self.machine_id,
            "value": copy.deepcopy(self.value),
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
            "plane_id": self.plane_id,
            "modality": self.modality,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> StateRecord:
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        return cls(
            state_id=str(data.get("state_id", "")),
            entity_id=str(data.get("entity_id", "")),
            machine_id=str(data.get("machine_id", "")),
            value=copy.deepcopy(data.get("value")),
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
            plane_id=str(data.get("plane_id", "objective")),
            modality=str(data.get("modality", "actual")),
        )


@dataclass
class VisualStateBinding:
    """Declarative or procedural visual representation bound by time, state, and observer class."""

    binding_id: str
    entity_id: str
    visual_mode: str = "parametric"
    shape: str = "box"
    color: str = "#4a7c9b"
    opacity: float = 0.88
    scale: list[float] = field(default_factory=lambda: [1.0, 1.0, 1.0])
    asset_ref: str | None = None
    plugin_url: str | None = None
    state_params: dict[str, Any] = field(default_factory=dict)
    observer_class: str | None = None
    condition_state: Any = None
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"

    def to_dict(self) -> dict[str, Any]:
        return {
            "binding_id": self.binding_id,
            "entity_id": self.entity_id,
            "visual_mode": self.visual_mode,
            "shape": self.shape,
            "color": self.color,
            "opacity": self.opacity,
            "scale": [float(x) for x in self.scale],
            "asset_ref": self.asset_ref,
            "plugin_url": self.plugin_url,
            "state_params": copy.deepcopy(self.state_params),
            "observer_class": self.observer_class,
            "condition_state": copy.deepcopy(self.condition_state),
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> VisualStateBinding:
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        raw_scale = data.get("scale")
        scale = [float(x) for x in raw_scale] if raw_scale else [1.0, 1.0, 1.0]
        return cls(
            binding_id=str(data.get("binding_id", "")),
            entity_id=str(data.get("entity_id", "")),
            visual_mode=str(data.get("visual_mode", "parametric")),
            shape=str(data.get("shape", "box")),
            color=str(data.get("color", "#4a7c9b")),
            opacity=float(data.get("opacity", 0.88)),
            scale=scale,
            asset_ref=str(data["asset_ref"]) if data.get("asset_ref") is not None else None,
            plugin_url=str(data["plugin_url"]) if data.get("plugin_url") is not None else None,
            state_params=copy.deepcopy(dict(data.get("state_params") or {})),
            observer_class=(
                str(data["observer_class"]) if data.get("observer_class") is not None else None
            ),
            condition_state=copy.deepcopy(data.get("condition_state")),
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
        )


@dataclass
class LineageRecord:
    """Identity lineage hyperedge linking source handles to derived or merged handles."""

    lineage_id: str
    kind: str = "SPLIT_FROM"
    source_ids: list[str] = field(default_factory=list)
    target_ids: list[str] = field(default_factory=list)
    at_time: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "lineage_id": self.lineage_id,
            "kind": self.kind,
            "source_ids": list(self.source_ids),
            "target_ids": list(self.target_ids),
            "at_time": self.at_time,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> LineageRecord:
        at_t = data.get("at_time")
        return cls(
            lineage_id=str(data.get("lineage_id", "")),
            kind=str(data.get("kind", "SPLIT_FROM")),
            source_ids=[str(x) for x in (data.get("source_ids") or [])],
            target_ids=[str(x) for x in (data.get("target_ids") or [])],
            at_time=float(at_t) if at_t is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
            metadata=copy.deepcopy(dict(data.get("metadata") or {})),
        )
