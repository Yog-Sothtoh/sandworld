"""Scoped handles, derived domains, cardinals, and symbolic collections for Layer 0."""

from __future__ import annotations

import copy
from dataclasses import dataclass, field
from typing import Any


@dataclass
class CardinalDescriptor:
    """Comparable cardinality descriptor supporting finite and transfinite ranks."""

    kind: str = "finite"
    value: int | None = None
    tier: str | None = None
    rank: int | None = None

    def is_infinite(self) -> bool:
        return self.kind != "finite"

    def compare_to(self, other: CardinalDescriptor) -> int | None:
        """Compare two cardinal descriptors without attempting infinite arithmetic.

        Returns -1, 0, or 1 when comparable, or None when two transfinite cardinals
        of the same kind cannot be ordered (e.g., distinct tiers without distinct ranks).
        """
        if not self.is_infinite() and not other.is_infinite():
            a = self.value if self.value is not None else 0
            b = other.value if other.value is not None else 0
            return (a > b) - (a < b)
        if self.is_infinite() != other.is_infinite():
            return 1 if self.is_infinite() else -1
        kind_order = {
            "finite": 0,
            "countable_infinite": 1,
            "uncountable": 2,
            "transfinite": 3,
        }
        ka = kind_order.get(self.kind, 1)
        kb = kind_order.get(other.kind, 1)
        if self.rank is not None and other.rank is not None:
            if self.rank != other.rank:
                return (self.rank > other.rank) - (self.rank < other.rank)
            if ka != kb:
                return (ka > kb) - (ka < kb)
            if self.tier is not None and other.tier is not None and self.tier != other.tier:
                return None
            return 0
        if ka != kb:
            return (ka > kb) - (ka < kb)
        if self.tier is not None and other.tier is not None:
            if self.tier == other.tier:
                return 0
            return None
        if self.kind == "countable_infinite" and self.tier is None and other.tier is None:
            return 0
        return None

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "value": self.value,
            "tier": self.tier,
            "rank": self.rank,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> CardinalDescriptor:
        raw_val = data.get("value")
        raw_rank = data.get("rank")
        return cls(
            kind=str(data.get("kind", "finite")),
            value=int(raw_val) if raw_val is not None else None,
            tier=str(data["tier"]) if data.get("tier") is not None else None,
            rank=int(raw_rank) if raw_rank is not None else None,
        )


@dataclass
class ScopedHandle:
    """Domain-neutral handle separating store record existence from in-world existence."""

    handle_id: str
    domain_id: str = "default"
    record_exists: bool = True
    in_world_exists: bool = True
    ontological_mode: str = "existent"
    predication_policy: str = "normal"
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "handle_id": self.handle_id,
            "domain_id": self.domain_id,
            "record_exists": self.record_exists,
            "in_world_exists": self.in_world_exists,
            "ontological_mode": self.ontological_mode,
            "predication_policy": self.predication_policy,
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ScopedHandle:
        return cls(
            handle_id=str(data.get("handle_id", "")),
            domain_id=str(data.get("domain_id", "default")),
            record_exists=bool(data.get("record_exists", True)),
            in_world_exists=bool(data.get("in_world_exists", True)),
            ontological_mode=str(data.get("ontological_mode", "existent")),
            predication_policy=str(data.get("predication_policy", "normal")),
            metadata=copy.deepcopy(dict(data.get("metadata") or {})),
        )


@dataclass
class DerivedDomain:
    """Constructive domain built via set operations or recursive chains."""

    domain_id: str
    op: str = "union"
    operands: list[str] = field(default_factory=list)
    host_ref: str | None = None
    minus_refs: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "domain_id": self.domain_id,
            "op": self.op,
            "operands": list(self.operands),
            "host_ref": self.host_ref,
            "minus_refs": list(self.minus_refs),
            "metadata": copy.deepcopy(self.metadata),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> DerivedDomain:
        return cls(
            domain_id=str(data.get("domain_id", "")),
            op=str(data.get("op", "union")),
            operands=[str(x) for x in (data.get("operands") or [])],
            host_ref=str(data["host_ref"]) if data.get("host_ref") is not None else None,
            minus_refs=[str(x) for x in (data.get("minus_refs") or [])],
            metadata=copy.deepcopy(dict(data.get("metadata") or {})),
        )


@dataclass
class SymbolicCollection:
    """Intensional or generative collection with sparse path-keyed overrides."""

    collection_id: str
    label: str = ""
    kind: str = "flat_set"
    cardinality: str = "exact"
    count_hint: int | None = None
    member_template: dict[str, Any] = field(default_factory=dict)
    generator_spec: dict[str, Any] = field(default_factory=dict)
    sparse_overrides: dict[str, dict[str, Any]] = field(default_factory=dict)
    measure_spec: dict[str, Any] = field(default_factory=dict)
    materialized_ids: list[str] = field(default_factory=list)
    domain_id: str = "default"
    parent_id: str | None = None

    def resolve_override(self, path: str) -> dict[str, Any] | None:
        normalized = path.strip("/")
        if normalized in self.sparse_overrides:
            return copy.deepcopy(self.sparse_overrides[normalized])
        return None

    def to_dict(self) -> dict[str, Any]:
        return {
            "collection_id": self.collection_id,
            "label": self.label,
            "kind": self.kind,
            "cardinality": self.cardinality,
            "count_hint": self.count_hint,
            "member_template": copy.deepcopy(self.member_template),
            "generator_spec": copy.deepcopy(self.generator_spec),
            "sparse_overrides": copy.deepcopy(self.sparse_overrides),
            "measure_spec": copy.deepcopy(self.measure_spec),
            "materialized_ids": list(self.materialized_ids),
            "domain_id": self.domain_id,
            "parent_id": self.parent_id,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SymbolicCollection:
        raw_hint = data.get("count_hint")
        raw_overrides = data.get("sparse_overrides") or {}
        overrides = {
            str(k): copy.deepcopy(dict(v)) if isinstance(v, dict) else {"value": v}
            for k, v in raw_overrides.items()
        }
        return cls(
            collection_id=str(data.get("collection_id", "")),
            label=str(data.get("label", "")),
            kind=str(data.get("kind", "flat_set")),
            cardinality=str(data.get("cardinality", "exact")),
            count_hint=int(raw_hint) if raw_hint is not None else None,
            member_template=copy.deepcopy(dict(data.get("member_template") or {})),
            generator_spec=copy.deepcopy(dict(data.get("generator_spec") or {})),
            sparse_overrides=overrides,
            measure_spec=copy.deepcopy(dict(data.get("measure_spec") or {})),
            materialized_ids=[str(x) for x in (data.get("materialized_ids") or [])],
            domain_id=str(data.get("domain_id", "default")),
            parent_id=str(data["parent_id"]) if data.get("parent_id") is not None else None,
        )
