"""Pure multi-axis projections package for WorldSandbox V3 Layer 1 (Python stdlib only)."""

from __future__ import annotations

from world_sandbox.packs.standard.projection._common import (
    DEFAULT_VISUAL_BINDING,
    _evaluate_law_condition,
    _find_resource_field_value,
)
from world_sandbox.packs.standard.projection._resolvers import _node_differs
from world_sandbox.packs.standard.projection.lenses import (
    project_entity_lens,
    project_factions,
    project_provenance,
    unfold_fractal,
)
from world_sandbox.packs.standard.projection.scene import project_scene
from world_sandbox.packs.standard.projection.temporal import (
    project_multiverse,
    project_order_window,
    project_slice,
    project_temporal_diff,
)

__all__ = [
    "DEFAULT_VISUAL_BINDING",
    "project_scene",
    "project_temporal_diff",
    "project_multiverse",
    "project_slice",
    "unfold_fractal",
    "project_provenance",
    "project_entity_lens",
    "project_factions",
    "project_order_window",
]
