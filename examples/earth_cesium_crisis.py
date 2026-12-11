"""Example 2: Planetary Crisis with Opt-In Cesium Earth Backdrop & Fracturing Body.

Demonstrates:
- Explicit opt-in `/optional_backdrops/cesium_earth/backdrop.js` via ManifoldSpec.backdrop_spec.
- Procedural `/render_plugins/fractured_body.js` morphing `state_params.fracture` smoothly
  0.0 (t=0..4) -> 0.55 (t=4..7) -> 1.0 (t=7..10) and restoring cleanly when scrubbed back.
- Distributed faction territories (`Distributed` capability + `controls` edges).
- Divergent relic physical location vs legal ownership/custody provenance.
- Transit courier arc (`precision="transit"`) + deep borehole for backdrop X-Ray cutaway.
"""

from __future__ import annotations

from world_sandbox.api.sdk import WorldSandboxSDK


def build_earth_cesium_crisis(sdk: WorldSandboxSDK) -> str:
    sid = "earth_cesium_crisis"
    sdk.create_sandbox(
        sid,
        title="Orbital Fracture Crisis (Opt-In Globe)",
        description=(
            "Planetary crisis over an opt-in procedural Earth backdrop featuring a smoothly "
            "fracturing tectonic core, competing distributed factions, divergent relic provenance, "
            "and an active orbital courier transit arc."
        ),
        exist_ok=True,
    )

    commands = [
        {
            "command_type": "register_entity_type",
            "payload": {"key": "crisis_body", "spec": {"label": "Dynamic Fracture Body"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "station", "spec": {"label": "Regional Command Station"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "faction", "spec": {"label": "Distributed Geopolitical Faction"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "courier", "spec": {"label": "Transit Courier"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "relic", "spec": {"label": "Contested Stabilizer Core"}},
        },
        {
            "command_type": "register_state_machine",
            "payload": {
                "key": "crust_integrity",
                "spec": {"states": ["intact", "fissuring", "shattered"]},
            },
        },
        {
            "command_type": "register_scale_ladder",
            "payload": {
                "key": "planetary_crisis_scales",
                "spec": {
                    "frames": {
                        "sf_orbital": {"label": "Low Earth Orbit", "unit_label": "km", "scale_order": 5},
                        "sf_station": {"label": "Regional Command Station", "unit_label": "m", "scale_order": 2},
                        "sf_subsurface": {"label": "Deep Mantle Borehole", "unit_label": "km", "scale_order": 3},
                    }
                },
            },
        },
        {
            "command_type": "add_scale_frame",
            "payload": {
                "frame_id": "sf_orbital",
                "domain_id": "default",
                "label": "Low Orbit & Planetary",
                "scale_order": 5,
                "unit_label": "km",
                "meters_equivalent": 1000.0,
            },
        },
        {
            "command_type": "add_scale_frame",
            "payload": {
                "frame_id": "sf_station",
                "domain_id": "default",
                "label": "Regional Command Station",
                "parent_frame_id": "sf_orbital",
                "scale_order": 2,
                "unit_label": "m",
                "meters_equivalent": 1.0,
            },
        },
        {
            "command_type": "add_scale_frame",
            "payload": {
                "frame_id": "sf_subsurface",
                "domain_id": "default",
                "label": "Deep Crust Borehole",
                "parent_frame_id": "sf_station",
                "scale_order": 3,
                "unit_label": "km",
                "meters_equivalent": 1000.0,
            },
        },
        # Opt-in Zone B Cesium Earth real CesiumJS 1.148.1 globe backdrop
        {
            "command_type": "add_manifold",
            "payload": {
                "manifold_id": "mf_planetary_surface",
                "domain_id": "default",
                "label": "Planetary Surface & Low Orbit",
                "topology_mode": "physical",
                "dimensions": 3,
                "bounded": True,
                "backdrop_spec": {
                    "provider_id": "cesium_earth",
                    "renderer_url": "/optional_backdrops/cesium_earth/backdrop.js",
                    "params": {
                        "radius": 8.5,
                        "auto_rotate": True,
                        "offline_fallback": True,
                        "xray_supported": True,
                        "enable_cesium_js": True,
                        "default_imagery": "osm",
                        "initial_camera": {
                            "lat": 24.0,
                            "lon": 18.0,
                            "height_m": 17500000,
                        },
                        "sites": [
                            {"entity_id": "alpine_vault", "name": "Alpine Seismic Vault", "lat": 46.55, "lon": 7.98, "alt_m": 2400},
                            {"entity_id": "polar_relay", "name": "Polar Telemetry Relay", "lat": 78.22, "lon": 15.63, "alt_m": 450},
                            {"entity_id": "equatorial_array", "name": "Equatorial Anchor Array", "lat": 0.18, "lon": -78.47, "alt_m": 2850},
                            {"entity_id": "pelagic_rig", "name": "Pelagic Stabilizer Rig", "lat": 15.2, "lon": 138.4, "alt_m": 25},
                            {"entity_id": "mantle_borehole", "name": "Deep Mantle Sensor Borehole", "lat": 35.68, "lon": 139.69, "alt_m": -4200},
                            {"entity_id": "tectonic_anomaly_body", "name": "Orbital Tectonic Shard", "lat": 24.0, "lon": 18.0, "alt_m": 420000},
                        ],
                    },
                },
            },
        },
        # Central fracturing body using Zone B /render_plugins/fractured_body.js
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "tectonic_anomaly_body",
                "name": "Orbital Tectonic Shard",
                "entity_type": "crisis_body",
                "focus_tier": "protagonist",
                "attrs": {
                    "geo": {"lat": 24.0, "lon": 18.0, "alt_m": 420000},
                },
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_fracture_body",
                "entity_id": "tectonic_anomaly_body",
                "scale_frame_id": "sf_orbital",
                "coords": [0.0, 2.4, 0.0],
                "stratum": 0,
                "precision": "exact",
            },
        },
        {
            "command_type": "set_state",
            "payload": {
                "state_id": "st_crust_0",
                "entity_id": "tectonic_anomaly_body",
                "machine_id": "crust_integrity",
                "value": "intact",
                "valid_from": 0.0,
                "valid_to": 4.0,
            },
        },
        {
            "command_type": "set_state",
            "payload": {
                "state_id": "st_crust_1",
                "entity_id": "tectonic_anomaly_body",
                "machine_id": "crust_integrity",
                "value": "fissuring",
                "valid_from": 4.0,
                "valid_to": 7.0,
            },
        },
        {
            "command_type": "set_state",
            "payload": {
                "state_id": "st_crust_2",
                "entity_id": "tectonic_anomaly_body",
                "machine_id": "crust_integrity",
                "value": "shattered",
                "valid_from": 7.0,
                "valid_to": 10.0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_fracture_0",
                "entity_id": "tectonic_anomaly_body",
                "visual_mode": "procedural_plugin",
                "plugin_url": "/render_plugins/fractured_body.js",
                "color": "#3d7a96",
                "scale": [2.2, 2.2, 2.2],
                "state_params": {"fracture": 0.0},
                "valid_from": 0.0,
                "valid_to": 4.0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_fracture_1",
                "entity_id": "tectonic_anomaly_body",
                "visual_mode": "procedural_plugin",
                "plugin_url": "/render_plugins/fractured_body.js",
                "color": "#3d7a96",
                "scale": [2.2, 2.2, 2.2],
                "state_params": {"fracture": 0.55},
                "valid_from": 4.0,
                "valid_to": 7.0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_fracture_2",
                "entity_id": "tectonic_anomaly_body",
                "visual_mode": "procedural_plugin",
                "plugin_url": "/render_plugins/fractured_body.js",
                "color": "#3d7a96",
                "scale": [2.2, 2.2, 2.2],
                "state_params": {"fracture": 1.0},
                "valid_from": 7.0,
                "valid_to": 10.0,
            },
        },
        # Regional command stations (Containers) with real WGS84 geo metadata for CesiumJS pins
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "alpine_vault",
                "name": "Alpine Seismic Vault",
                "entity_type": "station",
                "focus_tier": "major",
                "attrs": {
                    "geo": {"lat": 46.55, "lon": 7.98, "alt_m": 2400},
                },
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_alpine_cont",
                "entity_id": "alpine_vault",
                "capability_type": "Container",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_alpine",
                "entity_id": "alpine_vault",
                "scale_frame_id": "sf_station",
                "coords": [-5.2, 0.8, -3.2],
                "stratum": 0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_alpine",
                "entity_id": "alpine_vault",
                "shape": "box",
                "color": "#2f7889",
                "opacity": 0.3,
                "scale": [1.2, 0.9, 1.2],
                "state_params": {"geo": {"lat": 46.55, "lon": 7.98, "alt_m": 2400}},
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "polar_relay",
                "name": "Polar Telemetry Relay",
                "entity_type": "station",
                "focus_tier": "major",
                "attrs": {
                    "geo": {"lat": 78.22, "lon": 15.63, "alt_m": 450},
                },
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_polar_cont",
                "entity_id": "polar_relay",
                "capability_type": "Container",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_polar",
                "entity_id": "polar_relay",
                "scale_frame_id": "sf_station",
                "coords": [-4.2, 1.1, 3.8],
                "stratum": 0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_polar",
                "entity_id": "polar_relay",
                "shape": "cylinder",
                "color": "#2f7889",
                "opacity": 0.3,
                "scale": [1.1, 1.0, 1.1],
                "state_params": {"geo": {"lat": 78.22, "lon": 15.63, "alt_m": 450}},
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "equatorial_array",
                "name": "Equatorial Anchor Array",
                "entity_type": "station",
                "focus_tier": "major",
                "attrs": {
                    "geo": {"lat": 0.18, "lon": -78.47, "alt_m": 2850},
                },
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_eq_cont",
                "entity_id": "equatorial_array",
                "capability_type": "Container",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_eq",
                "entity_id": "equatorial_array",
                "scale_frame_id": "sf_station",
                "coords": [5.2, 0.8, -2.6],
                "stratum": 0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_eq",
                "entity_id": "equatorial_array",
                "shape": "box",
                "color": "#b86b2d",
                "opacity": 0.3,
                "scale": [1.2, 0.9, 1.2],
                "state_params": {"geo": {"lat": 0.18, "lon": -78.47, "alt_m": 2850}},
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "pelagic_rig",
                "name": "Pelagic Stabilizer Rig",
                "entity_type": "station",
                "focus_tier": "major",
                "attrs": {
                    "geo": {"lat": 15.2, "lon": 138.4, "alt_m": 25},
                },
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_rig_cont",
                "entity_id": "pelagic_rig",
                "capability_type": "Container",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_rig",
                "entity_id": "pelagic_rig",
                "scale_frame_id": "sf_station",
                "coords": [4.6, 0.6, 3.6],
                "stratum": 0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_rig",
                "entity_id": "pelagic_rig",
                "shape": "prism",
                "color": "#b86b2d",
                "opacity": 0.3,
                "scale": [1.1, 1.0, 1.1],
                "state_params": {"geo": {"lat": 15.2, "lon": 138.4, "alt_m": 25}},
            },
        },
        # Sub-crustal borehole for X-Ray globe cutaway inspection
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "mantle_borehole",
                "name": "Deep Mantle Sensor Borehole",
                "entity_type": "station",
                "attrs": {
                    "geo": {"lat": 35.68, "lon": 139.69, "alt_m": -4200},
                },
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_borehole",
                "entity_id": "mantle_borehole",
                "scale_frame_id": "sf_subsurface",
                "coords": [0.0, -3.2, 0.0],
                "stratum": -1,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_borehole",
                "entity_id": "mantle_borehole",
                "shape": "octahedron",
                "color": "#e07a34",
                "scale": [0.9, 0.9, 0.9],
                "state_params": {"geo": {"lat": 35.68, "lon": 139.69, "alt_m": -4200}},
            },
        },
        # Distributed Factions (controlled_spaces + controls edges)
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "faction_meridian",
                "name": "Meridian Accord",
                "entity_type": "faction",
                "focus_tier": "major",
                "observer_class": "directorate",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_meridian_dist",
                "entity_id": "faction_meridian",
                "capability_type": "Distributed",
                "config": {
                    "controlled_spaces": ["alpine_vault", "polar_relay"],
                    "member_ids": ["courier_kestrel"],
                },
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_meridian_agency",
                "entity_id": "faction_meridian",
                "capability_type": "Agency",
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_meridian",
                "entity_id": "faction_meridian",
                "shape": "ring",
                "color": "#1e6e7a",
                "scale": [0.9, 0.9, 0.9],
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_ctrl_alpine",
                "contract_id": "controls",
                "source_id": "faction_meridian",
                "target_id": "alpine_vault",
                "projection": "controls",
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_ctrl_polar",
                "contract_id": "controls",
                "source_id": "faction_meridian",
                "target_id": "polar_relay",
                "projection": "controls",
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "faction_pelagic",
                "name": "Pelagic Directorate",
                "entity_type": "faction",
                "focus_tier": "major",
                "observer_class": "directorate",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_pelagic_dist",
                "entity_id": "faction_pelagic",
                "capability_type": "Distributed",
                "config": {
                    "controlled_spaces": ["equatorial_array", "pelagic_rig"],
                    "member_ids": [],
                },
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_pelagic_agency",
                "entity_id": "faction_pelagic",
                "capability_type": "Agency",
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_pelagic",
                "entity_id": "faction_pelagic",
                "shape": "ring",
                "color": "#c96a2b",
                "scale": [0.9, 0.9, 0.9],
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_ctrl_eq",
                "contract_id": "controls",
                "source_id": "faction_pelagic",
                "target_id": "equatorial_array",
                "projection": "controls",
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_ctrl_rig",
                "contract_id": "controls",
                "source_id": "faction_pelagic",
                "target_id": "pelagic_rig",
                "projection": "controls",
            },
        },
        # Transit courier carrying telemetry across stations
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "courier_kestrel",
                "name": "Courier Vessel Kestrel-4",
                "entity_type": "courier",
                "focus_tier": "major",
                "observer_class": "pilot",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_kestrel_agency",
                "entity_id": "courier_kestrel",
                "capability_type": "Agency",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_kestrel_0",
                "entity_id": "courier_kestrel",
                "container_id": "alpine_vault",
                "coords": [-5.0, 1.3, -3.0],
                "precision": "exact",
                "valid_from": 0.0,
                "valid_to": 2.5,
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_kestrel_transit",
                "entity_id": "courier_kestrel",
                "coords": [0.0, 2.8, -2.9],
                "precision": "transit",
                "transit_from": "alpine_vault",
                "transit_to": "equatorial_array",
                "transit_progress": 0.5,
                "valid_from": 2.5,
                "valid_to": 6.0,
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_kestrel_2",
                "entity_id": "courier_kestrel",
                "container_id": "polar_relay",
                "coords": [-4.0, 1.6, 3.6],
                "precision": "exact",
                "valid_from": 6.0,
                "valid_to": 10.0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_kestrel",
                "entity_id": "courier_kestrel",
                "shape": "prism",
                "color": "#2ea3b8",
                "scale": [0.75, 0.75, 1.1],
            },
        },
        # Contested relic: physical location diverges from legal ownership!
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "stabilizer_core",
                "name": "Harmonic Stabilizer Core",
                "entity_type": "relic",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_core_0",
                "entity_id": "stabilizer_core",
                "container_id": "alpine_vault",
                "coords": [-5.3, 1.2, -3.4],
                "valid_from": 0.0,
                "valid_to": 3.0,
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_core_1",
                "entity_id": "stabilizer_core",
                "container_id": "equatorial_array",
                "coords": [5.1, 1.2, -2.5],
                "valid_from": 3.0,
                "valid_to": 7.0,
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_core_2",
                "entity_id": "stabilizer_core",
                "container_id": "polar_relay",
                "coords": [-4.3, 1.5, 3.9],
                "valid_from": 7.0,
                "valid_to": 10.0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_core",
                "entity_id": "stabilizer_core",
                "shape": "octahedron",
                "color": "#e3a72f",
                "scale": [0.65, 0.8, 0.65],
            },
        },
        # Legal ownership diverges from physical movement
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_own_core_0",
                "contract_id": "ownership",
                "source_id": "faction_meridian",
                "target_id": "stabilizer_core",
                "projection": "ownership",
                "valid_from": 0.0,
                "valid_to": 5.0,
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_own_core_1",
                "contract_id": "ownership",
                "source_id": "faction_pelagic",
                "target_id": "stabilizer_core",
                "projection": "ownership",
                "valid_from": 5.0,
                "valid_to": 10.0,
            },
        },
        # Events marking fracture progression
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_first_tremor",
                "label": "Primary Crustal Fissure",
                "scope_entity_id": "tectonic_anomaly_body",
                "participant_ids": ["tectonic_anomaly_body", "alpine_vault"],
                "occurred_at": 4.0,
                "occurred_end": 5.0,
            },
        },
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_full_shatter",
                "label": "Total Crustal Separation",
                "scope_entity_id": "tectonic_anomaly_body",
                "participant_ids": ["tectonic_anomaly_body", "polar_relay", "stabilizer_core"],
                "occurred_at": 7.0,
                "occurred_end": 9.5,
            },
        },
    ]

    res = sdk.commit(sid, commands)
    if not res.get("committed"):
        raise RuntimeError(f"Failed to build {sid}: {res.get('diagnostics')}")
    return sid
