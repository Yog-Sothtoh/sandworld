"""Typed relations, hyperedges, versioned contracts, morphisms, and bridge contracts."""

from __future__ import annotations

import copy
from dataclasses import dataclass, field
from typing import Any

from world_sandbox.kernel.receipt import EvaluationReceipt


@dataclass
class RelationContract:
    """Versioned contract defining arity, roles, and spatial/ontological traits."""

    contract_id: str
    version: str = "1.0.0"
    roles: dict[str, Any] = field(default_factory=dict)
    cardinality: str = "many_to_many"
    co_occupancy: str = "exclusive"
    separability: str = "separable"
    allows_self_predication: bool = False
    mutates_target_qualities: bool = True
    weights_spec: dict[str, Any] = field(default_factory=dict)
    traits: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "contract_id": self.contract_id,
            "version": self.version,
            "roles": copy.deepcopy(self.roles),
            "cardinality": self.cardinality,
            "co_occupancy": self.co_occupancy,
            "separability": self.separability,
            "allows_self_predication": self.allows_self_predication,
            "mutates_target_qualities": self.mutates_target_qualities,
            "weights_spec": copy.deepcopy(self.weights_spec),
            "traits": list(self.traits),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> RelationContract:
        return cls(
            contract_id=str(data.get("contract_id", "")),
            version=str(data.get("version", "1.0.0")),
            roles=copy.deepcopy(dict(data.get("roles") or {})),
            cardinality=str(data.get("cardinality", "many_to_many")),
            co_occupancy=str(data.get("co_occupancy", "exclusive")),
            separability=str(data.get("separability", "separable")),
            allows_self_predication=bool(data.get("allows_self_predication", False)),
            mutates_target_qualities=bool(data.get("mutates_target_qualities", True)),
            weights_spec=copy.deepcopy(dict(data.get("weights_spec") or {})),
            traits=[str(t) for t in (data.get("traits") or [])],
        )


@dataclass
class RelationEdge:
    """Typed directed relation edge across projections, branches, and revisions."""

    edge_id: str
    contract_id: str = "relation"
    source_id: str = ""
    target_id: str = ""
    projection: str = "relation"
    explanatory_role: str | None = None
    status: str = "open"
    weight: float | None = None
    source_branch_id: str | None = None
    target_branch_id: str | None = None
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"
    plane_id: str = "objective"
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "edge_id": self.edge_id,
            "contract_id": self.contract_id,
            "source_id": self.source_id,
            "target_id": self.target_id,
            "projection": self.projection,
            "explanatory_role": self.explanatory_role,
            "status": self.status,
            "weight": self.weight,
            "source_branch_id": self.source_branch_id,
            "target_branch_id": self.target_branch_id,
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
            "plane_id": self.plane_id,
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> RelationEdge:
        weight = data.get("weight")
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        return cls(
            edge_id=str(data.get("edge_id", "")),
            contract_id=str(data.get("contract_id", "relation")),
            source_id=str(data.get("source_id", "")),
            target_id=str(data.get("target_id", "")),
            projection=str(data.get("projection", "relation")),
            explanatory_role=(
                str(data["explanatory_role"]) if data.get("explanatory_role") is not None else None
            ),
            status=str(data.get("status", "open")),
            weight=float(weight) if weight is not None else None,
            source_branch_id=(
                str(data["source_branch_id"]) if data.get("source_branch_id") is not None else None
            ),
            target_branch_id=(
                str(data["target_branch_id"]) if data.get("target_branch_id") is not None else None
            ),
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
            plane_id=str(data.get("plane_id", "objective")),
            metadata=copy.deepcopy(dict(data.get("metadata") or {})),
        )


@dataclass
class Hyperedge:
    """Multi-party relation binding named roles to lists of entity IDs."""

    hyperedge_id: str
    contract_id: str = "hyperrelation"
    role_bindings: dict[str, list[str]] = field(default_factory=dict)
    projection: str = "relation"
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "hyperedge_id": self.hyperedge_id,
            "contract_id": self.contract_id,
            "role_bindings": {str(k): list(v) for k, v in self.role_bindings.items()},
            "projection": self.projection,
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Hyperedge:
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        raw_roles = data.get("role_bindings") or {}
        role_bindings = {
            str(k): [str(x) for x in (v or [])]
            for k, v in raw_roles.items()
        }
        return cls(
            hyperedge_id=str(data.get("hyperedge_id", "")),
            contract_id=str(data.get("contract_id", "hyperrelation")),
            role_bindings=role_bindings,
            projection=str(data.get("projection", "relation")),
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
            metadata=copy.deepcopy(dict(data.get("metadata") or {})),
        )


