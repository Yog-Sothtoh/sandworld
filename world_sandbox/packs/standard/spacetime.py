"""Standard Pack spacetime anchors, unbounded scale frames, manifolds, and proper time."""

from __future__ import annotations

import copy
import math
from dataclasses import dataclass, field
from typing import Any

from world_sandbox.kernel.handles import CardinalDescriptor
from world_sandbox.kernel.temporal import TemporalRegime


@dataclass
class SpatialAnchor:
    """Bi-temporal spatial anchor supporting strata, w-axes, coarse radii, and transit arcs."""

    anchor_id: str
    entity_id: str
    container_id: str | None = None
    domain_id: str = "default"
    scale_frame_id: str | None = None
    coords: list[float] = field(default_factory=lambda: [0.0, 0.0, 0.0])
    w_coords: list[float] = field(default_factory=list)
    stratum: int = 0
    precision: str = "exact"
    coarse_radius: float | None = None
    transit_from: str | None = None
    transit_to: str | None = None
    transit_progress: float | None = None
    valid_from: float | None = None
    valid_to: float | None = None
    branch_id: str = "main"
    revision_id: str = "rev_0"
    plane_id: str = "objective"

    def to_dict(self) -> dict[str, Any]:
        return {
            "anchor_id": self.anchor_id,
            "entity_id": self.entity_id,
            "container_id": self.container_id,
            "domain_id": self.domain_id,
            "scale_frame_id": self.scale_frame_id,
            "coords": [float(x) for x in self.coords],
            "w_coords": [float(x) for x in self.w_coords],
            "stratum": int(self.stratum),
            "precision": self.precision,
            "coarse_radius": self.coarse_radius,
            "transit_from": self.transit_from,
            "transit_to": self.transit_to,
            "transit_progress": self.transit_progress,
            "valid_from": self.valid_from,
            "valid_to": self.valid_to,
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
            "plane_id": self.plane_id,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SpatialAnchor:
        raw_coords = data.get("coords")
        coords = [float(x) for x in raw_coords] if raw_coords else [0.0, 0.0, 0.0]
        raw_w = data.get("w_coords")
        w_coords = [float(x) for x in raw_w] if raw_w else []
        cr = data.get("coarse_radius")
        tp = data.get("transit_progress")
        vf = data.get("valid_from")
        vt = data.get("valid_to")
        return cls(
            anchor_id=str(data.get("anchor_id", "")),
            entity_id=str(data.get("entity_id", "")),
            container_id=(
                str(data["container_id"]) if data.get("container_id") is not None else None
            ),
            domain_id=str(data.get("domain_id", "default")),
            scale_frame_id=(
                str(data["scale_frame_id"]) if data.get("scale_frame_id") is not None else None
            ),
            coords=coords,
            w_coords=w_coords,
            stratum=int(data.get("stratum", 0)),
            precision=str(data.get("precision", "exact")),
            coarse_radius=float(cr) if cr is not None else None,
            transit_from=(
                str(data["transit_from"]) if data.get("transit_from") is not None else None
            ),
            transit_to=str(data["transit_to"]) if data.get("transit_to") is not None else None,
            transit_progress=float(tp) if tp is not None else None,
            valid_from=float(vf) if vf is not None else None,
            valid_to=float(vt) if vt is not None else None,
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
            plane_id=str(data.get("plane_id", "objective")),
        )


@dataclass
class ScaleFrame:
    """Unbounded per-domain coordinate frame with floating origin rebasing."""

    frame_id: str
    domain_id: str = "default"
    label: str = ""
    parent_frame_id: str | None = None
    scale_order: int = 0
    unit_label: str = "m"
    meters_equivalent: float | None = None
    floating_origin: list[float] = field(default_factory=lambda: [0.0, 0.0, 0.0])
    min_scale: float | None = None
    max_scale: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "frame_id": self.frame_id,
            "domain_id": self.domain_id,
            "label": self.label,
            "parent_frame_id": self.parent_frame_id,
            "scale_order": int(self.scale_order),
            "unit_label": self.unit_label,
            "meters_equivalent": self.meters_equivalent,
            "floating_origin": [float(x) for x in self.floating_origin],
            "min_scale": self.min_scale,
            "max_scale": self.max_scale,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ScaleFrame:
        meq = data.get("meters_equivalent")
        mins = data.get("min_scale")
        maxs = data.get("max_scale")
        raw_origin = data.get("floating_origin")
        origin = [float(x) for x in raw_origin] if raw_origin else [0.0, 0.0, 0.0]
        return cls(
            frame_id=str(data.get("frame_id", "")),
            domain_id=str(data.get("domain_id", "default")),
            label=str(data.get("label", "")),
            parent_frame_id=(
                str(data["parent_frame_id"]) if data.get("parent_frame_id") is not None else None
            ),
            scale_order=int(data.get("scale_order", 0)),
            unit_label=str(data.get("unit_label", "m")),
            meters_equivalent=float(meq) if meq is not None else None,
            floating_origin=origin,
            min_scale=float(mins) if mins is not None else None,
            max_scale=float(maxs) if maxs is not None else None,
        )


@dataclass
class ManifoldSpec:
    """Domain topology specification supporting finite or cardinal dimensionality and backdrop SPI."""

    manifold_id: str
    domain_id: str = "default"
    label: str = ""
    topology_mode: str = "physical"
    dimensions: int | dict[str, Any] = 3
    bounded: bool = True
    interior_scale_ratio: float = 1.0
    backdrop_spec: dict[str, Any] | None = None
    metric: str = "euclidean"
    curvature: float = 0.0

    def dimension_count(self) -> int | None:
        """Return integer dimension count when finite, or None for infinite/transfinite manifolds."""
        if isinstance(self.dimensions, int) and not isinstance(self.dimensions, bool):
            return self.dimensions
        if isinstance(self.dimensions, CardinalDescriptor):
            return None if self.dimensions.is_infinite() else self.dimensions.value
        if isinstance(self.dimensions, dict):
            card = CardinalDescriptor.from_dict(self.dimensions)
            return None if card.is_infinite() else card.value
        return None

    def is_infinite_dimensional(self) -> bool:
        if isinstance(self.dimensions, CardinalDescriptor):
            return self.dimensions.is_infinite()
        if isinstance(self.dimensions, dict):
            return CardinalDescriptor.from_dict(self.dimensions).is_infinite()
        return False

    def to_dict(self) -> dict[str, Any]:
        dims: int | dict[str, Any]
        if isinstance(self.dimensions, CardinalDescriptor):
            dims = self.dimensions.to_dict()
        elif isinstance(self.dimensions, dict):
            dims = copy.deepcopy(self.dimensions)
        else:
            dims = int(self.dimensions)
        return {
            "manifold_id": self.manifold_id,
            "domain_id": self.domain_id,
            "label": self.label,
            "topology_mode": self.topology_mode,
            "dimensions": dims,
            "bounded": self.bounded,
            "interior_scale_ratio": float(self.interior_scale_ratio),
            "backdrop_spec": copy.deepcopy(self.backdrop_spec),
            "metric": self.metric,
            "curvature": float(self.curvature),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ManifoldSpec:
        raw_dims = data.get("dimensions", 3)
        if isinstance(raw_dims, CardinalDescriptor):
            dims: int | dict[str, Any] = raw_dims.to_dict()
        elif isinstance(raw_dims, dict):
            dims = copy.deepcopy(raw_dims)
        else:
            dims = int(raw_dims)
        raw_backdrop = data.get("backdrop_spec")
        return cls(
            manifold_id=str(data.get("manifold_id", "")),
            domain_id=str(data.get("domain_id", "default")),
            label=str(data.get("label", "")),
            topology_mode=str(data.get("topology_mode", "physical")),
            dimensions=dims,
            bounded=bool(data.get("bounded", True)),
            interior_scale_ratio=float(data.get("interior_scale_ratio", 1.0)),
            backdrop_spec=(
                copy.deepcopy(dict(raw_backdrop)) if isinstance(raw_backdrop, dict) else None
            ),
            metric=str(data.get("metric", "euclidean")),
            curvature=float(data.get("curvature", 0.0)),
        )


@dataclass
class ProperTimeStep:
    """Worldline step indexed by an entity's subjective proper time tau."""

    step_id: str
    entity_id: str
    tau: float = 0.0
    world_time: float = 0.0
    branch_id: str = "main"
    revision_id: str = "rev_0"
    container_id: str | None = None
    coords: list[float] = field(default_factory=lambda: [0.0, 0.0, 0.0])
    event_id: str | None = None
    label: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "step_id": self.step_id,
            "entity_id": self.entity_id,
            "tau": float(self.tau),
            "world_time": float(self.world_time),
            "branch_id": self.branch_id,
            "revision_id": self.revision_id,
            "container_id": self.container_id,
            "coords": [float(x) for x in self.coords],
            "event_id": self.event_id,
            "label": self.label,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ProperTimeStep:
        raw_coords = data.get("coords")
        coords = [float(x) for x in raw_coords] if raw_coords else [0.0, 0.0, 0.0]
        return cls(
            step_id=str(data.get("step_id", "")),
            entity_id=str(data.get("entity_id", "")),
            tau=float(data.get("tau", 0.0)),
            world_time=float(data.get("world_time", 0.0)),
            branch_id=str(data.get("branch_id", "main")),
            revision_id=str(data.get("revision_id", "rev_0")),
            container_id=(
                str(data["container_id"]) if data.get("container_id") is not None else None
            ),
            coords=coords,
            event_id=str(data["event_id"]) if data.get("event_id") is not None else None,
            label=str(data.get("label", "")),
        )


def compute_dilated_time(
    delta_t: float,
    regime: TemporalRegime | dict[str, Any] | None,
) -> float:
    """Compute local elapsed time under a domain's TemporalRegime."""
    if regime is None:
        return float(delta_t)
    if isinstance(regime, dict):
        reg_name = str(regime.get("regime", "linear"))
        rate = float(regime.get("time_dilation_rate", 1.0))
    else:
        reg_name = regime.regime
        rate = float(regime.time_dilation_rate)
    if reg_name == "atemporal":
        return 0.0
    return float(delta_t) * rate


def rebase_floating_origin(coords: list[float], origin: list[float]) -> list[float]:
    """Translate coordinates relative to a scale frame's floating origin."""
    length = max(len(coords), len(origin))
    out: list[float] = []
    for i in range(length):
        c = float(coords[i]) if i < len(coords) else 0.0
        o = float(origin[i]) if i < len(origin) else 0.0
        out.append(c - o)
    return out


def euclidean_distance(a: list[float], b: list[float]) -> float:
    """Compute Euclidean distance between two coordinate vectors."""
    length = max(len(a), len(b))
    sq = 0.0
    for i in range(length):
        va = float(a[i]) if i < len(a) else 0.0
        vb = float(b[i]) if i < len(b) else 0.0
        diff = va - vb
        sq += diff * diff
    return math.sqrt(sq)


def w_cross_section_radius(
    base_radius: float,
    entity_w: float,
    w_slice: float,
) -> tuple[float, bool]:
    """Compute 3D cross-section radius of a 4D hypersphere sliced at w = w_slice."""
    radius = max(0.0, float(base_radius))
    dw = abs(float(entity_w) - float(w_slice))
    if dw > radius:
        return 0.0, False
    effective = math.sqrt(max(0.0, radius * radius - dw * dw))
    return effective, True


_POINCARE_BOUNDARY_EPS: float = 1e-12


def manifold_distance(
    a: list[float] | tuple[float, ...],
    b: list[float] | tuple[float, ...],
    *,
    metric: str = "euclidean",
    curvature: float = 0.0,
    manifold: ManifoldSpec | dict[str, Any] | None = None,
) -> float:
    """Compute geodesic distance under Euclidean, hyperbolic (Poincare ball, K < 0),
    or spherical (great-circle, K > 0) constant-curvature metrics.

    When `manifold` is supplied (as a `ManifoldSpec` or serialized dict), its
    `metric` and `curvature` fields take precedence.
    """
    eff_metric = metric
    eff_curvature = curvature
    if manifold is not None:
        if isinstance(manifold, ManifoldSpec):
            eff_metric = manifold.metric
            eff_curvature = manifold.curvature
        elif isinstance(manifold, dict):
            eff_metric = str(manifold.get("metric", metric))
            eff_curvature = float(manifold.get("curvature", curvature))

    metric_name = str(eff_metric or "euclidean").strip().lower()
    k = float(eff_curvature)

    length = max(len(a), len(b))
    if length == 0:
        return 0.0
    va = [float(a[i]) if i < len(a) else 0.0 for i in range(length)]
    vb = [float(b[i]) if i < len(b) else 0.0 for i in range(length)]

    if metric_name == "euclidean":
        return euclidean_distance(va, vb)

    diff_sq = sum((va[i] - vb[i]) ** 2 for i in range(length))
    if diff_sq == 0.0:
        return 0.0

    if metric_name == "hyperbolic":
        # Poincare ball model with constant negative curvature K = -c < 0
        c = abs(k) if k != 0.0 else 1.0
        norm_a_sq = sum(x * x for x in va)
        norm_b_sq = sum(x * x for x in vb)
        denom_a = max(_POINCARE_BOUNDARY_EPS, 1.0 - c * norm_a_sq)
        denom_b = max(_POINCARE_BOUNDARY_EPS, 1.0 - c * norm_b_sq)
        arg = max(1.0, 1.0 + (2.0 * c * diff_sq) / (denom_a * denom_b))
        return math.acosh(arg) / math.sqrt(c)

    if metric_name == "spherical":
        # Constant positive curvature K > 0 on sphere of radius R = 1 / sqrt(K)
        k_pos = abs(k) if k != 0.0 else 1.0
        radius = 1.0 / math.sqrt(k_pos)
        norm_a = math.sqrt(sum(x * x for x in va))
        norm_b = math.sqrt(sum(x * x for x in vb))
        if norm_a == 0.0 or norm_b == 0.0:
            return euclidean_distance(va, vb)
        dot = sum(va[i] * vb[i] for i in range(length))
        cos_theta = max(-1.0, min(1.0, dot / (norm_a * norm_b)))
        return radius * math.acos(cos_theta)

    raise ValueError(f"Unsupported manifold metric: {metric_name!r}")
