"""Example 3: Unbounded Micro-to-Cosmic Scale Ladder & Live Fractal Recursion.

Demonstrates:
- Multi-domain floating-origin `ScaleFrame` ladder across 26+ orders of magnitude
  (star system -> planet -> living-interior vessel -> cellular colony -> quantum foam).
- Nested drill-down containers (`is_living_interior=True`).
- Procedural `/render_plugins/quantum_foam.js` visualization.
- `SymbolicCollection(kind="fractal_recursion")` with `sparse_overrides` for live
  interactive **Unfold Fractal** (`coinductive_streaming`).
"""

from __future__ import annotations

from world_sandbox.api.sdk import WorldSandboxSDK


def build_micro_to_cosmic(sdk: WorldSandboxSDK) -> str:
    sid = "micro_to_cosmic"
    sdk.create_sandbox(
        sid,
        title="Nested Scales: Star System to Quantum Foam",
        description=(
            "Unbounded floating-origin ScaleFrame ladder spanning star system, ocean world, "
            "living-interior biological host, cellular chamber, quantum foam, and an unfoldable "
            "recursive micro-cosmos fractal."
        ),
        exist_ok=True,
    )

    commands = [
        {
            "command_type": "register_entity_type",
            "payload": {"key": "stellar_system", "spec": {"label": "Stellar System"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "living_host", "spec": {"label": "Living Interior Host"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "cellular_colony", "spec": {"label": "Cellular Colony"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "quantum_domain", "spec": {"label": "Quantum Foam Region"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "fractal_cosmos", "spec": {"label": "Recursive Micro-Cosmos"}},
        },
        {
            "command_type": "register_scale_ladder",
            "payload": {
                "key": "cosmic_to_planck",
                "spec": {
                    "orders": [12, 7, 1, -5, -15, -21],
                    "floating_origin_enabled": True,
                    "frames": {
                        "sf_star_system": {"label": "Helio Basin (AU)", "unit_label": "AU", "scale_order": 12},
                        "sf_planet": {"label": "Pelagic World (km)", "unit_label": "km", "scale_order": 7},
                        "sf_living_vessel": {"label": "Leviathan Living Interior (m)", "unit_label": "m", "scale_order": 1},
                        "sf_cellular": {"label": "Vascular Cellular Colony (um)", "unit_label": "um", "scale_order": -5},
                        "sf_quantum": {"label": "Quantum Foam Lattice (fm)", "unit_label": "fm", "scale_order": -15},
                        "sf_fractal_micro": {"label": "Recursive Micro-Cosmos (sub-fm)", "unit_label": "sub-fm", "scale_order": -21},
                    },
                },
            },
        },
        # Unbounded floating-origin ScaleFrame ladder
        {
            "command_type": "add_scale_frame",
            "payload": {
                "frame_id": "sf_star_system",
                "domain_id": "stellar",
                "label": "Helio Basin (AU)",
                "scale_order": 12,
                "unit_label": "AU",
                "meters_equivalent": 1.496e11,
                "floating_origin": [0.0, 0.0, 0.0],
            },
        },
        {
            "command_type": "add_scale_frame",
            "payload": {
                "frame_id": "sf_planet",
                "domain_id": "planetary",
                "label": "Pelagic World (km)",
                "parent_frame_id": "sf_star_system",
                "scale_order": 7,
                "unit_label": "km",
                "meters_equivalent": 1.0e3,
                "floating_origin": [1.0, 0.0, 0.0],
            },
        },
        {
            "command_type": "add_scale_frame",
            "payload": {
                "frame_id": "sf_living_vessel",
                "domain_id": "organism",
                "label": "Leviathan Living Interior (m)",
                "parent_frame_id": "sf_planet",
                "scale_order": 1,
                "unit_label": "m",
                "meters_equivalent": 1.0,
                "floating_origin": [0.0, 0.0, 0.0],
            },
        },
        {
            "command_type": "add_scale_frame",
            "payload": {
                "frame_id": "sf_cellular",
                "domain_id": "cellular",
                "label": "Vascular Cellular Colony (um)",
                "parent_frame_id": "sf_living_vessel",
                "scale_order": -5,
                "unit_label": "um",
                "meters_equivalent": 1.0e-6,
            },
        },
        {
            "command_type": "add_scale_frame",
            "payload": {
                "frame_id": "sf_quantum",
                "domain_id": "quantum",
                "label": "Quantum Foam Lattice (fm)",
                "parent_frame_id": "sf_cellular",
                "scale_order": -15,
                "unit_label": "fm",
                "meters_equivalent": 1.0e-15,
            },
        },
        {
            "command_type": "add_scale_frame",
            "payload": {
                "frame_id": "sf_fractal_micro",
                "domain_id": "quantum",
                "label": "Recursive Micro-Cosmos (sub-fm)",
                "parent_frame_id": "sf_quantum",
                "scale_order": -21,
                "unit_label": "sub-fm",
                "meters_equivalent": 1.0e-21,
            },
        },
        # Unbounded physical manifold
        {
            "command_type": "add_manifold",
            "payload": {
                "manifold_id": "mf_scale_ladder",
                "domain_id": "stellar",
                "label": "Unbounded Multi-Scale Continuum",
                "topology_mode": "physical",
                "dimensions": 3,
                "bounded": False,
            },
        },
        # Nested containers: Star System -> Planet -> Living Vessel -> Cellular Colony -> Quantum Foam -> Fractal Micro-Cosmos
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "helio_basin",
                "name": "Helio Basin Star System",
                "entity_type": "stellar_system",
                "domain_id": "stellar",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_helio_cont",
                "entity_id": "helio_basin",
                "capability_type": "Container",
                "config": {"bounded": False},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_helio",
                "entity_id": "helio_basin",
                "domain_id": "stellar",
                "scale_frame_id": "sf_star_system",
                "coords": [-6.5, 0.0, 0.0],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_helio",
                "entity_id": "helio_basin",
                "shape": "ring",
                "color": "#d49b38",
                "opacity": 0.42,
                "scale": [1.8, 0.9, 1.8],
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "pelagic_world",
                "name": "Thalassa Ocean World",
                "entity_type": "stellar_system",
                "domain_id": "planetary",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_pelagic_cont",
                "entity_id": "pelagic_world",
                "capability_type": "Container",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_pelagic",
                "entity_id": "pelagic_world",
                "container_id": "helio_basin",
                "domain_id": "planetary",
                "scale_frame_id": "sf_planet",
                "coords": [-3.0, 0.4, 0.0],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_pelagic_world",
                "entity_id": "pelagic_world",
                "shape": "sphere",
                "color": "#327fa3",
                "opacity": 0.4,
                "scale": [1.4, 1.4, 1.4],
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "leviathan_host",
                "name": "Abyssal Leviathan Heart-Vessel",
                "entity_type": "living_host",
                "domain_id": "organism",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_lev_cont",
                "entity_id": "leviathan_host",
                "capability_type": "Container",
                "config": {"is_living_interior": True, "bounded": True},
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_lev_agency",
                "entity_id": "leviathan_host",
                "capability_type": "Agency",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_lev",
                "entity_id": "leviathan_host",
                "container_id": "pelagic_world",
                "domain_id": "organism",
                "scale_frame_id": "sf_living_vessel",
                "coords": [0.2, 0.6, 0.0],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_lev",
                "entity_id": "leviathan_host",
                "shape": "torus",
                "color": "#b84f5c",
                "opacity": 0.55,
                "scale": [1.3, 1.1, 1.3],
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "vascular_chamber",
                "name": "Symbiotic Cellular Colony",
                "entity_type": "cellular_colony",
                "domain_id": "cellular",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_cell_cont",
                "entity_id": "vascular_chamber",
                "capability_type": "Container",
                "config": {"is_living_interior": True},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_cell",
                "entity_id": "vascular_chamber",
                "container_id": "leviathan_host",
                "domain_id": "cellular",
                "scale_frame_id": "sf_cellular",
                "coords": [3.2, 0.8, 0.0],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_cell",
                "entity_id": "vascular_chamber",
                "shape": "octahedron",
                "color": "#4f9b74",
                "opacity": 0.45,
                "scale": [1.2, 1.2, 1.2],
            },
        },
        # Quantum foam rendered via /render_plugins/quantum_foam.js
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "planck_foam_sea",
                "name": "Quantum Foam Sea",
                "entity_type": "quantum_domain",
                "domain_id": "quantum",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_foam_cont",
                "entity_id": "planck_foam_sea",
                "capability_type": "Container",
                "config": {"bounded": False},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_foam",
                "entity_id": "planck_foam_sea",
                "container_id": "vascular_chamber",
                "domain_id": "quantum",
                "scale_frame_id": "sf_quantum",
                "coords": [6.4, 1.1, -1.2],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_foam",
                "entity_id": "planck_foam_sea",
                "visual_mode": "procedural_plugin",
                "plugin_url": "/render_plugins/quantum_foam.js",
                "color": "#36b5c9",
                "opacity": 0.72,
                "scale": [1.8, 1.8, 1.8],
                "state_params": {"fluctuation": 1.25},
            },
        },
        # Nested fractal micro-cosmos bound to SymbolicCollection(kind="fractal_recursion")
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "recursive_micro_cosmos",
                "name": "Nested Fractal Micro-Cosmos",
                "entity_type": "fractal_cosmos",
                "domain_id": "quantum",
                "focus_tier": "protagonist",
                "attrs": {"fractal_generator_id": "micro_cosmos_fractal"},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_fractal",
                "entity_id": "recursive_micro_cosmos",
                "container_id": "planck_foam_sea",
                "domain_id": "quantum",
                "scale_frame_id": "sf_fractal_micro",
                "coords": [6.4, 1.4, 2.4],
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_fractal",
                "entity_id": "recursive_micro_cosmos",
                "visual_mode": "procedural_plugin",
                "plugin_url": "/render_plugins/vortex_fractal.js",
                "color": "#6f58b8",
                "scale": [1.5, 1.5, 1.5],
                "state_params": {"scale_ratio": 0.54, "spin": 1.1},
            },
        },
        {
            "command_type": "add_symbolic_collection",
            "payload": {
                "collection_id": "micro_cosmos_fractal",
                "label": "Micro-Cosmos Recursive Lattice",
                "kind": "fractal_recursion",
                "cardinality": "infinite",
                "domain_id": "quantum",
                "parent_id": "recursive_micro_cosmos",
                "member_template": {"entity_type": "fractal_cosmos", "scale_self_similar": True},
                "generator_spec": {
                    "branching_factor": 3,
                    "scale_ratio": 0.48,
                    "radial_spread": 2.1,
                    "label_prefix": "Sub-Cosmos",
                    "max_preview_depth": 5,
                },
                "sparse_overrides": {
                    "0": {"label": "Resonant Seed [0]", "phase": "locked"},
                    "0/1": {
                        "label": "Micro-Biosphere Pocket [0/1]",
                        "scale": 0.36,
                        "biosphere_active": True,
                    },
                    "1/2": {"label": "Hollow Singularity Shell [1/2]", "stable": False},
                },
            },
        },
        # Scale-diving probe descending across frames over t=0..10
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "probe_siren",
                "name": "Scale-Dive Probe Siren-9",
                "entity_type": "generic",
                "focus_tier": "major",
                "observer_class": "probe",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_probe_agency",
                "entity_id": "probe_siren",
                "capability_type": "Agency",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_probe_0",
                "entity_id": "probe_siren",
                "container_id": "helio_basin",
                "scale_frame_id": "sf_star_system",
                "coords": [-6.2, 1.2, 0.4],
                "valid_from": 0.0,
                "valid_to": 2.5,
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_probe_1",
                "entity_id": "probe_siren",
                "container_id": "leviathan_host",
                "scale_frame_id": "sf_living_vessel",
                "coords": [0.2, 1.4, 0.5],
                "valid_from": 2.5,
                "valid_to": 6.0,
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_probe_2",
                "entity_id": "probe_siren",
                "container_id": "planck_foam_sea",
                "scale_frame_id": "sf_quantum",
                "coords": [6.4, 1.9, -0.8],
                "valid_from": 6.0,
                "valid_to": 10.0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_probe",
                "entity_id": "probe_siren",
                "shape": "sphere",
                "color": "#e07b39",
                "scale": [0.65, 0.65, 0.65],
            },
        },
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_planck_breach",
                "label": "Floating-Origin Rebase into Quantum Foam",
                "scope_entity_id": "planck_foam_sea",
                "participant_ids": ["probe_siren", "planck_foam_sea", "recursive_micro_cosmos"],
                "occurred_at": 6.0,
                "occurred_end": 9.0,
            },
        },
    ]

    res = sdk.commit(sid, commands)
    if not res.get("committed"):
        raise RuntimeError(f"Failed to build {sid}: {res.get('diagnostics')}")
    return sid
