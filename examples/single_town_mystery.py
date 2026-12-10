"""Example 1: Standalone Harbor Mystery Town (NO planet/globe outer box).

Demonstrates:
- Pure local town containers with zero outer planetary shell or backdrop.
- Coarse fuzzy coordinates (`precision="coarse"`), unanchored suspect entering at t=5.0.
- Belnap4 Rashomon conflicting witness claims.
- Delayed messenger knowledge (`received_at_by_observer`) for anti-spoiler POV briefs.
- Protagonist lens, chapter binding, and discrete OrderStructure.
"""

from __future__ import annotations

from world_sandbox.api.sdk import WorldSandboxSDK


def build_single_town_mystery(sdk: WorldSandboxSDK) -> str:
    sid = "single_town_mystery"
    sdk.create_sandbox(
        sid,
        title="Brinehollow Harbor Mystery",
        description=(
            "Fog-bound coastal town mystery with coarse harbor bearings, an unanchored "
            "late-arriving suspect, conflicting witness alibis, and delayed telegraph intelligence."
        ),
        exist_ok=True,
    )

    commands = [
        # Self-describing registries
        {
            "command_type": "register_entity_type",
            "payload": {"key": "harbor_town", "spec": {"label": "Standalone Harbor Town"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "harbor_district", "spec": {"label": "Harbor Building / District"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "interior_room", "spec": {"label": "Interior Room / Chamber"}},
        },
        {
            "command_type": "register_scale_ladder",
            "payload": {
                "key": "brinehollow_local",
                "spec": {
                    "frames": {
                        "town": {"label": "Harbor Town", "unit_label": "hm", "scale_order": 2},
                        "building": {"label": "Harbor Building", "unit_label": "dam", "scale_order": 1},
                        "room": {"label": "Interior Room", "unit_label": "m", "scale_order": 0},
                    }
                },
            },
        },
        {
            "command_type": "add_scale_frame",
            "payload": {
                "frame_id": "town",
                "domain_id": "default",
                "label": "Harbor Town",
                "scale_order": 2,
                "unit_label": "hm",
                "meters_equivalent": 100.0,
            },
        },
        {
            "command_type": "add_scale_frame",
            "payload": {
                "frame_id": "building",
                "domain_id": "default",
                "label": "Harbor Building",
                "parent_frame_id": "town",
                "scale_order": 1,
                "unit_label": "dam",
                "meters_equivalent": 10.0,
            },
        },
        {
            "command_type": "add_scale_frame",
            "payload": {
                "frame_id": "room",
                "domain_id": "default",
                "label": "Interior Room",
                "parent_frame_id": "building",
                "scale_order": 0,
                "unit_label": "m",
                "meters_equivalent": 1.0,
            },
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "investigator", "spec": {"label": "Field Investigator"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "suspect", "spec": {"label": "Person of Interest"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "witness", "spec": {"label": "Local Witness"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "clue", "spec": {"label": "Physical Evidence"}},
        },
        {
            "command_type": "register_state_machine",
            "payload": {
                "key": "lock_state",
                "spec": {
                    "states": ["open", "bolted", "tampered"],
                    "transitions": {"open": ["bolted", "tampered"], "bolted": ["open", "tampered"]},
                },
            },
        },
        {
            "command_type": "register_state_machine",
            "payload": {
                "key": "alertness",
                "spec": {"states": ["calm", "suspicious", "evasive", "detained"]},
            },
        },
        # Pure local bounded manifold — explicitly NO backdrop_spec!
        {
            "command_type": "add_manifold",
            "payload": {
                "manifold_id": "mf_brinehollow",
                "domain_id": "default",
                "label": "Brinehollow Harbor Street Grid",
                "topology_mode": "physical",
                "dimensions": 3,
                "bounded": True,
                "backdrop_spec": None,
            },
        },
        # Standalone Harbor Town outer container (NO planet/globe outer shell!)
        # Multi-level nesting: Town -> Building -> Room -> Actor -> Carried Item
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "brinehollow_town",
                "name": "Brinehollow Harbor Town",
                "entity_type": "harbor_town",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_town_container",
                "entity_id": "brinehollow_town",
                "capability_type": "Container",
                "config": {"bounded": True},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_town",
                "entity_id": "brinehollow_town",
                "scale_frame_id": "town",
                "coords": [0.0, 0.0, 0.0],
                "stratum": 0,
                "precision": "exact",
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_town",
                "entity_id": "brinehollow_town",
                "visual_mode": "parametric",
                "shape": "box",
                "color": "#527c88",
                "opacity": 0.16,
                "scale": [5.2, 2.2, 4.6],
            },
        },
        # 4 town buildings/districts nested inside brinehollow_town
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "lantern_inn",
                "name": "Lantern Wharf Inn",
                "entity_type": "harbor_district",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_inn_container",
                "entity_id": "lantern_inn",
                "capability_type": "Container",
                "config": {"bounded": True},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_inn",
                "entity_id": "lantern_inn",
                "container_id": "brinehollow_town",
                "scale_frame_id": "building",
                "coords": [-4.4, 0.0, -2.4],
                "stratum": 0,
                "precision": "exact",
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_inn",
                "entity_id": "lantern_inn",
                "visual_mode": "parametric",
                "shape": "box",
                "color": "#c98b49",
                "opacity": 0.24,
                "scale": [1.8, 1.3, 1.6],
            },
        },
        # Interior room inside Lantern Wharf Inn
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "inn_parlor",
                "name": "Hearth Parlor Room",
                "entity_type": "interior_room",
                "focus_tier": "standard",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_parlor_container",
                "entity_id": "inn_parlor",
                "capability_type": "Container",
                "config": {"bounded": True},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_parlor",
                "entity_id": "inn_parlor",
                "container_id": "lantern_inn",
                "scale_frame_id": "room",
                "coords": [-4.4, 0.1, -2.4],
                "stratum": 0,
                "precision": "exact",
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_parlor",
                "entity_id": "inn_parlor",
                "visual_mode": "parametric",
                "shape": "box",
                "color": "#d9a662",
                "opacity": 0.28,
                "scale": [1.3, 0.95, 1.2],
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "harbor_wharf",
                "name": "Old Pilings Wharf",
                "entity_type": "harbor_district",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_wharf_container",
                "entity_id": "harbor_wharf",
                "capability_type": "Container",
                "config": {"bounded": True},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_wharf",
                "entity_id": "harbor_wharf",
                "container_id": "brinehollow_town",
                "scale_frame_id": "building",
                "coords": [0.0, 0.0, 3.2],
                "stratum": 0,
                "precision": "exact",
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_wharf",
                "entity_id": "harbor_wharf",
                "visual_mode": "parametric",
                "shape": "plate",
                "color": "#3d7a8a",
                "opacity": 0.3,
                "scale": [1.9, 1.0, 1.6],
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "salt_warehouse",
                "name": "Saltwright Warehouse",
                "entity_type": "harbor_district",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_warehouse_container",
                "entity_id": "salt_warehouse",
                "capability_type": "Container",
                "config": {"bounded": True},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_warehouse",
                "entity_id": "salt_warehouse",
                "container_id": "brinehollow_town",
                "scale_frame_id": "building",
                "coords": [4.6, 0.0, -1.8],
                "stratum": 0,
                "precision": "exact",
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_warehouse",
                "entity_id": "salt_warehouse",
                "visual_mode": "parametric",
                "shape": "box",
                "color": "#5f6f7f",
                "opacity": 0.24,
                "scale": [1.8, 1.4, 1.6],
            },
        },
        # Interior strongroom inside Saltwright Warehouse
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "warehouse_vault_room",
                "name": "Customs Strongroom",
                "entity_type": "interior_room",
                "focus_tier": "standard",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_vault_room_container",
                "entity_id": "warehouse_vault_room",
                "capability_type": "Container",
                "config": {"bounded": True},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_vault_room",
                "entity_id": "warehouse_vault_room",
                "container_id": "salt_warehouse",
                "scale_frame_id": "room",
                "coords": [4.6, 0.1, -1.8],
                "stratum": 0,
                "precision": "exact",
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_vault_room",
                "entity_id": "warehouse_vault_room",
                "visual_mode": "parametric",
                "shape": "box",
                "color": "#7b8c9e",
                "opacity": 0.28,
                "scale": [1.3, 1.0, 1.2],
            },
        },
        {
            "command_type": "set_state",
            "payload": {
                "state_id": "st_wh_lock_0",
                "entity_id": "salt_warehouse",
                "machine_id": "lock_state",
                "value": "bolted",
                "valid_from": 0.0,
                "valid_to": 5.0,
            },
        },
        {
            "command_type": "set_state",
            "payload": {
                "state_id": "st_wh_lock_1",
                "entity_id": "salt_warehouse",
                "machine_id": "lock_state",
                "value": "tampered",
                "valid_from": 5.0,
                "valid_to": 10.0,
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "clocktower_lane",
                "name": "Clocktower Cobble Lane",
                "entity_type": "harbor_district",
                "focus_tier": "standard",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_lane_container",
                "entity_id": "clocktower_lane",
                "capability_type": "Container",
                "config": {"bounded": True},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_lane",
                "entity_id": "clocktower_lane",
                "container_id": "brinehollow_town",
                "scale_frame_id": "building",
                "coords": [0.2, 0.0, -4.4],
                "stratum": 0,
                "precision": "exact",
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_lane",
                "entity_id": "clocktower_lane",
                "visual_mode": "parametric",
                "shape": "box",
                "color": "#7b8c6b",
                "opacity": 0.26,
                "scale": [1.4, 1.0, 1.2],
            },
        },
        # Passages linking town districts
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_inn_wharf",
                "contract_id": "traversal",
                "source_id": "lantern_inn",
                "target_id": "harbor_wharf",
                "projection": "traversal",
                "status": "open",
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_wharf_warehouse",
                "contract_id": "traversal",
                "source_id": "harbor_wharf",
                "target_id": "salt_warehouse",
                "projection": "traversal",
                "status": "open",
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_inn_lane",
                "contract_id": "traversal",
                "source_id": "lantern_inn",
                "target_id": "clocktower_lane",
                "projection": "traversal",
                "status": "open",
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_lane_warehouse",
                "contract_id": "traversal",
                "source_id": "clocktower_lane",
                "target_id": "salt_warehouse",
                "projection": "traversal",
                "status": "open",
            },
        },
        # Protagonist: Inspector Maren Voss
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "det_maren",
                "name": "Inspector Maren Voss",
                "entity_type": "investigator",
                "focus_tier": "protagonist",
                "observer_class": "investigator",
                "tags": ["protagonist", "detective"],
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_maren_agency",
                "entity_id": "det_maren",
                "capability_type": "Agency",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_maren_occ",
                "entity_id": "det_maren",
                "capability_type": "Occupant",
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_maren",
                "entity_id": "det_maren",
                "visual_mode": "parametric",
                "shape": "octahedron",
                "color": "#1e6e7a",
                "opacity": 0.96,
                "scale": [0.95, 1.25, 0.95],
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_maren_0",
                "entity_id": "det_maren",
                "container_id": "inn_parlor",
                "scale_frame_id": "room",
                "coords": [-4.0, 0.45, -2.2],
                "valid_from": 0.0,
                "valid_to": 3.0,
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_maren_1",
                "entity_id": "det_maren",
                "container_id": "harbor_wharf",
                "scale_frame_id": "building",
                "coords": [-0.35, 0.45, 3.0],
                "valid_from": 3.0,
                "valid_to": 6.5,
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_maren_2",
                "entity_id": "det_maren",
                "container_id": "warehouse_vault_room",
                "scale_frame_id": "room",
                "coords": [4.2, 0.45, -1.6],
                "valid_from": 6.5,
                "valid_to": 10.0,
            },
        },
        {
            "command_type": "set_state",
            "payload": {
                "state_id": "st_maren_0",
                "entity_id": "det_maren",
                "machine_id": "alertness",
                "value": "suspicious",
                "valid_from": 0.0,
                "valid_to": 10.0,
            },
        },
        # Unanchored suspect who enters physical space only at t=5.0!
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "suspect_corvin",
                "name": "Corvin Hale",
                "entity_type": "suspect",
                "focus_tier": "major",
                "observer_class": "civilian",
                "tags": ["suspect", "late_entry"],
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_corvin_agency",
                "entity_id": "suspect_corvin",
                "capability_type": "Agency",
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_corvin",
                "entity_id": "suspect_corvin",
                "visual_mode": "parametric",
                "shape": "prism",
                "color": "#b84539",
                "opacity": 0.94,
                "scale": [0.9, 1.2, 0.9],
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_corvin_enter",
                "entity_id": "suspect_corvin",
                "container_id": "warehouse_vault_room",
                "scale_frame_id": "room",
                "coords": [5.0, 0.45, -2.0],
                "valid_from": 5.0,
                "valid_to": 10.0,
                "precision": "exact",
            },
        },
        {
            "command_type": "set_state",
            "payload": {
                "state_id": "st_corvin_0",
                "entity_id": "suspect_corvin",
                "machine_id": "alertness",
                "value": "evasive",
                "valid_from": 5.0,
                "valid_to": 10.0,
            },
        },
        # Coarse fuzzy-anchored vessel in the harbor mist
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "smuggler_skiff",
                "name": "Mist-Bound Skiff",
                "entity_type": "clue",
                "focus_tier": "standard",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_skiff_coarse",
                "entity_id": "smuggler_skiff",
                "coords": [2.2, 0.2, 5.2],
                "precision": "coarse",
                "coarse_radius": 2.1,
                "valid_from": 0.0,
                "valid_to": 8.0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_skiff",
                "entity_id": "smuggler_skiff",
                "visual_mode": "parametric",
                "shape": "cylinder",
                "color": "#647a94",
                "opacity": 0.72,
                "scale": [1.1, 0.5, 1.1],
            },
        },
        # Two local witnesses generating Rashomon Belnap4 conflict
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "wit_dockhand",
                "name": "Dockhand Toma",
                "entity_type": "witness",
                "observer_class": "civilian",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_toma",
                "entity_id": "wit_dockhand",
                "container_id": "harbor_wharf",
                "scale_frame_id": "building",
                "coords": [0.7, 0.45, 3.3],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_toma",
                "entity_id": "wit_dockhand",
                "shape": "sphere",
                "color": "#4f8d72",
                "scale": [0.75, 0.75, 0.75],
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "wit_innkeeper",
                "name": "Innkeeper Brell",
                "entity_type": "witness",
                "observer_class": "civilian",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_brell",
                "entity_id": "wit_innkeeper",
                "container_id": "inn_parlor",
                "scale_frame_id": "room",
                "coords": [-4.8, 0.45, -2.6],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_brell",
                "entity_id": "wit_innkeeper",
                "shape": "sphere",
                "color": "#c9963e",
                "scale": [0.75, 0.75, 0.75],
            },
        },
        # Physical clue transferring into Maren's inventory at t=4.0
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "brass_ledger",
                "name": "Waterlogged Customs Ledger",
                "entity_type": "clue",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_ledger_0",
                "entity_id": "brass_ledger",
                "container_id": "harbor_wharf",
                "scale_frame_id": "building",
                "coords": [0.1, 0.35, 2.8],
                "valid_from": 0.0,
                "valid_to": 4.0,
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_ledger_1",
                "entity_id": "brass_ledger",
                "container_id": "det_maren",
                "scale_frame_id": "room",
                "coords": [-0.15, 0.65, 3.0],
                "valid_from": 4.0,
                "valid_to": 10.0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_ledger",
                "entity_id": "brass_ledger",
                "shape": "box",
                "color": "#d6a438",
                "scale": [0.45, 0.3, 0.55],
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_custody_ledger",
                "contract_id": "custody",
                "source_id": "det_maren",
                "target_id": "brass_ledger",
                "projection": "custody",
                "valid_from": 4.0,
                "valid_to": 10.0,
            },
        },
        # Rashomon Belnap4 conflicting witness claims about Corvin's alibi
        {
            "command_type": "add_claim",
            "payload": {
                "claim_id": "cl_alibi_wharf",
                "subject_id": "suspect_corvin",
                "predicate": "at_wharf_before_midnight",
                "value": True,
                "source_id": "wit_dockhand",
                "truth_value": "true",
                "reliability": 0.85,
                "occurred_at": 1.5,
                "received_at_by_observer": {"det_maren": 3.2},
                "valid_from": 1.5,
            },
        },
        {
            "command_type": "add_claim",
            "payload": {
                "claim_id": "cl_alibi_contradiction",
                "subject_id": "suspect_corvin",
                "predicate": "at_wharf_before_midnight",
                "value": False,
                "source_id": "wit_innkeeper",
                "truth_value": "false",
                "modality": "paraconsistent_both",
                "reliability": 0.8,
                "occurred_at": 1.5,
                "received_at_by_observer": {"det_maren": 2.0},
                "valid_from": 1.5,
            },
        },
        # Delayed courier telegraph: occurred at t=2.0, Maren ONLY receives it at t=6.5!
        {
            "command_type": "add_claim",
            "payload": {
                "claim_id": "cl_delayed_telegraph",
                "subject_id": "suspect_corvin",
                "predicate": "forged_customs_seal",
                "value": "confirmed_match_88B",
                "source_id": "clocktower_lane",
                "truth_value": "true",
                "reliability": 0.95,
                "occurred_at": 2.0,
                "received_at_by_observer": {"det_maren": 6.5},
                "valid_from": 2.0,
            },
        },
        {
            "command_type": "add_stance",
            "payload": {
                "stance_id": "sta_maren_corvin",
                "observer_id": "det_maren",
                "target_id": "suspect_corvin",
                "stance": "suspend",
                "summary": "Awaiting telegraph confirmation to reconcile dockhand vs innkeeper alibi.",
                "valid_from": 3.0,
                "valid_to": 6.5,
            },
        },
        # Events
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_ledger_found",
                "label": "Waterlogged Ledger Pulled from Pilings",
                "description": "Maren recovers the brass-bound customs ledger beneath the wharf steps.",
                "scope_entity_id": "harbor_wharf",
                "participant_ids": ["det_maren", "wit_dockhand", "brass_ledger"],
                "occurred_at": 4.0,
                "occurred_end": 4.8,
                "order_key": 2.0,
            },
        },
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_warehouse_breach",
                "label": "Saltwright Lock Tampered",
                "description": "Corvin Hale slips into the Saltwright Warehouse as fog thickens.",
                "scope_entity_id": "salt_warehouse",
                "participant_ids": ["suspect_corvin"],
                "occurred_at": 5.0,
                "occurred_end": 6.2,
                "order_key": 3.0,
            },
        },
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_telegraph_delivery",
                "label": "Delayed Cipher Telegraph Arrives",
                "description": "Courier reaches Maren at the warehouse gate with seal verification.",
                "scope_entity_id": "salt_warehouse",
                "participant_ids": ["det_maren", "suspect_corvin"],
                "occurred_at": 6.5,
                "occurred_end": 8.0,
                "order_key": 4.0,
            },
        },
        # OrderStructure & Chapter
        {
            "command_type": "set_order_structure",
            "payload": {
                "order_id": "ord_brinehollow",
                "kind": "discrete",
                "items": [
                    {"id": "beat_1", "order_key": 1.0, "label": "Inn Inquiry", "world_time": 1.0, "chapter_id": "ch_01_fog_wharf"},
                    {"id": "beat_2", "order_key": 2.0, "label": "Wharf Recovery", "world_time": 4.0, "chapter_id": "ch_01_fog_wharf"},
                    {"id": "beat_3", "order_key": 3.0, "label": "Warehouse Entry", "world_time": 5.5, "chapter_id": "ch_02_salt_lock"},
                    {"id": "beat_4", "order_key": 4.0, "label": "Telegraph Confrontation", "world_time": 7.0, "chapter_id": "ch_02_salt_lock"},
                ],
            },
        },
        {
            "command_type": "upsert_chapter",
            "payload": {
                "chapter_id": "ch_01_fog_wharf",
                "title": "Chapter 1: Fog Along the Pilings",
                "summary": "Inspector Maren Voss compares two clashing alibis and recovers the ledger.",
                "order_key": 1.0,
                "world_time": 4.0,
                "entity_ids": ["det_maren", "wit_dockhand", "wit_innkeeper", "brass_ledger"],
                "event_ids": ["ev_ledger_found"],
            },
        },
        {
            "command_type": "upsert_chapter",
            "payload": {
                "chapter_id": "ch_02_salt_lock",
                "title": "Chapter 2: The Tampered Salt Lock",
                "summary": "With the delayed telegraph finally in hand, Maren confronts Corvin at the warehouse.",
                "order_key": 2.0,
                "world_time": 7.0,
                "entity_ids": ["det_maren", "suspect_corvin", "salt_warehouse"],
                "event_ids": ["ev_warehouse_breach", "ev_telegraph_delivery"],
            },
        },
    ]

    res = sdk.commit(sid, commands)
    if not res.get("committed"):
        raise RuntimeError(f"Failed to build {sid}: {res.get('diagnostics')}")
    return sid