@dataclass
class PreservationObligation:
    """Explicit invariant obligation promised by a morphism."""

    structure_name: str
    scope: str = "local"
    verification_mode: str = "checked"
    description: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "structure_name": self.structure_name,
            "scope": self.scope,
            "verification_mode": self.verification_mode,
            "description": self.description,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PreservationObligation:
        return cls(
            structure_name=str(data.get("structure_name", "")),
            scope=str(data.get("scope", "local")),
            verification_mode=str(data.get("verification_mode", "checked")),
            description=str(data.get("description", "")),
        )


@dataclass
class Morphism:
    """Typed structural/perceptual transformation carrying fidelity and obligations."""

    morphism_id: str
    source_id: str
    target_id: str | None = None
    target_observer_class: str | None = None
    target_domain: str | None = None
    kind: str = "projection"
    fidelity: str = "lossy"
    preservation_obligations: list[PreservationObligation] = field(default_factory=list)
    payload: dict[str, Any] = field(default_factory=dict)
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"

    def to_receipt(self) -> EvaluationReceipt:
        """Build an honest receipt summarizing fidelity and obligation verification."""
        receipt = EvaluationReceipt(status="verified")
        if self.fidelity == "schematic":
            receipt.elevate_status("schematic")
            receipt.add_omission(f"morphism_schematic:{self.morphism_id}")
        elif self.fidelity == "lossy":
            receipt.elevate_status("approximate")
            receipt.add_omission(f"morphism_lossy:{self.morphism_id}")
        elif self.fidelity == "approximate":
            receipt.elevate_status("approximate")
            receipt.add_assumption(f"morphism_approximate:{self.morphism_id}")

        for ob in self.preservation_obligations:
            if ob.verification_mode == "assumed_by_axiom":
                receipt.elevate_status("assumed_by_axiom")
                receipt.add_assumption(f"preserved_by_axiom:{ob.structure_name}@{ob.scope}")
            elif ob.verification_mode == "sampled":
                receipt.elevate_status("bounded")
                receipt.add_assumption(f"preserved_by_sampling:{ob.structure_name}@{ob.scope}")
        return receipt

    def to_dict(self) -> dict[str, Any]:
        return {
            "morphism_id": self.morphism_id,
            "source_id": self.source_id,
            "target_id": self.target_id,
            "target_observer_class": self.target_observer_class,
            "target_domain": self.target_domain,
            "kind": self.kind,
            "fidelity": self.fidelity,
            "preservation_obligations": [
                ob.to_dict() if isinstance(ob, PreservationObligation) else dict(ob)
                for ob in self.preservation_obligations
            ],
            "payload": copy.deepcopy(self.payload),
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Morphism:
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        raw_obs = data.get("preservation_obligations") or []
        obs = [
            ob if isinstance(ob, PreservationObligation) else PreservationObligation.from_dict(dict(ob))
            for ob in raw_obs
        ]
        return cls(
            morphism_id=str(data.get("morphism_id", "")),
            source_id=str(data.get("source_id", "")),
            target_id=str(data["target_id"]) if data.get("target_id") is not None else None,
            target_observer_class=(
                str(data["target_observer_class"])
                if data.get("target_observer_class") is not None
                else None
            ),
            target_domain=(
                str(data["target_domain"]) if data.get("target_domain") is not None else None
            ),
            kind=str(data.get("kind", "projection")),
            fidelity=str(data.get("fidelity", "lossy")),
            preservation_obligations=obs,
            payload=copy.deepcopy(dict(data.get("payload") or {})),
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
        )


@dataclass
class BridgeContract:
    """Explicit translation contract across heterogeneous law domains."""

    bridge_id: str
    source_domain: str
    target_domain: str
    mappings: dict[str, str] = field(default_factory=dict)
    unmapped_policy: str = "preserve_opaque_dormant"
    fidelity: str = "approximate"
    lossy_notes: list[str] = field(default_factory=list)

    def translate_attrs(
        self,
        attrs: dict[str, Any],
        source_domain: str | None = None,
    ) -> tuple[dict[str, Any], dict[str, Any], EvaluationReceipt]:
        """Translate attributes across domains, preserving unmapped attrs as dormant opaque."""
        effective_source = self.source_domain if source_domain is None else source_domain
        reverse_collisions: dict[str, list[str]] = {}
        if effective_source == self.source_domain:
            effective_target = self.target_domain
            active_map = dict(self.mappings)
        elif effective_source == self.target_domain:
            effective_target = self.source_domain
            reverse_buckets: dict[str, list[str]] = {}
            for src_k, tgt_v in self.mappings.items():
                reverse_buckets.setdefault(tgt_v, []).append(src_k)
            active_map = {}
            for tgt_v, src_keys in reverse_buckets.items():
                active_map[tgt_v] = src_keys[0]
                if len(src_keys) > 1:
                    reverse_collisions[tgt_v] = list(src_keys)
        else:
            receipt = EvaluationReceipt(
                status="unsupported",
                details={
                    "reason": "domain_mismatch",
                    "bridge_id": self.bridge_id,
                    "expected_domains": [self.source_domain, self.target_domain],
                    "received_source_domain": effective_source,
                },
            )
            return {}, copy.deepcopy(dict(attrs or {})), receipt

        active_attrs: dict[str, Any] = {}
        dormant_opaque: dict[str, Any] = {}
        receipt = EvaluationReceipt(status="verified")

        if self.fidelity == "schematic":
            receipt.elevate_status("schematic")
        elif self.fidelity in ("approximate", "lossy"):
            receipt.elevate_status("approximate")

        for note in self.lossy_notes:
            receipt.add_omission(note)

        if reverse_collisions:
            receipt.elevate_status("approximate")
            for tgt_v, src_keys in sorted(reverse_collisions.items()):
                receipt.add_omission(
                    f"reverse_many_to_one_collision:{tgt_v}->selected={src_keys[0]},omitted={','.join(src_keys[1:])}"
                )

        # Wake up any previously dormant payloads originating from the destination domain
        incoming_dormant = (attrs or {}).get("__dormant_opaque__")
        if isinstance(incoming_dormant, dict):
            woken_for_target = incoming_dormant.get(effective_target)
            if isinstance(woken_for_target, dict):
                for dk, dv in woken_for_target.items():
                    active_attrs[str(dk)] = copy.deepcopy(dv)
                receipt.add_assumption(f"woke_dormant_attrs_for:{effective_target}")

        for key, value in (attrs or {}).items():
            if key == "__dormant_opaque__":
                continue
            if key in active_map:
                mapped_key = active_map[key]
                active_attrs[mapped_key] = copy.deepcopy(value)
            elif self.unmapped_policy == "preserve_opaque_dormant":
                dormant_opaque[str(key)] = copy.deepcopy(value)
                receipt.elevate_status("approximate")
                receipt.add_omission(f"preserve_opaque_dormant:{key}")
            elif self.unmapped_policy == "passthrough":
                active_attrs[str(key)] = copy.deepcopy(value)
                receipt.elevate_status("assumed_by_axiom")
                receipt.add_assumption(f"unmapped_passthrough:{key}")
            elif self.unmapped_policy == "drop":
                receipt.elevate_status("approximate")
                receipt.add_omission(f"dropped_unmapped_attr:{key}")
            elif self.unmapped_policy == "reject":
                dormant_opaque[str(key)] = copy.deepcopy(value)
                receipt.elevate_status("counterexample")
                receipt.add_omission(f"rejected_unmapped_attr:{key}")
            else:
                dormant_opaque[str(key)] = copy.deepcopy(value)
                receipt.elevate_status("approximate")
                receipt.add_omission(f"preserve_opaque_dormant:{key}")

        receipt.details.update(
            {
                "bridge_id": self.bridge_id,
                "source_domain": effective_source,
                "target_domain": effective_target,
                "unmapped_policy": self.unmapped_policy,
                "mapped_keys": sorted(active_attrs.keys()),
                "dormant_keys": sorted(dormant_opaque.keys()),
            }
        )
        if reverse_collisions:
            receipt.details["reverse_many_to_one_collisions"] = reverse_collisions
            receipt.details["effective_fidelity"] = "lossy"
        return active_attrs, dormant_opaque, receipt

    def to_dict(self) -> dict[str, Any]:
        return {
            "bridge_id": self.bridge_id,
            "source_domain": self.source_domain,
            "target_domain": self.target_domain,
            "mappings": dict(self.mappings),
            "unmapped_policy": self.unmapped_policy,
            "fidelity": self.fidelity,
            "lossy_notes": list(self.lossy_notes),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> BridgeContract:
        return cls(
            bridge_id=str(data.get("bridge_id", "")),
            source_domain=str(data.get("source_domain", "")),
            target_domain=str(data.get("target_domain", "")),
            mappings={str(k): str(v) for k, v in (data.get("mappings") or {}).items()},
            unmapped_policy=str(data.get("unmapped_policy", "preserve_opaque_dormant")),
            fidelity=str(data.get("fidelity", "approximate")),
            lossy_notes=[str(n) for n in (data.get("lossy_notes") or [])],
        )
