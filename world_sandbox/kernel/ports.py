"""Pure abstract ports defining inward dependency boundaries for Layer 0."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from world_sandbox.kernel.epistemics import TruthAssessment
from world_sandbox.kernel.laws import RuleDiagnostic, RuleProposal
from world_sandbox.kernel.receipt import EvaluationReceipt


class FactStorePort(ABC):
    """Port for an immutable append-only world fact store."""

    @abstractmethod
    def create_sandbox(
        self,
        sandbox_id: str,
        title: str = "",
        description: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    def list_sandboxes(self) -> list[dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def append_fact(
        self,
        sandbox_id: str,
        kind: str,
        payload: dict[str, Any],
        *,
        branch_id: str = "main",
        revision_id: str = "rev_0",
        plane_id: str = "objective",
        valid_from: float | None = None,
        valid_to: float | None = None,
        plugin_id: str | None = None,
        plugin_semver: str | None = None,
        schema_version: str | None = None,
        tombstone: bool = False,
    ) -> int:
        raise NotImplementedError

    @abstractmethod
    def snapshot(
        self,
        sandbox_id: str,
        *,
        up_to_tx_seq: int | None = None,
    ) -> dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    def search_text(
        self,
        sandbox_id: str,
        query: str,
        limit: int = 20,
    ) -> list[dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def export_sandbox_dict(self, sandbox_id: str) -> dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    def import_sandbox_dict(
        self,
        data: dict[str, Any],
        *,
        sandbox_id: str | None = None,
    ) -> str:
        raise NotImplementedError


class GraphEnginePort(ABC):
    """Port for a rebuildable, cycle-safe multi-projection graph index."""

    @abstractmethod
    def rebuild(self, snapshot: dict[str, Any]) -> None:
        raise NotImplementedError

    @abstractmethod
    def ancestors(self, node_id: str, projection: str = "containment") -> list[str]:
        raise NotImplementedError

    @abstractmethod
    def descendants(self, node_id: str, projection: str = "containment") -> list[str]:
        raise NotImplementedError

    @abstractmethod
    def shortest_path(
        self,
        source_id: str,
        target_id: str,
        projection: str = "traversal",
    ) -> list[str] | None:
        raise NotImplementedError

    @abstractmethod
    def cycle_edges(self, projection: str = "containment") -> list[dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def causal_ripple(self, node_id: str, max_hops: int = 6) -> dict[str, Any]:
        raise NotImplementedError


class RuleEvaluatorPort(ABC):
    """Port for a pure-snapshot, side-effect-free rule evaluator."""

    rule_id: str = "unnamed_rule"

    @abstractmethod
    def evaluate(
        self,
        snapshot: dict[str, Any],
        context: dict[str, Any] | None = None,
    ) -> tuple[list[RuleDiagnostic], list[RuleProposal], EvaluationReceipt]:
        raise NotImplementedError


class TruthAlgebraPort(ABC):
    """Port for a pluggable truth-value lattice or algebra."""

    algebra_id: str = "custom"
    values: tuple[str, ...] = ("unknown", "true", "false")

    @abstractmethod
    def combine(self, a: str, b: str) -> str:
        raise NotImplementedError

    @abstractmethod
    def negate(self, a: str) -> str:
        raise NotImplementedError

    @abstractmethod
    def aggregate(self, values: list[str]) -> TruthAssessment:
        raise NotImplementedError


class BriefAdapterPort(ABC):
    """Port for plugin Slot 5 writing-brief summary adapters."""

    adapter_id: str = "unnamed_adapter"

    @abstractmethod
    def summarize_for_brief(
        self,
        snapshot: dict[str, Any],
        *,
        observer_id: str,
        t: float | None = None,
        branch_id: str = "main",
        revision_id: str | None = None,
        focus_entity_ids: list[str] | None = None,
    ) -> dict[str, Any]:
        raise NotImplementedError


class EventBroadcasterPort(ABC):
    """Port for live delta event publication and subscription."""

    @abstractmethod
    def publish(self, sandbox_id: str, event_type: str, payload: dict[str, Any]) -> None:
        raise NotImplementedError

    @abstractmethod
    def subscribe(self, sandbox_id: str = "*") -> Any:
        raise NotImplementedError

    @abstractmethod
    def unsubscribe(self, subscription: Any) -> None:
        raise NotImplementedError
