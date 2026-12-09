"""Unit tests for generalized medium path integration, 5-operator phase fields, rigidity cascade, and W-coherence."""

from __future__ import annotations

from world_sandbox.kernel.epistemics import EpistemicFrameGate, evaluate_epistemic_frame_access
from world_sandbox.kernel.grounding import evaluate_grounding_and_contagion
from world_sandbox.kernel.laws import LawScopeBinding, evaluate_law_cascade
from world_sandbox.kernel.temporal import (
    CalendarProjection,
    KNOWN_PHASE_OPERATORS,
    TemporalRegime,
    build_temporal_field_projection,
    evaluate_phase_field_point,
    integrate_coupled_transit,
)


def _sample_five_zone_regime() -> TemporalRegime:
    return TemporalRegime(
        domain_id="planetary_realm",
        regime="coupled_spacetime",
        time_dilation_rate=1.0,
        coupling_rule={
            "field_spec": {
                "enabled": True,
                "coord_mode": "lat_lon",
                "lon_phase_slope": 0.45,
                "ocean_memory_carrier_freq": 36.0,
                "mirror_negative_w": True,
                "default_medium": {
                    "medium_id": "ocean_memory_medium",
                    "dilation_model": "gradient",
                    "base_dilation_rate": 1.0,
                    "gradient_vector": [0.0, 0.004],
                    "memory_entropy_rate": 0.025,
                    "memory_scar_threshold": 1.0,
                    "causal_signal_speed": 10.0,
                    "law_rigidity_sensitivity": 1.5,
                },
                "zones": [
                    {
                        "zone_id": "zone_center",
                        "phase_operator": "linear_present",
                        "center_lat": 12.0,
                        "center_lon": 0.0,
                        "radius_deg": 28.0,
                        "feather_deg": 10.0,
                        "rate_scale": 1.0,
                        "phase_offset": 0.0,
                        "causal_write_policy": "normal",
                        "calendar": {"calendar_id": "cal_center", "epoch_offset": 0.0, "rate_scale": 1.0},
                    },
                    {
                        "zone_id": "zone_west",
                        "phase_operator": "retro_echo",
                        "center_lat": 8.0,
                        "center_lon": -95.0,
                        "radius_deg": 22.0,
                        "feather_deg": 12.0,
                        "rate_scale": 0.35,
                        "phase_offset": -50.0,
                        "boundary_permeability": 0.45,
                        "causal_write_policy": "read_only_echo",
                        "calendar": {"calendar_id": "cal_west", "epoch_offset": -200.0, "cycle_length": 100.0},
                    },
                    {
                        "zone_id": "zone_east",
                        "phase_operator": "prograde_offset",
                        "center_lat": 10.0,
                        "center_lon": 105.0,
                        "radius_deg": 24.0,
                        "feather_deg": 12.0,
                        "rate_scale": 2.0,
                        "phase_offset": 40.0,
                        "boundary_permeability": 0.45,
                        "causal_write_policy": "normal",
                        "calendar": {"calendar_id": "cal_east", "epoch_offset": 120.0, "rate_scale": 1.2},
                    },
                    {
                        "zone_id": "zone_north",
                        "phase_operator": "stasis_asymptote",
                        "center_lat": 72.0,
                        "center_lon": 0.0,
                        "radius_deg": 18.0,
                        "feather_deg": 10.0,
                        "rate_scale": 0.0,
                        "frozen_time": -1000.0,
                        "boundary_permeability": 0.7,
                        "causal_write_policy": "stasis_locked",
                    },
                    {
                        "zone_id": "zone_south",
                        "phase_operator": "non_physical_frame_gated",
                        "center_lat": -62.0,
                        "center_lon": -15.0,
                        "radius_deg": 20.0,
                        "feather_deg": 12.0,
                        "rate_scale": 0.0,
                        "boundary_permeability": 0.5,
                        "causal_write_policy": "frame_mediated",
                        "epistemic_frame_gate": {
                            "required_capabilities": ["collective_memory_frame"],
                            "required_w_range": [0.4, 0.9],
                            "fallback_mode": "schematic_mirage",
                        },
                    },
                ],
            }
        },
    )


def test_five_phase_operators_and_rigidity_bleed() -> None:
    assert len(KNOWN_PHASE_OPERATORS) == 5
    regime = _sample_five_zone_regime()

    center_full = evaluate_phase_field_point(regime, coords=[12.0, 0.0], world_time=100.0, law_rigidity_map={"planetary_realm": 1.0})
    assert center_full["phase_operator"] == "linear_present"
    assert abs(center_full["effective_rate"] - 1.0) < 1e-6

    # Dropping anchor rigidity causes permeable peripheral zones (like north stasis / west retro) to bleed into center
    center_weak = evaluate_phase_field_point(regime, coords=[12.0, 0.0], world_time=100.0, law_rigidity_map={"planetary_realm": 0.25})
    assert center_weak["effective_rate"] != center_full["effective_rate"]

    north = evaluate_phase_field_point(regime, coords=[72.0, 0.0], world_time=500.0)
    assert north["phase_operator"] == "stasis_asymptote"
    assert north["effective_local_time"] == -1000.0
    assert north["causal_write_policy"] == "stasis_locked"

    south = evaluate_phase_field_point(regime, coords=[-62.0, -15.0], world_time=500.0)
    assert south["phase_operator"] == "non_physical_frame_gated"
    assert south["effective_local_time"] is None
    assert south["epistemic_frame_gate"] is not None


