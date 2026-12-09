"""Example 6: Non-Euclidean Interior, Cyclic Containment & 4D Hypersphere W-Slices.

Demonstrates:
- Bigger-on-the-inside vessel (`interior_scale_ratio=12.0`).
- Cyclic corridor containment loop (`hall_alpha -> hall_beta -> hall_gamma -> hall_alpha`)
  producing real `cycle_links` and `cyclic_fixedpoint` receipt without infinite recursion.
- 4D hypersphere entities with `w_coords` producing dynamic W-Slice cross-sections.
- 3D -> 2D dimensional flattening event at t=6.0.
"""

from __future__ import annotations

from world_sandbox.api.sdk import WorldSandboxSDK


def build_non_euclidean_4d(sdk: WorldSandboxSDK) -> str:
    sid = "non_euclidean_4d"
    sdk.create_sandbox(
        sid,
        title="Tesseral Hall & 4D Hyperspace",
        description=(
            "Bigger-on-the-inside lantern hall (12x interior ratio), non-well-founded cyclic "
            "corridor loop (A->B->C->A), 4D hyperspheres sliced along the W-axis, and a "
            "3D-to-2D flattening event."
        ),
        exist_ok=True,
    )

    commands = [
        {
            "command_type": "register_entity_type",
            "payload": {"key": "pocket_vessel", "spec": {"label": "Expanded-Interior Vessel"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "cyclic_corridor", "spec": {"label": "Cyclic Non-Euclidean Hall"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "hypersphere_4d", "spec": {"label": "4D Hypersphere Entity"}},
        },
        {
            "command_type": "register_state_machine",
            "payload": {
                "key": "dimensional_form",
                "spec": {"states": ["4d_full", "3d_solid", "2d_flattened"]},
            },
        },
        {
            "command_type": "add_manifold",
            "payload": {
                "manifold_id": "mf_tesseral_4d",
                "domain_id": "default",
                "label": "Non-Euclidean 4D Tesseral Manifold",
                "topology_mode": "non_euclidean",
                "dimensions": 4,
                "bounded": True,
                "interior_scale_ratio": 12.0,
            },
        },
        # Bigger-on-the-inside vessel (interior_scale_ratio=12.0)
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "pocket_lantern",
                "name": "Twelvefold Pocket Lantern",
                "entity_type": "pocket_vessel",
                "focus_tier": "protagonist",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_lantern_cont",
                "entity_id": "pocket_lantern",
                "capability_type": "Container",
                "config": {"bounded": True, "interior_scale_ratio": 12.0},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_lantern",
                "entity_id": "pocket_lantern",
                "coords": [-5.2, 0.4, 0.0],
                "w_coords": [0.0],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_lantern",
                "entity_id": "pocket_lantern",
                "shape": "octahedron",
                "color": "#d49b38",
                "opacity": 0.4,
                "scale": [1.5, 1.8, 1.5],
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "grand_nave",
                "name": "Expanded Grand Nave (12x Interior)",
                "entity_type": "pocket_vessel",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_nave_cont", "entity_id": "grand_nave", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_nave",
                "entity_id": "grand_nave",
                "container_id": "pocket_lantern",
                "coords": [-5.2, 0.3, 0.0],
                "w_coords": [0.0],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_nave",
                "entity_id": "grand_nave",
                "shape": "box",
                "color": "#3d7a8a",
                "opacity": 0.34,
                "scale": [1.1, 1.0, 1.1],
            },
        },
        # Pure cyclic containment loop: hall_alpha -> hall_beta -> hall_gamma -> hall_alpha
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "hall_alpha", "name": "Recursive Hall Alpha", "entity_type": "cyclic_corridor", "focus_tier": "major"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_alpha_cont", "entity_id": "hall_alpha", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_alpha", "entity_id": "hall_alpha", "coords": [0.0, 0.2, -3.6], "w_coords": [0.0]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_alpha", "entity_id": "hall_alpha", "shape": "torus", "color": "#6f4e9c", "opacity": 0.55, "scale": [1.2, 1.0, 1.2]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "hall_beta", "name": "Recursive Hall Beta", "entity_type": "cyclic_corridor", "focus_tier": "major"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_beta_cont", "entity_id": "hall_beta", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_beta", "entity_id": "hall_beta", "coords": [3.0, 0.2, 1.8], "w_coords": [0.0]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_beta", "entity_id": "hall_beta", "shape": "torus", "color": "#8758b0", "opacity": 0.55, "scale": [1.2, 1.0, 1.2]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "hall_gamma", "name": "Recursive Hall Gamma", "entity_type": "cyclic_corridor", "focus_tier": "major"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_gamma_cont", "entity_id": "hall_gamma", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_gamma", "entity_id": "hall_gamma", "coords": [-2.2, 0.2, 2.2], "w_coords": [0.0]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_gamma", "entity_id": "hall_gamma", "shape": "torus", "color": "#a066c4", "opacity": 0.55, "scale": [1.2, 1.0, 1.2]},
        },
        # Containment cycle A -> B -> C -> A triggering cycle_links
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_cycle_ab",
                "contract_id": "containment",
                "source_id": "hall_alpha",
                "target_id": "hall_beta",
                "projection": "containment",
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_cycle_bc",
                "contract_id": "containment",
                "source_id": "hall_beta",
                "target_id": "hall_gamma",
                "projection": "containment",
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_cycle_ca",
                "contract_id": "containment",
                "source_id": "hall_gamma",
                "target_id": "hall_alpha",
                "projection": "containment",
            },
        },
        # 4D Hypersphere entities distributed along the W-axis for dynamic W-Slice cross-sections
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "hypersphere_zero", "name": "4D Glome Zero (w=0.0)", "entity_type": "hypersphere_4d", "focus_tier": "major"},
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_h0",
                "entity_id": "hypersphere_zero",
                "coords": [5.8, 1.0, -3.0],
                "w_coords": [0.0],
                "coarse_radius": 2.0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_h0", "entity_id": "hypersphere_zero", "shape": "sphere", "color": "#2f9cb0", "scale": [1.8, 1.8, 1.8]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "hypersphere_pos", "name": "4D Glome Ana (w=+1.2)", "entity_type": "hypersphere_4d"},
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_hp",
                "entity_id": "hypersphere_pos",
                "coords": [6.4, 1.2, 0.2],
                "w_coords": [1.2],
                "coarse_radius": 1.8,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_hp", "entity_id": "hypersphere_pos", "shape": "sphere", "color": "#e07a34", "scale": [1.6, 1.6, 1.6]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "hypersphere_neg", "name": "4D Glome Kata (w=-1.1)", "entity_type": "hypersphere_4d"},
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_hn",
                "entity_id": "hypersphere_neg",
                "coords": [5.6, 1.0, 3.2],
                "w_coords": [-1.1],
                "coarse_radius": 1.9,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_hn", "entity_id": "hypersphere_neg", "shape": "sphere", "color": "#3d8c68", "scale": [1.7, 1.7, 1.7]},
        },
        # 3D -> 2D flattening artifact at t=6.0
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "relic_dodeca", "name": "Polyhedral Survey Beacon", "entity_type": "generic", "focus_tier": "major"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_dodeca", "entity_id": "relic_dodeca", "coords": [0.0, 1.2, 4.6], "w_coords": [0.0]},
        },
        {
            "command_type": "set_state",
            "payload": {"state_id": "st_dim_0", "entity_id": "relic_dodeca", "machine_id": "dimensional_form", "value": "3d_solid", "valid_from": 0.0, "valid_to": 6.0},
        },
        {
            "command_type": "set_state",
            "payload": {"state_id": "st_dim_1", "entity_id": "relic_dodeca", "machine_id": "dimensional_form", "value": "2d_flattened", "valid_from": 6.0, "valid_to": 10.0},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_dodeca_3d",
                "entity_id": "relic_dodeca",
                "shape": "octahedron",
                "color": "#348496",
                "scale": [1.3, 1.3, 1.3],
                "valid_from": 0.0,
                "valid_to": 6.0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_dodeca_2d",
                "entity_id": "relic_dodeca",
                "shape": "plate",
                "color": "#c9432e",
                "scale": [2.2, 0.08, 2.2],
                "valid_from": 6.0,
                "valid_to": 10.0,
            },
        },
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_dimensional_flattening",
                "label": "Dimensional Collapse: 3D Beacon Flattened to 2D",
                "scope_entity_id": "relic_dodeca",
                "participant_ids": ["relic_dodeca", "hypersphere_zero"],
                "occurred_at": 6.0,
                "occurred_end": 8.0,
            },
        },
    ]

    res = sdk.commit(sid, commands)
    if not res.get("committed"):
        raise RuntimeError(f"Failed to build {sid}: {res.get('diagnostics')}")
    return sid
