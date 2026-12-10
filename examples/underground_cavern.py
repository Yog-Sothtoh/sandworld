"""Example 4: Multi-Stratum Surface Towns & Sprawling Underground Caverns.

Demonstrates:
- Surface settlements at `stratum=0` above multi-level subterranean galleries (`stratum=-1`, `stratum=-2`).
- Multiple vertical entry passages with dynamic bi-temporal status (`open` at t=0..5 -> `collapsed` at t=5..10).
- Live X-Ray Stratum Cutaway (`has_negative_strata=True`) and Stratum Slice view.
"""

from __future__ import annotations

from world_sandbox.api.sdk import WorldSandboxSDK


def build_underground_cavern(sdk: WorldSandboxSDK) -> str:
    sid = "underground_cavern"
    sdk.create_sandbox(
        sid,
        title="Karst Reach & Deep Galleries",
        description=(
            "Three surface settlements over two underground karst cavern strata linked by "
            "vertical shafts whose main quarry descent collapses at t=5.0, forcing an underground detour."
        ),
        exist_ok=True,
    )

    commands = [
        {
            "command_type": "register_entity_type",
            "payload": {"key": "surface_town", "spec": {"label": "Surface Settlement (Stratum 0)"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "upper_cavern", "spec": {"label": "Upper Karst Gallery (Stratum -1)"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "deep_cavern", "spec": {"label": "Deep Basalt Vault (Stratum -2)"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "surveyor", "spec": {"label": "Subterranean Surveyor"}},
        },
        # Surface stratum=0 towns
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "quarry_gate", "name": "Quarry Gate Town", "entity_type": "surface_town", "focus_tier": "major"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_quarry_c", "entity_id": "quarry_gate", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_quarry", "entity_id": "quarry_gate", "coords": [-5.0, 0.0, -2.0], "stratum": 0},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_quarry", "entity_id": "quarry_gate", "shape": "box", "color": "#b89f78", "opacity": 0.45, "scale": [1.5, 1.0, 1.5]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "ridge_market", "name": "Limestone Ridge Market", "entity_type": "surface_town", "focus_tier": "major"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_ridge_c", "entity_id": "ridge_market", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_ridge", "entity_id": "ridge_market", "coords": [0.2, 0.0, 2.6], "stratum": 0},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_ridge", "entity_id": "ridge_market", "shape": "box", "color": "#a89872", "opacity": 0.45, "scale": [1.6, 1.0, 1.4]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "bell_chapel", "name": "Bell Wellhead Chapel", "entity_type": "surface_town", "focus_tier": "major"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_chapel_c", "entity_id": "bell_chapel", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_chapel", "entity_id": "bell_chapel", "coords": [5.2, 0.0, -1.6], "stratum": 0},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_chapel", "entity_id": "bell_chapel", "shape": "prism", "color": "#c2a880", "opacity": 0.45, "scale": [1.4, 1.2, 1.4]},
        },
        # Upper underground network (stratum=-1)
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "shaft_junction", "name": "Hoist Shaft Junction", "entity_type": "upper_cavern", "focus_tier": "major"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_shaft_c", "entity_id": "shaft_junction", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_shaft", "entity_id": "shaft_junction", "coords": [-4.8, 0.0, -1.8], "stratum": -1},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_shaft", "entity_id": "shaft_junction", "shape": "cylinder", "color": "#2f7889", "opacity": 0.55, "scale": [1.3, 1.0, 1.3]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "echo_gallery", "name": "Dripstone Echo Gallery", "entity_type": "upper_cavern"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_echo_c", "entity_id": "echo_gallery", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_echo", "entity_id": "echo_gallery", "coords": [0.0, 0.0, 0.4], "stratum": -1},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_echo", "entity_id": "echo_gallery", "shape": "box", "color": "#286e82", "opacity": 0.55, "scale": [1.5, 0.9, 1.3]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "cistern_vault", "name": "Old Wellhead Cistern", "entity_type": "upper_cavern"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_cistern_c", "entity_id": "cistern_vault", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_cistern", "entity_id": "cistern_vault", "coords": [5.0, 0.0, -1.5], "stratum": -1},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_cistern", "entity_id": "cistern_vault", "shape": "cylinder", "color": "#348496", "opacity": 0.55, "scale": [1.3, 1.0, 1.3]},
        },
        # Deep subterranean network (stratum=-2)
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "basalt_sanctum", "name": "Flooded Basalt Sanctum", "entity_type": "deep_cavern", "focus_tier": "major"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_basalt_c", "entity_id": "basalt_sanctum", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_basalt", "entity_id": "basalt_sanctum", "coords": [-1.8, 0.0, -0.6], "stratum": -2},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_basalt", "entity_id": "basalt_sanctum", "shape": "octahedron", "color": "#5d4c8c", "opacity": 0.68, "scale": [1.5, 1.1, 1.5]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "crystalline_grotto", "name": "Crystalline Thermal Grotto", "entity_type": "deep_cavern"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_grotto_c", "entity_id": "crystalline_grotto", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_grotto", "entity_id": "crystalline_grotto", "coords": [3.2, 0.0, 1.4], "stratum": -2},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_grotto", "entity_id": "crystalline_grotto", "shape": "octahedron", "color": "#7b58a8", "opacity": 0.68, "scale": [1.4, 1.0, 1.4]},
        },
        # Surface roads
        {
            "command_type": "add_edge",
            "payload": {"edge_id": "edge_surf_1", "contract_id": "traversal", "source_id": "quarry_gate", "target_id": "ridge_market", "projection": "traversal", "status": "open"},
        },
        {
            "command_type": "add_edge",
            "payload": {"edge_id": "edge_surf_2", "contract_id": "traversal", "source_id": "ridge_market", "target_id": "bell_chapel", "projection": "traversal", "status": "open"},
        },
        # Dynamic primary quarry shaft: open at t=0..5, collapsed at t=5..10!
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_quarry_shaft_open",
                "contract_id": "traversal",
                "source_id": "quarry_gate",
                "target_id": "shaft_junction",
                "projection": "traversal",
                "status": "open",
                "valid_from": 0.0,
                "valid_to": 5.0,
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_quarry_shaft_collapsed",
                "contract_id": "traversal",
                "source_id": "quarry_gate",
                "target_id": "shaft_junction",
                "projection": "traversal",
                "status": "collapsed",
                "valid_from": 5.0,
                "valid_to": 10.0,
                "metadata": {"cause": "limestone_cave_in"},
            },
        },
        # Alternate wellhead entry & underground tunnel links
        {
            "command_type": "add_edge",
            "payload": {"edge_id": "edge_chapel_cistern", "contract_id": "traversal", "source_id": "bell_chapel", "target_id": "cistern_vault", "projection": "traversal", "status": "open"},
        },
        {
            "command_type": "add_edge",
            "payload": {"edge_id": "edge_shaft_echo", "contract_id": "traversal", "source_id": "shaft_junction", "target_id": "echo_gallery", "projection": "traversal", "status": "open"},
        },
        {
            "command_type": "add_edge",
            "payload": {"edge_id": "edge_echo_cistern", "contract_id": "traversal", "source_id": "echo_gallery", "target_id": "cistern_vault", "projection": "traversal", "status": "open"},
        },
        {
            "command_type": "add_edge",
            "payload": {"edge_id": "edge_shaft_basalt", "contract_id": "traversal", "source_id": "shaft_junction", "target_id": "basalt_sanctum", "projection": "traversal", "status": "open"},
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_basalt_grotto_open",
                "contract_id": "traversal",
                "source_id": "basalt_sanctum",
                "target_id": "crystalline_grotto",
                "projection": "traversal",
                "status": "open",
                "valid_from": 0.0,
                "valid_to": 6.5,
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_basalt_grotto_flooded",
                "contract_id": "traversal",
                "source_id": "basalt_sanctum",
                "target_id": "crystalline_grotto",
                "projection": "traversal",
                "status": "flooded",
                "valid_from": 6.5,
                "valid_to": 10.0,
            },
        },
        {
            "command_type": "add_edge",
            "payload": {"edge_id": "edge_grotto_cistern", "contract_id": "traversal", "source_id": "crystalline_grotto", "target_id": "cistern_vault", "projection": "traversal", "status": "open"},
        },
        # Protagonist Surveyor Lin moving underground and escaping via wellhead after collapse
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "surveyor_lin",
                "name": "Surveyor Lin Okafor",
                "entity_type": "surveyor",
                "focus_tier": "protagonist",
                "observer_class": "surveyor",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_lin_agency", "entity_id": "surveyor_lin", "capability_type": "Agency"},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_lin", "entity_id": "surveyor_lin", "shape": "sphere", "color": "#e0872d", "scale": [0.78, 0.78, 0.78]},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_lin_0", "entity_id": "surveyor_lin", "container_id": "quarry_gate", "coords": [-4.9, 0.5, -1.9], "stratum": 0, "valid_from": 0.0, "valid_to": 2.0},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_lin_1", "entity_id": "surveyor_lin", "container_id": "shaft_junction", "coords": [-4.7, 0.0, -1.7], "stratum": -1, "valid_from": 2.0, "valid_to": 4.0},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_lin_2", "entity_id": "surveyor_lin", "container_id": "basalt_sanctum", "coords": [-1.7, 0.0, -0.5], "stratum": -2, "valid_from": 4.0, "valid_to": 6.0},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_lin_3", "entity_id": "surveyor_lin", "container_id": "echo_gallery", "coords": [0.1, 0.0, 0.5], "stratum": -1, "valid_from": 6.0, "valid_to": 8.0},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_lin_4", "entity_id": "surveyor_lin", "container_id": "bell_chapel", "coords": [5.1, 0.5, -1.5], "stratum": 0, "valid_from": 8.0, "valid_to": 10.0},
        },
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_shaft_collapse",
                "label": "Quarry Hoist Shaft Collapse",
                "description": "Ceiling slump seals the quarry shaft; Lin routes toward the chapel wellhead.",
                "scope_entity_id": "shaft_junction",
                "participant_ids": ["surveyor_lin", "shaft_junction"],
                "occurred_at": 5.0,
                "occurred_end": 6.0,
            },
        },
    ]

    res = sdk.commit(sid, commands)
    if not res.get("committed"):
        raise RuntimeError(f"Failed to build {sid}: {res.get('diagnostics')}")
    return sid