def test_path_dependent_ocean_transit_and_memory_scar() -> None:
    regime = _sample_five_zone_regime()
    eastbound = integrate_coupled_transit(
        regime,
        waypoints=[
            {"coords": [12.0, 0.0], "zone_id": "zone_center"},
            {"coords": [10.0, 105.0], "zone_id": "zone_east"},
        ],
        base_world_time=100.0,
        travel_duration=20.0,
        law_rigidity_map={"planetary_realm": 1.0},
    )
    westbound = integrate_coupled_transit(
        regime,
        waypoints=[
            {"coords": [12.0, 0.0], "zone_id": "zone_center"},
            {"coords": [8.0, -95.0], "zone_id": "zone_west"},
        ],
        base_world_time=100.0,
        travel_duration=20.0,
        law_rigidity_map={"planetary_realm": 1.0},
    )
    assert eastbound.proper_time_delta > westbound.proper_time_delta
    assert eastbound.scar_triggered is True
    assert eastbound.causal_latency > 5.0
    assert eastbound.departure_calendar is not None and eastbound.arrival_calendar is not None
    assert eastbound.arrival_calendar["calendar_id"] == "cal_east"


def test_anchor_rigidity_cascade_fracture_and_law_override() -> None:
    regime = _sample_five_zone_regime()
    bindings = [
        LawScopeBinding(
            law_binding_id="anchor_1",
            source_handle_id="tower_1",
            scope_ref="planetary_realm",
            rule_profile_id="prof_anchor",
            activation_condition={"machine_id": "status", "equals": "active"},
            parameters={"rigidity_contribution": 0.4, "anchor_lat_lon": [15.0, -10.0]},
        ),
        LawScopeBinding(
            law_binding_id="anchor_2",
            source_handle_id="tower_2",
            scope_ref="planetary_realm",
            rule_profile_id="prof_anchor",
            activation_condition={"machine_id": "status", "equals": "active"},
            parameters={"rigidity_contribution": 0.6, "anchor_lat_lon": [20.0, 15.0]},
        ),
        LawScopeBinding(
            law_binding_id="quantizer",
            source_handle_id="clock_core",
            scope_ref="planetary_realm",
            rule_profile_id="prof_clock",
            activation_condition={"machine_id": "status", "equals": "active"},
            parameters={"temporal_law_override": {"mode": "quantized", "quantize_hz": 2.0, "strength": 0.85}},
        ),
    ]
    res = evaluate_law_cascade(
        law_bindings=bindings,
        rule_profiles={"prof_anchor": {"effects": {}}, "prof_clock": {"effects": {}}},
        entities_by_id={"tower_1": {}, "tower_2": {}, "clock_core": {}},
        states_by_entity={"tower_1": {"status": "active"}, "tower_2": {"status": "deactivated"}, "clock_core": {"status": "active"}},
        caps_by_entity={},
        base_temporal_regimes={"planetary_realm": regime.to_dict()},
    )
    assert abs(res["rigidity_map"]["planetary_realm"] - 0.4) < 1e-6
    assert len(res["temporal_anomalies"]) == 1
    assert res["temporal_anomalies"][0]["type"] == "anchor_decay"
    assert res["fracture_intensity"] > 0.0
    assert res["law_override"]["mode"] == "quantized"

    proj = build_temporal_field_projection(
        res["effective_temporal_regimes"],
        rigidity_map=res["rigidity_map"],
        anomalies=res["temporal_anomalies"],
        fracture_intensity=res["fracture_intensity"],
        law_override=res["law_override"],
    )
    assert proj["enabled"] is True
    assert len(proj["zones"]) == 5
    assert proj["fracture_intensity"] > 0.0
    assert proj["law_override"]["mode"] == "quantized"


def test_epistemic_frame_gate_and_w_coherence_contagion() -> None:
    gate = EpistemicFrameGate(
        required_capabilities=["collective_memory_frame"],
        required_w_range=[0.4, 0.9],
        fallback_mode="schematic_mirage",
    )
    mortal = evaluate_epistemic_frame_access(gate, observer_id="sailor", observer_class="mortal", w_phase=0.0)
    assert mortal["allowed"] is False
    assert mortal["resolvability"] == "frame_locked"

    aligned = evaluate_epistemic_frame_access(gate, observer_id="sailor", observer_class="mortal", w_phase=0.65)
    assert aligned["allowed"] is True

    exempt = evaluate_epistemic_frame_access(gate, observer_id="hero", exemption_proofs=["prisoner_exempt"], w_phase=0.0)
    assert exempt["allowed"] is True

    # W-coherence contagion: closer W-coords propagate stronger distortion
    edges = [
        {"edge_id": "e1", "source_id": "shadow_a", "target_id": "surface_near", "contract_id": "shadow_contagion", "weight": 1.0},
        {"edge_id": "e2", "source_id": "shadow_a", "target_id": "surface_far", "contract_id": "shadow_contagion", "weight": 1.0},
    ]
    contracts = {"shadow_contagion": {"contract_id": "shadow_contagion", "traits": ["sympathetic_shadow_reflection"]}}
    g_res = evaluate_grounding_and_contagion(
        entities_by_id={"shadow_a": {}, "surface_near": {}, "surface_far": {}},
        states_by_entity={"shadow_a": {"status": "distorted"}},
        edges=edges,
        relation_contracts=contracts,
        anchors_by_entity={
            "shadow_a": {"w_coords": [0.0]},
            "surface_near": {"w_coords": [0.2]},
            "surface_far": {"w_coords": [2.5]},
        },
        law_rigidity_map={"default": 0.5},
    )
    near_int = g_res["contagion_effects"]["surface_near"][0]["intensity"]
    far_int = g_res["contagion_effects"]["surface_far"][0]["intensity"]
    assert near_int > far_int
