"""Example 5: 2D Planar World & Elevated Conceptual Outer Realm.

Demonstrates:
- 2D planar manifold (`dimensions=2`) rendered via `/render_plugins/planar_grid.js`.
- Elevated nested `conceptual` outer realm rendered via `/render_plugins/conceptual_warp.js`.
- Dimensional rift passage linking the 2D sheet to the conceptual outer vault.
- 3D visitor cross-section perceived lossily by a 2D native via Observer `Morphism`.
"""

from __future__ import annotations

from world_sandbox.api.sdk import WorldSandboxSDK


def build_flatland_and_realms(sdk: WorldSandboxSDK) -> str:
    sid = "flatland_and_realms"
    sdk.create_sandbox(
        sid,
        title="Planar Sheet & Conceptual Vault",
        description=(
            "A 2D planar manifold connected through a dimensional rift to an elevated conceptual "
            "outer vault, demonstrating 3D-to-2D visitor cross-section morphisms."
        ),
        exist_ok=True,
    )

    commands = [
        {
            "command_type": "register_entity_type",
            "payload": {"key": "planar_sheet", "spec": {"label": "2D Planar Manifold"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "planar_citizen", "spec": {"label": "2D Native Entity"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "conceptual_vault", "spec": {"label": "Conceptual Outer Realm"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "dimensional_visitor", "spec": {"label": "Higher-Dimension Visitor"}},
        },
        # 2D physical sheet manifold + conceptual outer manifold
        {
            "command_type": "add_manifold",
            "payload": {
                "manifold_id": "mf_2d_sheet",
                "domain_id": "planar_2d",
                "label": "Two-Dimensional Metric Sheet",
                "topology_mode": "physical",
                "dimensions": 2,
                "bounded": True,
            },
        },
        {
            "command_type": "add_manifold",
            "payload": {
                "manifold_id": "mf_conceptual_outer",
                "domain_id": "conceptual_realm",
                "label": "Elevated Conceptual Outer Vault",
                "topology_mode": "conceptual",
                "dimensions": 3,
                "bounded": False,
            },
        },
        # 2D Sheet container rendered with /render_plugins/planar_grid.js
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "sheet_dominion",
                "name": "Meridian Planar Sheet",
                "entity_type": "planar_sheet",
                "domain_id": "planar_2d",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_sheet_cont",
                "entity_id": "sheet_dominion",
                "capability_type": "Container",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_sheet",
                "entity_id": "sheet_dominion",
                "domain_id": "planar_2d",
                "coords": [0.0, 0.0, 0.0],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_sheet",
                "entity_id": "sheet_dominion",
                "visual_mode": "procedural_plugin",
                "plugin_url": "/render_plugins/planar_grid.js",
                "color": "#2a7b8c",
                "opacity": 0.92,
                "scale": [4.2, 0.15, 4.2],
            },
        },
        # Native 2D citizens
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "poly_scribe",
                "name": "Polygon Scribe Vea",
                "entity_type": "planar_citizen",
                "domain_id": "planar_2d",
                "focus_tier": "major",
                "observer_class": "planar_2d",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_vea_agency", "entity_id": "poly_scribe", "capability_type": "Agency"},
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_vea",
                "entity_id": "poly_scribe",
                "container_id": "sheet_dominion",
                "domain_id": "planar_2d",
                "coords": [-1.8, 0.25, -1.2],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_vea",
                "entity_id": "poly_scribe",
                "shape": "plate",
                "color": "#d97a29",
                "scale": [0.7, 0.12, 0.7],
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "arc_warden",
                "name": "Circumference Warden",
                "entity_type": "planar_citizen",
                "domain_id": "planar_2d",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_warden",
                "entity_id": "arc_warden",
                "container_id": "sheet_dominion",
                "domain_id": "planar_2d",
                "coords": [1.8, 0.25, 1.3],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_warden",
                "entity_id": "arc_warden",
                "shape": "ring",
                "color": "#2c7a52",
                "scale": [0.85, 0.12, 0.85],
            },
        },
        # 3D Visitor intersecting the 2D sheet over time
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "visitor_soren",
                "name": "3D Sphere Visitor Soren",
                "entity_type": "dimensional_visitor",
                "domain_id": "planar_2d",
                "focus_tier": "protagonist",
                "observer_class": "volumetric_3d",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_soren_agency", "entity_id": "visitor_soren", "capability_type": "Agency"},
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_soren_0",
                "entity_id": "visitor_soren",
                "container_id": "sheet_dominion",
                "domain_id": "planar_2d",
                "coords": [0.0, 2.2, 0.0],
                "valid_from": 0.0,
                "valid_to": 4.0,
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_soren_1",
                "entity_id": "visitor_soren",
                "container_id": "sheet_dominion",
                "domain_id": "planar_2d",
                "coords": [0.0, 0.3, 0.0],
                "valid_from": 4.0,
                "valid_to": 7.5,
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_soren_2",
                "entity_id": "visitor_soren",
                "container_id": "conceptual_vault",
                "domain_id": "conceptual_realm",
                "coords": [0.0, 0.0, 0.0],
                "valid_from": 7.5,
                "valid_to": 10.0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_soren",
                "entity_id": "visitor_soren",
                "shape": "sphere",
                "color": "#4b8ec4",
                "scale": [1.2, 1.2, 1.2],
            },
        },
        # Lossy observer morphism: 2D native sees 3D visitor ONLY as a flat expanding ring!
        {
            "command_type": "add_morphism",
            "payload": {
                "morphism_id": "mor_3d_to_2d_section",
                "source_id": "visitor_soren",
                "target_observer_class": "planar_2d",
                "kind": "perceptual_compression",
                "fidelity": "lossy",
                "payload": {
                    "visual_mode": "parametric",
                    "shape": "ring",
                    "color": "#e06d53",
                    "scale": [1.3, 0.1, 1.3],
                    "label_override": "Expanding 2D Cross-Section Ring",
                },
            },
        },
        # Elevated nested conceptual outer realm rendered via /render_plugins/conceptual_warp.js
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "conceptual_vault",
                "name": "Noetic Outer Realm",
                "entity_type": "conceptual_vault",
                "domain_id": "conceptual_realm",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_vault_cont", "entity_id": "conceptual_vault", "capability_type": "Container"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_vault_conc", "entity_id": "conceptual_vault", "capability_type": "Conceptual"},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_vault",
                "entity_id": "conceptual_vault",
                "visual_mode": "procedural_plugin",
                "plugin_url": "/render_plugins/conceptual_warp.js",
                "color": "#7e57c2",
                "scale": [1.7, 1.7, 1.7],
                "state_params": {"warp": 1.15},
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "axiom_spire",
                "name": "Nested Axiom Spire",
                "entity_type": "conceptual_vault",
                "domain_id": "conceptual_realm",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_spire_conc", "entity_id": "axiom_spire", "capability_type": "Conceptual"},
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_spire",
                "entity_id": "axiom_spire",
                "container_id": "conceptual_vault",
                "domain_id": "conceptual_realm",
                "coords": [1.5, 0.0, 0.0],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_spire",
                "entity_id": "axiom_spire",
                "shape": "octahedron",
                "color": "#a67ce0",
                "scale": [0.9, 1.3, 0.9],
            },
        },
        # Dimensional rift passage linking 2D sheet <-> conceptual outer vault
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_dimensional_rift",
                "contract_id": "traversal",
                "source_id": "sheet_dominion",
                "target_id": "conceptual_vault",
                "projection": "traversal",
                "status": "open",
                "metadata": {"rift_type": "planar_to_conceptual"},
            },
        },
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_plane_intersection",
                "label": "3D Sphere Intersects Planar Sheet",
                "scope_entity_id": "sheet_dominion",
                "participant_ids": ["visitor_soren", "poly_scribe"],
                "occurred_at": 4.0,
                "occurred_end": 7.0,
            },
        },
    ]

    res = sdk.commit(sid, commands)
    if not res.get("committed"):
        raise RuntimeError(f"Failed to build {sid}: {res.get('diagnostics')}")
    return sid
