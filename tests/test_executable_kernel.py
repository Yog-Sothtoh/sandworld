"""Comprehensive unit tests for executable Layer 0 kernel solvers.

Covers:
  1. world_sandbox.kernel.temporal:
     - evaluate_domain_temporal_state (linear, atemporal, partial_order_pool,
       cyclic_or_multi_axis, coupled_spacetime via region rules & spatial vectors)
     - compute_coupled_travel_delta (all 5 temporal anomalies)
  2. world_sandbox.kernel.grounding:
     - compare_cardinals (finite, countable_infinite, uncountable, transfinite, incomparable)
     - evaluate_derived_domains (intersection, complement, recursive_chain, union, missing_refs, receipts)
     - evaluate_grounding_and_contagion (sustaining DAG cascade, cycle safety, contagion back-propagation)
     - evaluate_omnipresent_sync (omnipresent_anchor & sync_on_change propagation + exact/bounded receipts)
  3. world_sandbox.kernel.laws:
     - evaluate_law_cascade (post-grounding activation, priority arbitration, temporal_regime_override & reversion)
     - Full integrated chain: source_anchor deactivated -> grounding cascade -> law deactivates ->
       domain temporal regime reverts from coupled_spacetime to partial_order_pool
  4. world_sandbox.kernel.epistemics:
     - collapse_modal_claims (superposed -> actual, exclusive siblings -> counterfactual,
       paraconsistent_both strictly immune)
"""

from __future__ import annotations

import copy

import math

from world_sandbox.kernel.epistemics import (
    IndexedClaim,
    check_analogical_predication,
    check_apophatic_predication,
    check_builtin_semantic_invariants,
    collapse_modal_claims,
)
from world_sandbox.kernel.receipt import EvaluationReceipt, status_rank
from world_sandbox.kernel.grounding import (
    compare_cardinals,
    evaluate_derived_domains,
    evaluate_grounding_and_contagion,
    evaluate_omnipresent_sync,
    evaluate_preservation_obligations,
)
from world_sandbox.packs.standard.spacetime import (
    ManifoldSpec,
    euclidean_distance,
    manifold_distance,
)
from world_sandbox.kernel.handles import CardinalDescriptor, DerivedDomain
from world_sandbox.kernel.laws import LawScopeBinding, evaluate_law_cascade
from world_sandbox.kernel.relations import Morphism, PreservationObligation, RelationContract
from world_sandbox.kernel.temporal import (
    TemporalRegime,
    compute_coupled_travel_delta,
    evaluate_domain_temporal_state,
)


# ======================================================================
# 1. Temporal Regime & Spatiotemporal Coupling Solver
# ======================================================================


def test_temporal_regimes_basic_modes() -> None:
    """Verify linear, atemporal, partial_order_pool, and cyclic_or_multi_axis regimes."""
    # Linear with dilation
    lin = evaluate_domain_temporal_state(
        TemporalRegime(domain_id="dom_lin", regime="linear", time_dilation_rate=0.5),
        world_time=10.0,
    )
    assert lin["effective_regime"] == "linear"
    assert lin["effective_local_time"] == 5.0
    assert lin["time_rate"] == 0.5
    assert lin["ordering_enforced"] is True
    assert lin["pool_concurrent"] is False

    # Atemporal
    atemp = evaluate_domain_temporal_state(
        TemporalRegime(domain_id="dom_atemp", regime="atemporal", time_dilation_rate=1.0),
        world_time=7.5,
    )
    assert atemp["effective_regime"] == "atemporal"
    assert atemp["effective_local_time"] is None
    assert atemp["time_rate"] == 0.0
    assert atemp["delta_world_time"] == 0.0
    assert atemp["ordering_enforced"] is False
    assert atemp["pool_concurrent"] is False

    # Partial order pool
    pool = evaluate_domain_temporal_state(
        {"domain_id": "dom_pool", "regime": "partial_order_pool"},
        world_time=2.0,
    )
    assert pool["effective_regime"] == "partial_order_pool"
    assert pool["effective_local_time"] is None
    assert pool["ordering_enforced"] is False
    assert pool["pool_concurrent"] is True

    # Cyclic / multi-axis with explicit period
    cyc = evaluate_domain_temporal_state(
        {
            "domain_id": "dom_cyc",
            "regime": "cyclic_or_multi_axis",
            "time_dilation_rate": 1.0,
            "coupling_rule": {"cycle_period": 12.0},
        },
        world_time=27.5,
    )
    assert cyc["effective_regime"] == "cyclic_or_multi_axis"
    assert cyc["effective_local_time"] == 3.5
    assert cyc["ordering_enforced"] is False
    assert "cycle=2" in cyc["temporal_shift"]


def test_coupled_spacetime_region_and_vector_modes() -> None:
    """Verify per-entity/zone region coupling AND linear spatial axis_weights coupling."""
    coupled_regime = {
        "domain_id": "dom_coupled",
        "regime": "coupled_spacetime",
        "time_dilation_rate": 1.0,
        "coupling_rule": {
            "zone_center": {"time_offset": 0.0, "rate": 1.0, "temporal_shift": "present"},
            "zone_west": {"time_offset": -3.5, "rate": 1.0, "temporal_shift": "past"},
            "zone_east": {"time_offset": 3.5, "rate": 1.0, "temporal_shift": "future"},
            "zone_north": {"time_offset": 0.0, "rate": 0.0, "temporal_shift": "frozen"},
            "zone_south": {"regime_override": "atemporal (beyond duration)", "temporal_shift": "atemporal"},
        },
    }

    center = evaluate_domain_temporal_state(coupled_regime, world_time=4.5, entity_id="zone_center")
    assert center["effective_local_time"] == 4.5
    assert center["temporal_shift"] == "present"
    assert center["ordering_enforced"] is True

    west = evaluate_domain_temporal_state(coupled_regime, world_time=4.5, entity_id="zone_west")
    assert west["effective_local_time"] == 1.0
    assert west["temporal_shift"] == "past"

    east = evaluate_domain_temporal_state(coupled_regime, world_time=4.5, zone_id="zone_east")
    assert east["effective_local_time"] == 8.0
    assert east["temporal_shift"] == "future"

    north = evaluate_domain_temporal_state(coupled_regime, world_time=4.5, entity_id="zone_north")
    assert north["time_rate"] == 0.0
    assert north["delta_world_time"] == 0.0
    assert north["effective_local_time"] == 0.0
    assert north["ordering_enforced"] is False
    assert north["temporal_shift"] == "frozen"

    south = evaluate_domain_temporal_state(coupled_regime, world_time=4.5, entity_id="zone_south")
    assert south["effective_regime"] == "atemporal"
    assert south["effective_local_time"] is None
    assert south["ordering_enforced"] is False

    # Linear spatial coupling vector: offset = (x - 1)*0.5 + (y - 0)*0.0 + (z - 0)*(-0.25)
    vector_regime = {
        "domain_id": "dom_vec",
        "regime": "coupled_spacetime",
        "time_dilation_rate": 1.0,
        "coupling_rule": {
            "axis_weights": [0.5, 0.0, -0.25],
            "origin": [1.0, 0.0, 0.0],
        },
    }
    vec_res = evaluate_domain_temporal_state(vector_regime, world_time=10.0, coords=[5.0, 3.0, 4.0])
    # (5-1)*0.5 + (4-0)*(-0.25) = 2.0 - 1.0 = +1.0 -> 10.0 + 1.0 = 11.0
    assert vec_res["time_offset"] == 1.0
    assert vec_res["effective_local_time"] == 11.0
    assert vec_res["temporal_shift"] == "future"


def test_coupled_travel_delta_all_anomalies() -> None:
    """Verify compute_coupled_travel_delta detects all 5 temporal_anomaly classifications."""
    regime = {
        "domain_id": "dom_coupled",
        "regime": "coupled_spacetime",
        "time_dilation_rate": 1.0,
        "coupling_rule": {
            "hub": {"time_offset": 0.0, "rate": 1.0, "temporal_shift": "present"},
            "west": {"time_offset": -3.5, "rate": 1.0, "temporal_shift": "past"},
            "east": {"time_offset": 3.5, "rate": 1.0, "temporal_shift": "future"},
            "north": {"time_offset": 0.0, "rate": 0.0, "temporal_shift": "frozen"},
            "south": {"regime_override": "atemporal", "temporal_shift": "atemporal"},
        },
    }

    # Normal travel within same zone
    normal = compute_coupled_travel_delta(
        regime, from_entity_id="hub", to_entity_id="hub", base_world_time=4.0, travel_duration=1.0
    )
    assert normal["from_local_time"] == 4.0
    assert normal["arrival_local_time"] == 5.0
    assert normal["induced_time_shift"] == 0.0
    assert normal["temporal_anomaly"] == "none"

    # Westward into past
    west_trip = compute_coupled_travel_delta(
        regime, from_entity_id="hub", to_entity_id="west", base_world_time=4.5, travel_duration=0.5
    )
    assert west_trip["from_local_time"] == 4.5
    assert west_trip["arrival_local_time"] == 1.5
    assert west_trip["induced_time_shift"] == -3.5
    assert west_trip["temporal_anomaly"] == "backward_past"

    # Eastward into future
    east_trip = compute_coupled_travel_delta(
        regime, from_entity_id="hub", to_entity_id="east", base_world_time=4.5, travel_duration=0.5
    )
    assert east_trip["arrival_local_time"] == 8.5
    assert east_trip["induced_time_shift"] == 3.5
    assert east_trip["temporal_anomaly"] == "forward_future"

    # Northward into frozen stasis
    north_trip = compute_coupled_travel_delta(
        regime, from_entity_id="hub", to_entity_id="north", base_world_time=4.5, travel_duration=0.5
    )
    assert north_trip["temporal_anomaly"] == "frozen_stasis"
    assert north_trip["arrival_local_time"] == 0.0

    # Southward into atemporal exit
    south_trip = compute_coupled_travel_delta(
        regime, from_entity_id="hub", to_entity_id="south", base_world_time=4.5, travel_duration=0.5
    )
    assert south_trip["temporal_anomaly"] == "atemporal_exit"
    assert south_trip["arrival_local_time"] is None
    assert south_trip["induced_time_shift"] is None

    # Coordinate-based spatial coupling travel
    vec_regime = {
        "domain_id": "dom_vec",
        "regime": "coupled_spacetime",
        "coupling_rule": {"axis_weights": [1.0, 0.0, 0.0], "origin": [0.0, 0.0, 0.0]},
    }
    vec_trip = compute_coupled_travel_delta(
        vec_regime, from_coords=[0.0, 0.0, 0.0], to_coords=[-4.0, 0.0, 0.0], base_world_time=5.0, travel_duration=1.0
    )
    assert vec_trip["from_local_time"] == 5.0
    assert vec_trip["arrival_local_time"] == 2.0
    assert vec_trip["induced_time_shift"] == -4.0
    assert vec_trip["temporal_anomaly"] == "backward_past"


# ======================================================================
# 2. Cardinals, DerivedDomains, Grounding/Contagion, Omnipresent Sync
# ======================================================================


def test_compare_cardinals_finite_transfinite_and_incomparable() -> None:
    """Verify exact and approximate cardinal comparisons across finite and transfinite ranks."""
    r1 = compare_cardinals(4, 10)
    assert r1["relation"] == "<" and r1["receipt_status"] == "exact"

    r2 = compare_cardinals(4.0, CardinalDescriptor(kind="finite", value=4))
    assert r2["relation"] == "==" and r2["receipt_status"] == "exact"

    r3 = compare_cardinals(4, {"kind": "countable_infinite", "tier": "aleph_0", "rank": 200})
    assert r3["relation"] == "<" and r3["receipt_status"] == "exact"

    r4 = compare_cardinals(
        {"kind": "transfinite", "tier": "tier_4", "rank": 400},
        {"kind": "transfinite", "tier": "tier_3", "rank": 300},
    )
    assert r4["relation"] == ">" and r4["left_rank"] == 400 and r4["right_rank"] == 300
    assert r4["receipt_status"] == "exact"

    r5 = compare_cardinals({"kind": "countable_infinite"}, {"kind": "uncountable"})
    assert r5["relation"] == "<" and r5["receipt_status"] == "exact"

    r6 = compare_cardinals(
        {"kind": "transfinite", "tier": "omega_alpha"},
        {"kind": "transfinite", "tier": "omega_beta"},
    )
    assert r6["relation"] == "incomparable" and r6["receipt_status"] == "approximate"


def test_evaluate_derived_domains_all_ops_and_receipts() -> None:
    """Verify union, intersection, complement, recursive_chain, missing_refs, and exact/bounded receipts."""
    entities = {
        "host_space": {"entity_id": "host_space", "name": "Host Space"},
        "set_a": {"entity_id": "set_a", "name": "Set A"},
        "set_b": {"entity_id": "set_b", "name": "Set B"},
        "m1": {"entity_id": "m1", "name": "Member 1"},
        "m2": {"entity_id": "m2", "name": "Member 2"},
        "m3": {"entity_id": "m3", "name": "Member 3"},
        "m4": {"entity_id": "m4", "name": "Member 4"},
        "chain_root": {"entity_id": "chain_root", "name": "Chain Root"},
        "chain_mid": {"entity_id": "chain_mid", "name": "Chain Mid"},
    }
    containment_map = {
        "host_space": ["m1", "m2", "m3", "m4"],
        "set_a": ["m1", "m2"],
        "set_b": ["m2", "m3"],
    }
    edges = [
        {"edge_id": "e1", "source_id": "chain_root", "target_id": "chain_mid", "contract_id": "relation"},
        {"edge_id": "e2", "source_id": "chain_mid", "target_id": "chain_root", "contract_id": "relation"},
    ]
    domains = [
        DerivedDomain(domain_id="d_inter", op="intersection", operands=["set_a", "set_b"]),
        DerivedDomain(domain_id="d_union", op="union", operands=["set_a", "set_b"]),
        DerivedDomain(domain_id="d_comp", op="complement", host_ref="host_space", minus_refs=["m1", "m2"]),
        DerivedDomain(domain_id="d_rec", op="recursive_chain", operands=["chain_root"]),
        DerivedDomain(domain_id="d_missing", op="complement", host_ref="host_space", minus_refs=["ghost_ref"]),
    ]

    res = evaluate_derived_domains(
        domains,
        entities_by_id=entities,
        containment_map=containment_map,
        edges=edges,
    )

    assert res["domains"]["d_inter"]["derived_members"] == ["m2"]
    assert res["domains"]["d_inter"]["receipt"]["status"] == "exact"

    assert res["domains"]["d_union"]["derived_members"] == ["m1", "m2", "m3"]
    assert res["domains"]["d_union"]["receipt"]["status"] == "exact"

    assert res["domains"]["d_comp"]["derived_members"] == ["m3", "m4"]
    assert res["domains"]["d_comp"]["excluded_members"] == ["m1", "m2"]
    assert res["domains"]["d_comp"]["receipt"]["status"] == "exact"

    # Recursive chain with cycle must terminate cleanly and report bounded receipt
    assert res["domains"]["d_rec"]["derived_members"] == ["chain_mid", "chain_root"]
    assert res["domains"]["d_rec"]["receipt"]["status"] == "bounded"

    # Missing reference detection
    assert res["domains"]["d_missing"]["missing_refs"] == ["ghost_ref"]
    assert res["domains"]["d_missing"]["receipt"]["status"] == "bounded"
    assert "ghost_ref" in res["missing_refs_total"]

    # Entity memberships reverse lookup
    m2_roles = {(m["domain_id"], m["role"]) for m in res["entity_memberships"]["m2"]}
    assert ("d_inter", "member") in m2_roles
    assert ("d_comp", "excluded") in m2_roles
    host_roles = {(m["domain_id"], m["role"]) for m in res["entity_memberships"]["host_space"]}
    assert ("d_comp", "host") in host_roles


def test_grounding_cascade_cycle_safety_and_contagion_backprop() -> None:
    """Verify multi-hop grounding cascade, cycle safety, and sympathetic contagion back-propagation."""
    entities = {
        "anchor_core": {"entity_id": "anchor_core", "name": "Anchor Core", "in_world_exists": True},
        "primary_pillar": {"entity_id": "primary_pillar", "name": "Primary Pillar", "in_world_exists": True},
        "secondary_spire": {"entity_id": "secondary_spire", "name": "Secondary Spire", "in_world_exists": True},
        "cyc_a": {"entity_id": "cyc_a", "name": "Cycle A", "in_world_exists": True},
        "cyc_b": {"entity_id": "cyc_b", "name": "Cycle B", "in_world_exists": True},
        "shadow_echo": {"entity_id": "shadow_echo", "name": "Shadow Echo", "in_world_exists": True},
        "physical_nexus": {"entity_id": "physical_nexus", "name": "Physical Nexus", "in_world_exists": True},
        "regional_hub": {"entity_id": "regional_hub", "name": "Regional Hub", "in_world_exists": True},
    }
    contracts = {
        "powered_by": RelationContract(
            contract_id="powered_by",
            traits=["sustaining_dependency"],
        ).to_dict(),
        "shadow_contagion": RelationContract(
            contract_id="shadow_contagion",
            traits=["contagion_backprop", "sympathetic_shadow_reflection"],
        ).to_dict(),
        "trans_branch_coalesce": RelationContract(
            contract_id="trans_branch_coalesce",
            traits=["trans_branch_coalesce"],
        ).to_dict(),
    }
    edges = [
        {"edge_id": "e_sustain_1", "contract_id": "powered_by", "source_id": "anchor_core", "target_id": "primary_pillar"},
        {"edge_id": "e_sustain_2", "contract_id": "powered_by", "source_id": "primary_pillar", "target_id": "secondary_spire"},
        # Cycle must not loop infinitely
        {"edge_id": "e_cyc_1", "contract_id": "powered_by", "source_id": "cyc_a", "target_id": "cyc_b"},
        {"edge_id": "e_cyc_2", "contract_id": "powered_by", "source_id": "cyc_b", "target_id": "cyc_a"},
        # Multi-hop contagion back-propagation
        {"edge_id": "e_cont_1", "contract_id": "trans_branch_coalesce", "source_id": "shadow_echo", "target_id": "physical_nexus"},
        {"edge_id": "e_cont_2", "contract_id": "shadow_contagion", "source_id": "physical_nexus", "target_id": "regional_hub"},
    ]
    states = {
        "anchor_core": {"integrity": "severed"},
        "primary_pillar": {"structure_status": "active"},
        "secondary_spire": {"structure_status": "active"},
        "cyc_a": {"structure_status": "active"},
        "cyc_b": {"structure_status": "active"},
        "shadow_echo": {"echo_state": "coalescing"},
    }

    res = evaluate_grounding_and_contagion(
        entities_by_id=entities,
        states_by_entity=states,
        edges=edges,
        relation_contracts=contracts,
    )

    # Sustaining cascade propagated through 2 hops
    assert res["grounding_status"]["anchor_core"] == "source_inactive"
    assert res["grounding_status"]["primary_pillar"] == "ungrounded_cascade"
    assert res["grounding_status"]["secondary_spire"] == "ungrounded_cascade"
    assert res["effective_states_override"]["primary_pillar"] == {"structure_status": "deactivated"}
    assert res["effective_states_override"]["secondary_spire"] == {"structure_status": "deactivated"}
    assert res["broken_dependencies"]["secondary_spire"][0]["chain"] == [
        "anchor_core",
        "primary_pillar",
        "secondary_spire",
    ]
    # Cycle stays safely grounded when neither node is deactivated
    assert res["grounding_status"]["cyc_a"] == "grounded"
    assert res["grounding_status"]["cyc_b"] == "grounded"

    # Contagion back-propagation across 2 hops with attenuation
    assert "physical_nexus" in res["contagion_effects"]
    assert "regional_hub" in res["contagion_effects"]
    hop1 = res["contagion_effects"]["physical_nexus"][0]
    hop2 = res["contagion_effects"]["regional_hub"][0]
    assert hop1["source_id"] == "shadow_echo"
    assert hop1["effect_kind"] == "trans_branch_coalesce"
    assert hop1["intensity"] == 1.0
    assert hop2["source_id"] == "shadow_echo"
    assert hop2["hop"] == 2
    assert hop2["intensity"] == 0.7


def test_evaluate_omnipresent_sync_exact_and_bounded() -> None:
    """Verify omnipresent_anchor synchronization across concrete and axiom-assumed targets."""
    entities = {
        "omni_spire": {"entity_id": "omni_spire", "name": "Omni Spire", "domain_id": "dom_main"},
        "realm_a": {"entity_id": "realm_a", "name": "Realm A", "domain_id": "dom_multi"},
        "realm_b": {"entity_id": "realm_b", "name": "Realm B", "domain_id": "dom_multi"},
    }
    states = {"omni_spire": {"spire_status": "contested"}}
    morphisms = [
        Morphism(
            morphism_id="m_exact",
            source_id="omni_spire",
            target_domain="dom_multi",
            kind="omnipresent_anchor",
            fidelity="exact",
            payload={"propagation": "sync_on_change"},
        ),
        Morphism(
            morphism_id="m_bounded",
            source_id="omni_spire",
            target_id="realm_a",
            kind="omnipresent_anchor",
            fidelity="exact",
            preservation_obligations=[
                PreservationObligation(
                    structure_name="global_sync",
                    scope="all_realities",
                    verification_mode="assumed_by_axiom",
                )
            ],
            payload={"propagation": "sync_on_state_change"},
        ),
    ]

    res = evaluate_omnipresent_sync(
        morphisms=morphisms,
        entities_by_id=entities,
        states_by_entity=states,
    )
    assert len(res["anchors"]) == 2
    exact_anchor = next(a for a in res["anchors"] if a["morphism_id"] == "m_exact")
    bounded_anchor = next(a for a in res["anchors"] if a["morphism_id"] == "m_bounded")

    assert "realm_a" in exact_anchor["synced_targets"]
    assert "realm_b" in exact_anchor["synced_targets"]
    assert exact_anchor["effective_status"] == "contested"
    assert exact_anchor["receipt"]["status"] == "exact"

    assert bounded_anchor["receipt"]["status"] == "bounded"
    assert len(res["by_target"]["realm_a"]) == 2


# ======================================================================
# 3. Full Chain: Anchor -> Grounding Cascade -> LawScopeBinding -> TemporalRegime Reversion
# ======================================================================


def test_full_executable_chain_anchor_to_temporal_regime_reversion() -> None:
    """End-to-end test: anchor intact -> coupled_spacetime; anchor severed -> reverts to partial_order_pool."""
    entities = {
        "source_anchor": {"entity_id": "source_anchor", "name": "Source Anchor", "domain_id": "dom_world"},
        "axis_structure": {"entity_id": "axis_structure", "name": "Axis Structure", "domain_id": "dom_world"},
        "zone_west": {"entity_id": "zone_west", "name": "West Zone", "domain_id": "dom_world"},
    }
    contracts = {
        "powered_by": {"contract_id": "powered_by", "traits": ["sustaining_dependency"]},
    }
    edges = [
        {
            "edge_id": "ed_anchor_axis",
            "contract_id": "powered_by",
            "source_id": "source_anchor",
            "target_id": "axis_structure",
        }
    ]
    base_regimes = {
        "dom_world": TemporalRegime(domain_id="dom_world", regime="partial_order_pool").to_dict(),
    }
    rule_profiles = {
        "profile_linear_lock": {
            "label": "Coupled Spacetime Anchor Law",
            "effects": {
                "temporal_regime_override": "coupled_spacetime",
                "coupling_rule": {
                    "zone_west": {"time_offset": -3.5, "rate": 1.0, "temporal_shift": "past"},
                },
                "enable_rules": ["causal_ordering"],
                "domain_modifiers": {"stability_index": 1.0},
            },
        },
        "profile_low_priority": {
            "label": "Lower Priority Override",
            "effects": {
                "temporal_regime_override": "linear",
                "disable_rules": ["causal_ordering"],
                "domain_modifiers": {"stability_index": 0.2, "secondary_flag": True},
            },
        },
    }
    law_bindings = [
        LawScopeBinding(
            law_binding_id="law_primary_axis",
            source_handle_id="axis_structure",
            scope_ref="dom_world",
            rule_profile_id="profile_linear_lock",
            activation_condition={
                "state": {"entity_id": "axis_structure", "machine_id": "structure_status", "equals": "active"}
            },
            priority=120,
        ),
        LawScopeBinding(
            law_binding_id="law_secondary_bg",
            source_handle_id="axis_structure",
            scope_ref="dom_world",
            rule_profile_id="profile_low_priority",
            activation_condition={
                "state": {"entity_id": "axis_structure", "machine_id": "structure_status", "equals": "active"}
            },
            priority=50,
        ),
    ]

    # Phase 1: source_anchor is intact -> grounding ok -> law active -> coupled_spacetime!
    states_intact = {
        "source_anchor": {"anchor_integrity": "intact"},
        "axis_structure": {"structure_status": "active"},
    }
    g_intact = evaluate_grounding_and_contagion(
        entities_by_id=entities,
        states_by_entity=states_intact,
        edges=edges,
        relation_contracts=contracts,
    )
    assert g_intact["grounding_status"]["axis_structure"] == "grounded"

    law_intact = evaluate_law_cascade(
        law_bindings=law_bindings,
        rule_profiles=rule_profiles,
        entities_by_id=entities,
        states_by_entity=states_intact,
        caps_by_entity={},
        grounding_result=g_intact,
        base_temporal_regimes=base_regimes,
    )
    assert [l["law_binding_id"] for l in law_intact["active_laws"]] == [
        "law_primary_axis",
        "law_secondary_bg",
    ]
    eff_regime_intact = law_intact["effective_temporal_regimes"]["dom_world"]
    assert eff_regime_intact["regime"] == "coupled_spacetime"
    assert eff_regime_intact["overridden_by_law_id"] == "law_primary_axis"
    # Priority arbitration: high-priority enable wins over low-priority disable, modifier keeps 1.0
    dom_eff = law_intact["active_domain_effects"]["dom_world"]
    assert "causal_ordering" in dom_eff["enabled_rules"]
    assert "causal_ordering" not in dom_eff["disabled_rules"]
    assert dom_eff["domain_modifiers"]["stability_index"] == 1.0
    assert dom_eff["domain_modifiers"]["secondary_flag"] is True

    t_intact = evaluate_domain_temporal_state(eff_regime_intact, world_time=4.5, entity_id="zone_west")
    assert t_intact["effective_regime"] == "coupled_spacetime"
    assert t_intact["effective_local_time"] == 1.0
    assert t_intact["ordering_enforced"] is True

    # Phase 2: source_anchor is deactivated -> grounding cascade -> axis_structure deactivated ->
    # law deactivates -> dom_world AUTOMATICALLY REVERTS to base partial_order_pool!
    states_broken = {
        "source_anchor": {"anchor_integrity": "deactivated"},
        "axis_structure": {"structure_status": "active"},
    }
    g_broken = evaluate_grounding_and_contagion(
        entities_by_id=entities,
        states_by_entity=states_broken,
        edges=edges,
        relation_contracts=contracts,
    )
    assert g_broken["grounding_status"]["axis_structure"] == "ungrounded_cascade"
    assert g_broken["effective_states_override"]["axis_structure"] == {"structure_status": "deactivated"}

    law_broken = evaluate_law_cascade(
        law_bindings=law_bindings,
        rule_profiles=rule_profiles,
        entities_by_id=entities,
        states_by_entity=states_broken,
        caps_by_entity={},
        grounding_result=g_broken,
        base_temporal_regimes=base_regimes,
    )
    assert law_broken["active_laws"] == []
    assert len(law_broken["inactive_laws"]) == 2
    assert all(l["grounding_cascade_involved"] is True for l in law_broken["inactive_laws"])

    eff_regime_broken = law_broken["effective_temporal_regimes"]["dom_world"]
    assert eff_regime_broken["regime"] == "partial_order_pool"

    t_broken = evaluate_domain_temporal_state(eff_regime_broken, world_time=4.5, entity_id="zone_west")
    assert t_broken["effective_regime"] == "partial_order_pool"
    assert t_broken["effective_local_time"] is None
    assert t_broken["ordering_enforced"] is False
    assert t_broken["pool_concurrent"] is True


# ======================================================================
# 4. Modal Superposition Collapse (Paraconsistent Immunity)
# ======================================================================


def test_collapse_modal_claims_and_paraconsistent_immunity() -> None:
    """Verify superposed collapse transitions chosen->actual, exclusive siblings->counterfactual, never paraconsistent_both."""
    claims = [
        IndexedClaim(
            claim_id="cl_sup_a",
            subject_id="entity_x",
            predicate="outcome",
            value="branch_alpha",
            source_id="src_1",
            modality="superposed",
        ),
        IndexedClaim(
            claim_id="cl_sup_b",
            subject_id="entity_x",
            predicate="outcome",
            value="branch_beta",
            source_id="src_2",
            modality="superposed",
        ),
        IndexedClaim(
            claim_id="cl_sup_a_dup",
            subject_id="entity_x",
            predicate="outcome",
            value="branch_alpha",
            source_id="src_3",
            modality="superposed",
        ),
        IndexedClaim(
            claim_id="cl_para",
            subject_id="entity_x",
            predicate="outcome",
            value="both_simultaneously",
            source_id="src_4",
            modality="paraconsistent_both",
        ),
        IndexedClaim(
            claim_id="cl_other_pred",
            subject_id="entity_x",
            predicate="other_attr",
            value="unrelated",
            source_id="src_1",
            modality="superposed",
        ),
    ]
    orig_snapshot = [copy.deepcopy(c.to_dict()) for c in claims]

    res = collapse_modal_claims(
        claims,
        chosen_claim_id="cl_sup_a",
        observer_id="obs_reader",
        at_time=6.25,
    )

    # Pure non-mutating check
    assert [c.to_dict() for c in claims] == orig_snapshot

    by_id = {c["claim_id"]: c for c in res["updated_claims"]}
    assert res["collapsed_to_actual"] == ["cl_sup_a"]
    assert res["retired_to_counterfactual"] == ["cl_sup_b"]
    assert res["preserved_paraconsistent"] == ["cl_para"]
    assert res["receipt"]["status"] == "verified"

    assert by_id["cl_sup_a"]["modality"] == "actual"
    assert by_id["cl_sup_a"]["collapsed_by"] == "obs_reader"
    assert by_id["cl_sup_a"]["collapsed_at"] == 6.25
    assert by_id["cl_sup_a"]["metadata"]["collapsed_by"] == "obs_reader"

    assert by_id["cl_sup_b"]["modality"] == "counterfactual"
    assert by_id["cl_sup_b"]["superseded_by_claim_id"] == "cl_sup_a"

    # Same-value sibling and unrelated predicate remain untouched
    assert by_id["cl_sup_a_dup"]["modality"] == "superposed"
    assert by_id["cl_other_pred"]["modality"] == "superposed"
    # Paraconsistent claim is strictly immune
    assert by_id["cl_para"]["modality"] == "paraconsistent_both"

    # Attempting to directly collapse a paraconsistent_both claim is rejected
    rej = collapse_modal_claims(claims, chosen_claim_id="cl_para", observer_id="obs_reader", at_time=7.0)
    assert rej["collapsed_to_actual"] == []
    assert rej["retired_to_counterfactual"] == []
    assert rej["preserved_paraconsistent"] == ["cl_para"]
    assert rej["receipt"]["status"] == "counterexample"
    rej_by_id = {c["claim_id"]: c for c in rej["updated_claims"]}
    assert rej_by_id["cl_para"]["modality"] == "paraconsistent_both"
# ======================================================================
# 5. Layer 0 Alignment Fixes: Receipt Severity, Containment, Sync, Epistemics
# ======================================================================


def test_evaluation_receipt_exact_severity_no_inversion() -> None:
    """Verify 'exact' shares lowest severity 0 with 'verified' and never overrides 'bounded'."""
    assert status_rank("exact") == 0
    assert status_rank("exact") == status_rank("verified")
    assert status_rank("bounded") > status_rank("exact")

    r_be = EvaluationReceipt("bounded").merge(EvaluationReceipt("exact"))
    assert r_be.status == "bounded"

    r_eb = EvaluationReceipt("exact").merge(EvaluationReceipt("bounded"))
    assert r_eb.status == "bounded"

    r_all = EvaluationReceipt.merge_all([EvaluationReceipt("bounded"), EvaluationReceipt("exact")])
    assert r_all.status == "bounded"

    r_elev = EvaluationReceipt("bounded")
    r_elev.elevate_status("exact")
    assert r_elev.status == "bounded"

    r_up = EvaluationReceipt("exact")
    r_up.elevate_status("bounded")
    assert r_up.status == "bounded"


def test_omnipresent_sync_domain_neutral_propagation_and_inside_containment() -> None:
    """Verify domain-neutral sync_on_*/sync_mode propagation and child->parent 'inside' containment."""
    entities = {
        "anchor_src": {"entity_id": "anchor_src", "name": "Anchor Source", "domain_id": "dom_a"},
        "target_node": {"entity_id": "target_node", "name": "Target Node", "domain_id": "dom_b"},
        "container_room": {"entity_id": "container_room", "name": "Container Room"},
        "item_inside": {"entity_id": "item_inside", "name": "Item Inside"},
        "item_located": {"entity_id": "item_located", "name": "Item Located"},
    }
    morphisms = [
        Morphism(
            morphism_id="m_sync_prefix",
            source_id="anchor_src",
            target_id="target_node",
            kind="state_bridge",
            fidelity="exact",
            payload={"propagation": "sync_on_custom_trigger"},
        ),
        Morphism(
            morphism_id="m_sync_mode",
            source_id="anchor_src",
            target_id="target_node",
            kind="state_bridge",
            fidelity="exact",
            payload={"sync_mode": "omnipresent"},
        ),
        Morphism(
            morphism_id="m_ignored",
            source_id="anchor_src",
            target_id="target_node",
            kind="state_bridge",
            fidelity="exact",
            payload={"propagation": "manual"},
        ),
    ]
    sync_res = evaluate_omnipresent_sync(
        morphisms=morphisms,
        entities_by_id=entities,
        states_by_entity={"anchor_src": {"state": "aligned"}},
    )
    anchor_ids = {a["morphism_id"] for a in sync_res["anchors"]}
    assert anchor_ids == {"m_sync_prefix", "m_sync_mode"}
    assert "m_ignored" not in anchor_ids
    assert sync_res["receipt"]["status"] == "exact"

    # 'inside' edge direction: source_id (child) -> target_id (parent), aligned with projection.py
    edges = [
        {"edge_id": "ed_in", "source_id": "item_inside", "target_id": "container_room", "contract_id": "inside"},
        {
            "edge_id": "ed_loc",
            "source_id": "item_located",
            "target_id": "container_room",
            "contract_id": "located_in",
            "projection": "containment",
        },
    ]
    dom_res = evaluate_derived_domains(
        [DerivedDomain(domain_id="d_room_contents", op="union", operands=["container_room"])],
        entities_by_id=entities,
        containment_map=None,
        edges=edges,
    )
    assert dom_res["domains"]["d_room_contents"]["derived_members"] == ["item_inside", "item_located"]
    assert dom_res["domains"]["d_room_contents"]["receipt"]["status"] == "exact"


def test_apophatic_predication_chinese_metadata_and_policy_prefixes() -> None:
    """Verify apophatic guard accepts Chinese prefixes, metadata.negation, and policy prefixes."""
    entities = [
        {
            "entity_id": "ent_apoph",
            "name": "Ineffable One",
            "predication_policy": "apophatic_only",
            "attrs": {"apophatic_prefixes": ["sans_"]},
        }
    ]
    claims = [
        # Allowed: Chinese negation prefixes
        {"claim_id": "c_zh1", "subject_id": "ent_apoph", "predicate": "非有形", "value": True},
        {"claim_id": "c_zh2", "subject_id": "ent_apoph", "predicate": "无边际", "value": True},
        {"claim_id": "c_zh3", "subject_id": "ent_apoph", "predicate": "不可言", "value": True},
        {"claim_id": "c_zh4", "subject_id": "ent_apoph", "predicate": "未受限", "value": True},
        # Allowed: explicit metadata.negation
        {
            "claim_id": "c_meta",
            "subject_id": "ent_apoph",
            "predicate": "has_bounds",
            "value": True,
            "metadata": {"negation": True},
        },
        # Allowed: entity-configured prefix & function-level policy prefix
        {"claim_id": "c_ent_pref", "subject_id": "ent_apoph", "predicate": "sans_form", "value": True},
        {"claim_id": "c_pol_pref", "subject_id": "ent_apoph", "predicate": "contra_limit", "value": True},
        # Forbidden: positive literal claim
        {"claim_id": "c_pos", "subject_id": "ent_apoph", "predicate": "is_finite", "value": True},
    ]
    states = [
        {"entity_id": "ent_apoph", "machine_id": "form", "value": "无形"},
        {"entity_id": "ent_apoph", "machine_id": "form", "value": "bounded", "metadata": {"negation": True}},
        {"entity_id": "ent_apoph", "machine_id": "form", "value": "solid"},
    ]

    diags = check_apophatic_predication(
        entities,
        claims,
        states,
        negation_prefixes=("contra_",),
    )
    codes = sorted(d["code"] for d in diags)
    assert codes == ["APOPHATIC_POSITIVE_ASSERTION", "APOPHATIC_POSITIVE_STATE"]
    assert any("c_pos" in d["message"] for d in diags)
    assert any("form=solid" in d["message"] for d in diags)


def test_builtin_semantic_invariants_revision_ancestor_chain() -> None:
    """Verify _matches_branch_rev walks full parent_revision_id ancestor chain and excludes siblings."""
    snapshot = {
        "revisions": [
            {"revision_id": "rev_1", "parent_revision_id": "rev_0", "branch_id": "main"},
            {"revision_id": "rev_2", "parent_revision_id": "rev_1", "branch_id": "main"},
            {"revision_id": "rev_3", "parent_revision_id": "rev_2", "branch_id": "main"},
            {"revision_id": "rev_sibling", "parent_revision_id": "rev_1", "branch_id": "main"},
        ],
        "entities": [
            {
                "entity_id": "ent_apoph",
                "name": "Silent Axis",
                "predication_policy": "apophatic_only",
                "branch_id": "main",
                "revision_id": "rev_1",
            },
            {
                "entity_id": "ent_rec",
                "name": "Neutral Vessel",
                "ontological_mode": "receptacle_neutral",
                "branch_id": "main",
                "revision_id": "rev_1",
            },
        ],
        "claims": [
            # In ancestor rev_2 -> must be visible and flagged at rev_3
            {
                "claim_id": "c_rev2_pos",
                "subject_id": "ent_apoph",
                "predicate": "positive_trait",
                "value": True,
                "branch_id": "main",
                "revision_id": "rev_2",
            },
            # In non-ancestor sibling revision -> must NOT be flagged at rev_3
            {
                "claim_id": "c_sibling_pos",
                "subject_id": "ent_apoph",
                "predicate": "sibling_trait",
                "value": True,
                "branch_id": "main",
                "revision_id": "rev_sibling",
            },
        ],
        "states": [
            # In rev_3 mutating receptacle created in rev_1 -> must be flagged at rev_3
            {
                "entity_id": "ent_rec",
                "machine_id": "tint",
                "value": "stained",
                "branch_id": "main",
                "revision_id": "rev_3",
            },
            # In sibling revision -> must NOT be flagged at rev_3
            {
                "entity_id": "ent_rec",
                "machine_id": "tint",
                "value": "sibling_stain",
                "branch_id": "main",
                "revision_id": "rev_sibling",
            },
        ],
    }

    diags = check_builtin_semantic_invariants(snapshot, branch_id="main", revision_id="rev_3")
    codes = sorted(d["code"] for d in diags)
    assert codes == ["APOPHATIC_POSITIVE_ASSERTION", "IMMUTABLE_RECEPTACLE_MUTATION"]
    assert all("sibling" not in d["message"] for d in diags)

    # Cycle safety in revision parent chain must terminate cleanly
    cyclic_snapshot = {
        "revisions": [
            {"revision_id": "rev_a", "parent_revision_id": "rev_b", "branch_id": "main"},
            {"revision_id": "rev_b", "parent_revision_id": "rev_a", "branch_id": "main"},
        ],
        "entities": [
            {
                "entity_id": "ent_cyc",
                "name": "Cyclic Check",
                "predication_policy": "apophatic_only",
                "branch_id": "main",
                "revision_id": "rev_b",
            }
        ],
        "claims": [
            {
                "claim_id": "c_cyc",
                "subject_id": "ent_cyc",
                "predicate": "finite_form",
                "value": True,
                "branch_id": "main",
                "revision_id": "rev_a",
            }
        ],
    }
    cyc_diags = check_builtin_semantic_invariants(cyclic_snapshot, branch_id="main", revision_id="rev_a")
    assert [d["code"] for d in cyc_diags] == ["APOPHATIC_POSITIVE_ASSERTION"]



# ======================================================================
# 6. Analogical/Univocal Predication, PreservationObligations, Curved Metrics
# ======================================================================


def test_analogical_and_univocal_predication_guard() -> None:
    """Verify analogical guard flags unbridged univocal collapse and allows bridged/univocal cases."""
    entities = [
        {"entity_id": "ent_transcendent", "name": "Transcendent Axis", "predication_policy": "analogical"},
        {"entity_id": "ent_mortal", "name": "Mortal Observer", "predication_policy": "normal"},
        {"entity_id": "ent_univocal", "name": "Metric Standard", "predication_policy": "univocal"},
    ]
    claims = [
        # Violation 1: explicit comparison_mode == "univocal" across analogical & normal
        {
            "claim_id": "cl_univocal_cmp",
            "subject_id": "ent_transcendent",
            "predicate": "goodness",
            "value": "high",
            "metadata": {"comparison_mode": "univocal", "compared_with": "ent_mortal"},
        },
        # Violation 2: unbridged cross-tier equality assertion
        {
            "claim_id": "cl_cross_eq",
            "subject_id": "ent_transcendent",
            "predicate": "same_as",
            "value": "ent_univocal",
        },
        # Violation 3: boolean aggregation mixing analogical and univocal
        {
            "claim_id": "cl_bool_agg",
            "subject_id": "ent_univocal",
            "predicate": "power_level",
            "value": True,
            "metadata": {
                "boolean_aggregation": True,
                "aggregated_entities": ["ent_transcendent", "ent_univocal"],
            },
        },
        # Allowed: explicitly declared analogical bridge
        {
            "claim_id": "cl_bridged_meta",
            "subject_id": "ent_transcendent",
            "predicate": "goodness",
            "value": "proportional_high",
            "metadata": {"analogical_bridge": True, "compared_with": "ent_mortal"},
        },
        # Allowed: analogical claim_kind
        {
            "claim_id": "cl_bridged_kind",
            "subject_id": "ent_transcendent",
            "predicate": "same_as",
            "value": "ent_mortal",
            "claim_kind": "analogical",
        },
    ]
    edges = [
        # Violation 4: unbridged cross-tier equality relation
        {
            "edge_id": "ed_eq_bad",
            "contract_id": "equals",
            "source_id": "ent_transcendent",
            "target_id": "ent_univocal",
        },
        # Allowed: explicitly bridged relation
        {
            "edge_id": "ed_eq_bridged",
            "contract_id": "equals",
            "source_id": "ent_transcendent",
            "target_id": "ent_univocal",
            "metadata": {"comparison_mode": "analogical"},
        },
    ]

    diags = check_analogical_predication(entities, claims, edges)
    assert len(diags) == 4
    assert all(d["code"] == "ANALOGICAL_UNIVOCAL_COLLAPSE" for d in diags)
    assert all(d["severity"] == "error" for d in diags)
    assert all(d["receipt_status"] == "counterexample" for d in diags)
    assert all(d["receipt"]["status"] == "counterexample" for d in diags)

    # Also wired into check_builtin_semantic_invariants
    snap = {"entities": entities, "claims": claims, "edges": edges}
    builtin_diags = check_builtin_semantic_invariants(snap)
    analog_builtin = [d for d in builtin_diags if d["code"] == "ANALOGICAL_UNIVOCAL_COLLAPSE"]
    assert len(analog_builtin) == 4

    # Explicit predication_policy == "univocal" without analogical entities passes cleanly
    univocal_snap = {
        "entities": [
            {"entity_id": "u1", "name": "Unit A", "predication_policy": "univocal"},
            {"entity_id": "u2", "name": "Unit B", "predication_policy": "normal"},
        ],
        "claims": [
            {
                "claim_id": "cl_u_cmp",
                "subject_id": "u1",
                "predicate": "mass",
                "value": 10.0,
                "metadata": {"comparison_mode": "univocal", "compared_with": "u2"},
            }
        ],
        "edges": [
            {"edge_id": "ed_u_eq", "contract_id": "equals", "source_id": "u1", "target_id": "u2"}
        ],
    }
    assert check_analogical_predication(univocal_snap["entities"], univocal_snap["claims"], univocal_snap["edges"]) == []
    assert check_builtin_semantic_invariants(univocal_snap) == []


def test_evaluate_preservation_obligations_verified_axiom_and_counterexample() -> None:
    """Verify PreservationObligation runtime validator across verified, assumed_by_axiom, and counterexample cases."""
    base_entities = [
        {
            "entity_id": "src_a",
            "name": "Source A",
            "attrs": {"rank": 3, "label_tag": "alpha"},
            "branch_id": "main",
            "revision_id": "rev_0",
        },
        {
            "entity_id": "tgt_ok",
            "name": "Target OK",
            "attrs": {"rank": 3, "label_tag": "alpha"},
            "branch_id": "main",
            "revision_id": "rev_0",
        },
        {
            "entity_id": "tgt_bad",
            "name": "Target Bad",
            "attrs": {"rank": 9},  # mismatch on rank, missing label_tag
            "branch_id": "main",
            "revision_id": "rev_0",
        },
    ]
    base_states = [
        {"entity_id": "src_a", "machine_id": "phase", "value": "stable", "branch_id": "main"},
        {"entity_id": "tgt_ok", "machine_id": "phase", "value": "stable", "branch_id": "main"},
        {"entity_id": "tgt_bad", "machine_id": "phase", "value": "collapsed", "branch_id": "main"},
    ]

    # Case 1: All preserved properties match -> verified
    snap_verified = {
        "entities": base_entities,
        "states": base_states,
        "morphisms": [
            {
                "morphism_id": "m_ok",
                "source_id": "src_a",
                "target_id": "tgt_ok",
                "branch_id": "main",
                "preservation_obligations": [
                    {
                        "structure_name": "phase_and_rank",
                        "scope": "local",
                        "verification_mode": "checked",
                        "preserved_properties": {
                            "state_keys": ["phase"],
                            "attr_keys": ["rank", "label_tag"],
                        },
                    }
                ],
            }
        ],
    }
    res_ok = evaluate_preservation_obligations(snap_verified, branch_id="main")
    assert res_ok["ok"] is True
    assert res_ok["violations"] == []
    assert res_ok["receipt"]["status"] == "verified"

    # Case 2: assumed_by_axiom or infinite/unknown scope -> honest assumed_by_axiom (never verified)
    snap_axiom = {
        "entities": base_entities,
        "states": base_states,
        "morphisms": [
            {
                "morphism_id": "m_axiom",
                "source_id": "src_a",
                "target_id": "tgt_ok",
                "branch_id": "main",
                "preservation_obligations": [
                    {
                        "structure_name": "axiom_law",
                        "scope": "local",
                        "verification_mode": "assumed_by_axiom",
                    },
                    {
                        "structure_name": "global_invariance",
                        "scope": "all_realities",
                        "verification_mode": "checked",
                    },
                ],
            }
        ],
    }
    res_ax = evaluate_preservation_obligations(snap_axiom, branch_id="main")
    assert res_ax["ok"] is True
    assert res_ax["receipt"]["status"] == "assumed_by_axiom"
    assert [ob["status"] for ob in res_ax["obligations"]] == ["assumed_by_axiom", "assumed_by_axiom"]

    # Case 3: Contradiction & missing preserved properties -> counterexample
    snap_bad = {
        "entities": base_entities,
        "states": base_states,
        "morphisms": [
            {
                "morphism_id": "m_bad",
                "source_id": "src_a",
                "target_id": "tgt_bad",
                "branch_id": "main",
                "valid_from": 1.0,
                "valid_to": 5.0,
                "preservation_obligations": [
                    {
                        "structure_name": "strict_copy",
                        "scope": "local",
                        "verification_mode": "checked",
                        "preserved_properties": {
                            "state_keys": ["phase"],
                            "attr_keys": ["rank", "label_tag"],
                        },
                    }
                ],
            }
        ],
    }
    res_bad = evaluate_preservation_obligations(snap_bad, branch_id="main", t=2.0)
    assert res_bad["ok"] is False
    assert res_bad["receipt"]["status"] == "counterexample"
    v_codes = sorted(v["code"] for v in res_bad["violations"])
    assert v_codes == [
        "PRESERVED_ATTR_MISMATCH",
        "PRESERVED_ATTR_MISSING",
        "PRESERVED_STATE_MISMATCH",
    ]

    # Temporal slice outside [valid_from, valid_to] excludes morphism cleanly
    res_outside_t = evaluate_preservation_obligations(snap_bad, branch_id="main", t=10.0)
    assert res_outside_t["obligation_count"] == 0
    assert res_outside_t["receipt"]["status"] == "verified"


def test_manifold_spec_backward_compat_and_curved_distance_metrics() -> None:
    """Verify ManifoldSpec metric/curvature serialization and euclidean/hyperbolic/spherical distances."""
    # Backward compatibility: legacy dict without metric/curvature
    legacy = ManifoldSpec.from_dict({"manifold_id": "m_legacy", "domain_id": "d0", "dimensions": 3})
    assert legacy.metric == "euclidean"
    assert legacy.curvature == 0.0
    assert legacy.to_dict()["metric"] == "euclidean"
    assert legacy.to_dict()["curvature"] == 0.0

    # Round-trip with custom hyperbolic metric & curvature
    hyp_spec = ManifoldSpec(
        manifold_id="m_hyp",
        domain_id="d_hyp",
        metric="hyperbolic",
        curvature=-1.0,
    )
    rt_hyp = ManifoldSpec.from_dict(hyp_spec.to_dict())
    assert rt_hyp.metric == "hyperbolic"
    assert rt_hyp.curvature == -1.0

    # Euclidean metric
    assert math.isclose(
        manifold_distance([0.0, 0.0, 0.0], [3.0, 4.0, 0.0], metric="euclidean"),
        euclidean_distance([0.0, 0.0, 0.0], [3.0, 4.0, 0.0]),
        rel_tol=1e-12,
    )

    # Hyperbolic (Poincare ball, K = -1): d(0, [r, 0]) == 2 * atanh(r)
    r = 0.5
    d_hyp = manifold_distance([0.0, 0.0], [r, 0.0], manifold=rt_hyp)
    assert math.isclose(d_hyp, 2.0 * math.atanh(r), rel_tol=1e-9)
    assert manifold_distance([r, 0.0], [r, 0.0], metric="hyperbolic", curvature=-1.0) == 0.0

    # Hyperbolic boundary safety (point on or beyond unit sphere must not raise ZeroDivisionError or NaN)
    d_boundary = manifold_distance([0.0, 0.0], [1.0, 0.0], metric="hyperbolic", curvature=-1.0)
    assert math.isfinite(d_boundary) and d_boundary > 0.0
    d_outside = manifold_distance([0.0, 0.0], [2.5, 0.0], metric="hyperbolic", curvature=-1.0)
    assert math.isfinite(d_outside) and d_outside > 0.0

    # Spherical (great-circle, K > 0, R = 1 / sqrt(K))
    sph_spec = ManifoldSpec(manifold_id="m_sph", metric="spherical", curvature=0.25)  # R = 2.0
    # Orthogonal vectors -> angle pi/2 -> distance R * pi/2 = pi
    d_orth = manifold_distance([1.0, 0.0, 0.0], [0.0, 1.0, 0.0], manifold=sph_spec)
    assert math.isclose(d_orth, math.pi, rel_tol=1e-9)
    # Antipodal vectors on unit sphere (K = 1.0) -> distance pi
    d_anti = manifold_distance([1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], metric="spherical", curvature=1.0)
    assert math.isclose(d_anti, math.pi, rel_tol=1e-9)
    # Identical points -> 0.0
    assert manifold_distance([1.0, 2.0, 3.0], [1.0, 2.0, 3.0], metric="spherical", curvature=1.0) == 0.0



# ======================================================================
# 7. Kernel Semantic & Logic Hardening Regression Tests
# ======================================================================


def test_non_existent_active_exempt_in_laws_and_grounding() -> None:
    """Verify non_existent_active and allow_non_existent exempt in_world_exists=False from false filtering."""
    entities_by_id = {
        "void_engine": {
            "entity_id": "void_engine",
            "name": "Mechanical Nothing",
            "in_world_exists": False,
            "ontological_mode": "non_existent_active",
        },
        "absent_normal": {
            "entity_id": "absent_normal",
            "name": "Vanished Pillar",
            "in_world_exists": False,
            "ontological_mode": "existent",
        },
        "dependent_a": {"entity_id": "dependent_a", "name": "Bound A", "in_world_exists": True},
        "dependent_b": {"entity_id": "dependent_b", "name": "Bound B", "in_world_exists": True},
    }

    # 1. Grounding: non_existent_active source does NOT trigger source_in_world_exists_false break
    edges = [
        {
            "edge_id": "ed_void_sustain",
            "contract_id": "grounding",
            "source_id": "void_engine",
            "target_id": "dependent_a",
        },
        {
            "edge_id": "ed_absent_sustain",
            "contract_id": "grounding",
            "source_id": "absent_normal",
            "target_id": "dependent_b",
        },
    ]
    g_res = evaluate_grounding_and_contagion(
        entities_by_id=entities_by_id,
        edges=edges,
        states_by_entity={},
        relation_contracts={},
    )
    assert g_res["grounding_status"]["dependent_a"] == "grounded"
    assert "dependent_a" not in g_res["broken_dependencies"]
    assert g_res["grounding_status"]["dependent_b"] == "ungrounded_cascade"
    assert g_res["broken_dependencies"]["dependent_b"][0]["reason"] == "source_in_world_exists_false"

    # Built-in emanation check also exempts non_existent_active
    invar_diags = check_builtin_semantic_invariants(
        {"entities": list(entities_by_id.values()), "edges": edges}
    )
    eman_diags = [d for d in invar_diags if d["code"] == "EMANATION_SOURCE_LOST"]
    assert len(eman_diags) == 1
    assert "absent_normal" in eman_diags[0]["entity_ids"]

    # 2. Law cascade: non_existent_active OR allow_non_existent=True keeps law active
    law_res = evaluate_law_cascade(
        law_bindings=[
            LawScopeBinding(
                law_binding_id="law_void_active",
                source_handle_id="void_engine",
                scope_ref="d_main",
                rule_profile_id="p1",
                priority=200,
            ),
            LawScopeBinding(
                law_binding_id="law_absent_allowed",
                source_handle_id="absent_normal",
                scope_ref="d_main",
                rule_profile_id="p2",
                activation_condition={"allow_non_existent": True},
                priority=150,
            ),
            LawScopeBinding(
                law_binding_id="law_absent_blocked",
                source_handle_id="absent_normal",
                scope_ref="d_main",
                rule_profile_id="p3",
                priority=100,
            ),
        ],
        rule_profiles={
            "p1": {"effects": {"enable_rules": ["r_void"]}},
            "p2": {"effects": {"enable_rules": ["r_opt_in"]}},
            "p3": {"effects": {"enable_rules": ["r_blocked"]}},
        },
        entities_by_id=entities_by_id,
        states_by_entity={},
        caps_by_entity={},
        grounding_result=g_res,
    )
    active_ids = [x["law_binding_id"] for x in law_res["active_laws"]]
    inactive_ids = [x["law_binding_id"] for x in law_res["inactive_laws"]]
    assert active_ids == ["law_void_active", "law_absent_allowed"]
    assert inactive_ids == ["law_absent_blocked"]
    assert law_res["active_domain_effects"]["d_main"]["enabled_rules"] == ["r_void", "r_opt_in"]


def test_negation_only_redaction_and_revision_ancestor_chain() -> None:
    """Verify negation_only redaction allows negated claims in evaluation and leak audit, plus multi-revision chains."""
    from world_sandbox.kernel.epistemics import IndexedClaim, RedactionMask
    from world_sandbox.packs.standard.epistemic_belnap import evaluate_claims_for_subject

    revisions = [
        {"revision_id": "rev_1", "parent_revision_id": "rev_0", "branch_id": "main"},
        {"revision_id": "rev_2", "parent_revision_id": "rev_1", "branch_id": "main"},
        {"revision_id": "rev_3", "parent_revision_id": "rev_2", "branch_id": "main"},
        {"revision_id": "rev_alt", "parent_revision_id": "rev_1", "branch_id": "main"},
    ]
    neg_mask = RedactionMask(
        mask_id="m_antimeme",
        target_ids=["obj_055"],
        mode="negation_only",
        revision_id="rev_1",
    )
    full_mask = RedactionMask(
        mask_id="m_full",
        target_ids=["obj_055"],
        mode="full_redact",
        revision_id="rev_1",
    )
    claims = [
        IndexedClaim(
            claim_id="c_pos",
            subject_id="obj_055",
            predicate="is_sphere",
            value=True,
            source_id="agent_1",
            truth_value="true",
            revision_id="rev_2",
        ),
        IndexedClaim(
            claim_id="c_neg_false",
            subject_id="obj_055",
            predicate="is_sphere",
            value=True,
            source_id="agent_1",
            truth_value="false",
            revision_id="rev_2",
        ),
        IndexedClaim(
            claim_id="c_neg_meta",
            subject_id="obj_055",
            predicate="is_round",
            value="not_spherical",
            source_id="agent_1",
            truth_value="true",
            revision_id="rev_2",
            metadata={"negation": True},
        ),
        IndexedClaim(
            claim_id="c_sibling",
            subject_id="obj_055",
            predicate="is_sphere",
            value="sibling_val",
            source_id="agent_1",
            truth_value="false",
            revision_id="rev_alt",
        ),
    ]

    # Under negation_only at rev_3 (resolving rev_3 -> rev_2 -> rev_1 -> rev_0):
    # positive claim is redacted, truth_value="false" claim passes, sibling rev_alt is excluded
    ev_neg = evaluate_claims_for_subject(
        claims,
        subject_id="obj_055",
        predicate="is_sphere",
        observer_id="agent_1",
        revision_id="rev_3",
        revisions=revisions,
        redactions=[neg_mask],
    )
    assert ev_neg.truth.value == "false"
    assert ev_neg.value is True
    assert ev_neg.receipt.status == "approximate"
    assert ev_neg.receipt.details.get("redaction_mode") == "negation_only"
    assert ev_neg.receipt.details.get("redacted_positive_claim_count") == 1

    # Negation-marked claim (metadata.negation=True) also passes under negation_only
    ev_meta = evaluate_claims_for_subject(
        claims,
        subject_id="obj_055",
        predicate="is_round",
        observer_id="agent_1",
        revision_id="rev_3",
        revisions=revisions,
        redactions=[neg_mask],
    )
    assert ev_meta.truth.value == "true"
    assert ev_meta.value == "not_spherical"
    assert ev_meta.supporting_claim_ids == ["c_neg_meta"]

    # Under full_redact: even negated claims are redacted -> unknown
    ev_full = evaluate_claims_for_subject(
        claims,
        subject_id="obj_055",
        predicate="is_sphere",
        observer_id="agent_1",
        revision_id="rev_3",
        revisions=revisions,
        redactions=[full_mask],
    )
    assert ev_full.truth.value == "unknown"
    assert ev_full.value is None

    # REDACTION_LEAK audit in check_builtin_semantic_invariants:
    # negation_only allows negated claims and flags positive claims only
    snap_neg_only = {
        "revisions": revisions,
        "entities": [
            {"entity_id": "obj_055", "name": "Unknown", "revision_id": "rev_1"},
            {"entity_id": "agent_1", "name": "Observer", "revision_id": "rev_1"},
        ],
        "redactions": [neg_mask.to_dict()],
        "claims": [c.to_dict() for c in claims],
    }
    leaks_neg_only = [
        d for d in check_builtin_semantic_invariants(snap_neg_only, branch_id="main", revision_id="rev_3")
        if d["code"] == "REDACTION_LEAK"
    ]
    assert len(leaks_neg_only) == 1  # only c_pos leaks; c_neg_false & c_neg_meta are allowed

    snap_full = dict(snap_neg_only, redactions=[full_mask.to_dict()])
    leaks_full = [
        d for d in check_builtin_semantic_invariants(snap_full, branch_id="main", revision_id="rev_3")
        if d["code"] == "REDACTION_LEAK"
    ]
    assert len(leaks_full) == 3  # c_pos, c_neg_false, c_neg_meta all leak under full_redact


def test_apophatic_and_receptacle_attrs_guard() -> None:
    """Verify apophatic_only and receptacle_neutral block positive/qualitative direct attrs while allowing negated/structural keys."""
    entities = [
        {
            "entity_id": "ent_apoph_attr",
            "name": "Beyond Predication",
            "predication_policy": "apophatic_only",
            "attrs": {
                "apophatic_prefixes": ["sans_"],
                "not_bounded": True,
                "非有形": True,
                "sans_limit": True,
                "has_mass": False,
                "color": "gold",  # forbidden positive attr
            },
        },
        {
            "entity_id": "ent_chora",
            "name": "Qualityless Receptacle",
            "ontological_mode": "receptacle_neutral",
            "attrs": {
                "quality_neutral_immutable": True,
                "not_colored": True,
                "无质性": True,
                "has_shape": False,
                "texture": "rough",  # forbidden qualitative attr
            },
        },
    ]

    apoph_diags = check_apophatic_predication(entities, [], [])
    assert [d["code"] for d in apoph_diags] == ["APOPHATIC_POSITIVE_ATTR"]
    assert "color" in apoph_diags[0]["message"]

    all_diags = check_builtin_semantic_invariants({"entities": entities, "claims": [], "states": []})
    codes = sorted(d["code"] for d in all_diags)
    assert codes == ["APOPHATIC_POSITIVE_ATTR", "IMMUTABLE_RECEPTACLE_MUTATION"]
    rec_diag = [d for d in all_diags if d["code"] == "IMMUTABLE_RECEPTACLE_MUTATION"][0]
    assert "texture" in rec_diag["message"]
    assert rec_diag["severity"] == "error"


def test_preservation_checked_without_properties_returns_assumed_by_axiom() -> None:
    """Verify verification_mode='checked' without preserved_properties honestly returns assumed_by_axiom."""
    snap = {
        "entities": [
            {"entity_id": "src_e", "name": "Source"},
            {"entity_id": "tgt_e", "name": "Target"},
        ],
        "states": [],
        "morphisms": [
            {
                "morphism_id": "m_empty_props",
                "source_id": "src_e",
                "target_id": "tgt_e",
                "preservation_obligations": [
                    {
                        "structure_name": "abstract_symmetry",
                        "scope": "local",
                        "verification_mode": "checked",
                    }
                ],
            }
        ],
    }
    res = evaluate_preservation_obligations(snap, branch_id="main")
    assert res["ok"] is True
    assert res["obligation_count"] == 1
    ob = res["obligations"][0]
    assert ob["status"] == "assumed_by_axiom"
    assert res["receipt"]["status"] == "assumed_by_axiom"
    assert any("no_preserved_properties_declared" in a for a in ob["receipt"]["assumptions"])
    assert any("unchecked_obligation_without_properties" in o for o in ob["receipt"]["lossy_omissions"])


def test_cardinal_descriptor_rank_zero_and_distinct_tiers() -> None:
    """Verify CardinalDescriptor distinguishes default unranked None from explicit rank=0 and distinct tiers."""
    a0_unranked = CardinalDescriptor(kind="transfinite", tier="aleph_0")
    a1_unranked = CardinalDescriptor(kind="transfinite", tier="aleph_1")
    assert a0_unranked.rank is None
    assert a0_unranked.compare_to(a1_unranked) is None
    assert compare_cardinals(a0_unranked, a1_unranked)["relation"] == "incomparable"

    # Explicit rank=0 vs rank=1 must order cleanly
    a0_r0 = CardinalDescriptor(kind="transfinite", tier="aleph_0", rank=0)
    a1_r1 = CardinalDescriptor(kind="transfinite", tier="aleph_1", rank=1)
    assert a0_r0.rank == 0
    assert a0_r0.compare_to(a1_r1) == -1
    cmp_r0 = compare_cardinals(a0_r0, a1_r1)
    assert cmp_r0["relation"] == "<"
    assert cmp_r0["receipt_status"] == "exact"

    # Same explicit rank=0 with different tiers must still be incomparable, not equal
    a1_r0 = CardinalDescriptor(kind="transfinite", tier="aleph_1", rank=0)
    assert a0_r0.compare_to(a1_r0) is None
    assert compare_cardinals(a0_r0, a1_r0)["relation"] == "incomparable"

    # Round-trip preserves rank=None vs explicit rank=0
    assert CardinalDescriptor.from_dict({"kind": "transfinite", "tier": "aleph_1"}).rank is None
    assert CardinalDescriptor.from_dict({"kind": "transfinite", "tier": "aleph_0", "rank": 0}).rank == 0


def test_evaluate_law_cascade_conflict_policies() -> None:
    """Verify evaluate_law_cascade respects priority_layered, strict_veto, and branch_or_paraconsistent."""
    profiles = {
        "p_high": {
            "effects": {
                "enable_rules": ["r_shared"],
                "domain_modifiers": {"gravity": 0.0},
                "temporal_regime_override": "atemporal",
            }
        },
        "p_low": {
            "effects": {
                "disable_rules": ["r_shared"],
                "domain_modifiers": {"gravity": 9.8},
                "temporal_regime_override": "linear",
            }
        },
    }

    # 1. priority_layered: highest priority wins silently
    res_pl = evaluate_law_cascade(
        law_bindings=[
            LawScopeBinding("l_hi", scope_ref="d1", rule_profile_id="p_high", priority=200, conflict_policy="priority_layered"),
            LawScopeBinding("l_lo", scope_ref="d1", rule_profile_id="p_low", priority=100, conflict_policy="priority_layered"),
        ],
        rule_profiles=profiles,
        entities_by_id={},
        states_by_entity={},
        caps_by_entity={},
    )
    assert res_pl["receipt"]["status"] == "verified"
    assert res_pl["conflicts"] == []
    assert res_pl["active_domain_effects"]["d1"]["enabled_rules"] == ["r_shared"]
    assert res_pl["active_domain_effects"]["d1"]["disabled_rules"] == []

    # 2. strict_veto: records vetoed conflicts, vetoes conflicting rule, elevates receipt to counterexample
    res_sv = evaluate_law_cascade(
        law_bindings=[
            LawScopeBinding("l_hi", scope_ref="d1", rule_profile_id="p_high", priority=200, conflict_policy="strict_veto"),
            LawScopeBinding("l_lo", scope_ref="d1", rule_profile_id="p_low", priority=100, conflict_policy="strict_veto"),
        ],
        rule_profiles=profiles,
        entities_by_id={},
        states_by_entity={},
        caps_by_entity={},
    )
    assert res_sv["receipt"]["status"] == "counterexample"
    assert len(res_sv["conflicts"]) == 3
    assert all(c["resolution"] == "vetoed" for c in res_sv["conflicts"])
    assert "r_shared" not in res_sv["active_domain_effects"]["d1"]["enabled_rules"]
    assert "r_shared" in res_sv["active_domain_effects"]["d1"]["disabled_rules"]
    assert "r_shared" in res_sv["active_domain_effects"]["d1"]["vetoed_rules"]

    # 3. branch_or_paraconsistent: retains both conflicting rules/modifiers/overrides and elevates receipt
    res_bp = evaluate_law_cascade(
        law_bindings=[
            LawScopeBinding("l_hi", scope_ref="d1", rule_profile_id="p_high", priority=200, conflict_policy="branch_or_paraconsistent"),
            LawScopeBinding("l_lo", scope_ref="d1", rule_profile_id="p_low", priority=100, conflict_policy="branch_or_paraconsistent"),
        ],
        rule_profiles=profiles,
        entities_by_id={},
        states_by_entity={},
        caps_by_entity={},
    )
    assert res_bp["receipt"]["status"] == "assumed_by_axiom"
    assert "concurrent_law_conflict_retained_paraconsistently" in res_bp["receipt"]["assumptions"]
    assert len(res_bp["conflicts"]) == 3
    assert "r_shared" in res_bp["active_domain_effects"]["d1"]["enabled_rules"]
    assert "r_shared" in res_bp["active_domain_effects"]["d1"]["disabled_rules"]
    assert len(res_bp["active_domain_effects"]["d1"]["paraconsistent_modifiers"]["gravity"]) == 2
    assert len(res_bp["active_domain_effects"]["d1"]["paraconsistent_temporal_overrides"]) == 2


def test_coupled_spacetime_axis_shift_and_retrograde_label() -> None:
    """Verify coupled_spacetime infers non-zero offset from spatial_axis + temporal_shift and labels negative rates retrograde."""
    regime = {
        "domain_id": "d_axis",
        "regime": "coupled_spacetime",
        "coupling_rule": {
            "west_wing": {"spatial_axis": "-X", "temporal_shift": "past"},
            "east_wing": {"spatial_axis": "+X", "temporal_shift": "future"},
            "mirror_hall": {"rate": -1.5},
        },
    }

    # With coordinates: -X + past at x=-10 -> offset = -10.0, local_time = 20 - 10 = 10
    r_west = evaluate_domain_temporal_state(
        regime, world_time=20.0, zone_id="west_wing", coords=(-10.0, 0.0, 0.0)
    )
    assert r_west["time_offset"] == -10.0
    assert r_west["effective_local_time"] == 10.0
    assert r_west["temporal_shift"] == "past"

    # With coordinates: +X + future at x=+6 -> offset = +6.0, local_time = 20 + 6 = 26
    r_east = evaluate_domain_temporal_state(
        regime, world_time=20.0, zone_id="east_wing", coords=(6.0, 0.0, 0.0)
    )
    assert r_east["time_offset"] == 6.0
    assert r_east["effective_local_time"] == 26.0
    assert r_east["temporal_shift"] == "future"

    # Without coordinates: still infers non-zero signed unit offset
    r_west_nocoord = evaluate_domain_temporal_state(regime, world_time=20.0, zone_id="west_wing")
    assert r_west_nocoord["time_offset"] < 0.0
    assert r_west_nocoord["effective_local_time"] < 20.0

    # Negative rate -> temporal_shift == "retrograde"
    r_retro = evaluate_domain_temporal_state(regime, world_time=10.0, zone_id="mirror_hall")
    assert r_retro["time_rate"] == -1.5
    assert r_retro["temporal_shift"] == "retrograde"
    assert r_retro["ordering_enforced"] is False


def test_participates_in_and_separability_sustaining_cascade() -> None:
    """A2: participates_in, archetype_instantiation, and separability=source_independent_target_dependent trigger sustaining cascade and EMANATION_SOURCE_LOST."""
    entities_by_id = {
        "arch_lost": {"entity_id": "arch_lost", "name": "Lost Archetype", "in_world_exists": False},
        "inst_part": {"entity_id": "inst_part", "name": "Participant Instance", "in_world_exists": True},
        "inst_sep": {"entity_id": "inst_sep", "name": "Separability Dependent", "in_world_exists": True},
        "inst_trait": {"entity_id": "inst_trait", "name": "Trait Dependent", "in_world_exists": True},
        "inst_indep": {"entity_id": "inst_indep", "name": "Separable Independent", "in_world_exists": True},
    }
    relation_contracts = {
        "custom_dep_link": {
            "contract_id": "custom_dep_link",
            "separability": "source_independent_target_dependent",
        },
        "custom_trait_link": {
            "contract_id": "custom_trait_link",
            "separability": "separable",
            "traits": ["archetype_instantiation"],
        },
        "ordinary_link": {
            "contract_id": "ordinary_link",
            "separability": "separable",
        },
    }
    edges = [
        {"edge_id": "e1", "contract_id": "participates_in", "source_id": "arch_lost", "target_id": "inst_part"},
        {"edge_id": "e2", "contract_id": "custom_dep_link", "source_id": "arch_lost", "target_id": "inst_sep"},
        {"edge_id": "e3", "contract_id": "custom_trait_link", "source_id": "arch_lost", "target_id": "inst_trait"},
        {"edge_id": "e4", "contract_id": "ordinary_link", "source_id": "arch_lost", "target_id": "inst_indep"},
    ]

    g_res = evaluate_grounding_and_contagion(
        entities_by_id=entities_by_id,
        states_by_entity={},
        edges=edges,
        relation_contracts=relation_contracts,
    )
    assert g_res["grounding_status"]["inst_part"] == "ungrounded_cascade"
    assert g_res["grounding_status"]["inst_sep"] == "ungrounded_cascade"
    assert g_res["grounding_status"]["inst_trait"] == "ungrounded_cascade"
    assert g_res["grounding_status"]["inst_indep"] == "grounded"
    assert "inst_indep" not in g_res["broken_dependencies"]

    # Built-in EMANATION_SOURCE_LOST check also flags participates_in, separability, and archetype_instantiation
    invar_diags = check_builtin_semantic_invariants(
        {
            "entities": list(entities_by_id.values()),
            "edges": edges,
            "relation_contracts": list(relation_contracts.values()),
        }
    )
    eman_targets = {
        d["entity_ids"][1]
        for d in invar_diags
        if d["code"] == "EMANATION_SOURCE_LOST" and len(d.get("entity_ids") or []) >= 2
    }
    assert eman_targets == {"inst_part", "inst_sep", "inst_trait"}


def test_fixedpoint_well_founded_unified_branches() -> None:
    """A4: FixedpointSolver.solve unifies well_founded semantics across structural and transition_fn branches."""
    from world_sandbox.kernel.grounding import FixedpointSolver

    # Structural branch: cycle under well_founded / strict_well_founded -> counterexample
    nodes = ["base", "cyc_a", "cyc_b"]
    deps = {"base": [], "cyc_a": ["cyc_b"], "cyc_b": ["cyc_a"]}

    g_wf, r_wf = FixedpointSolver.solve(nodes, deps, policy="well_founded")
    assert r_wf.status == "counterexample"
    assert g_wf["base"] is True
    assert g_wf["cyc_a"] is False and g_wf["cyc_b"] is False
    assert r_wf.witness

    g_swf, r_swf = FixedpointSolver.solve(nodes, deps, policy="strict_well_founded")
    assert r_swf.status == "counterexample"

    # transition_fn branch: oscillating cycle under well_founded / strict_well_founded -> counterexample
    def _oscillate(node: str, state: dict, _deps: list[str]) -> bool:
        return not state[node]

    _, r_tf_wf = FixedpointSolver.solve(
        ["x"], {"x": ["x"]}, policy="well_founded", initial_values={"x": False}, transition_fn=_oscillate
    )
    assert r_tf_wf.status == "counterexample"

    _, r_tf_swf = FixedpointSolver.solve(
        ["x"], {"x": ["x"]}, policy="strict_well_founded", initial_values={"x": False}, transition_fn=_oscillate
    )
    assert r_tf_swf.status == "counterexample"

    # Non-strict policies settle cleanly as cyclic_fixedpoint / coinductive_streaming
    g_gfp, r_gfp = FixedpointSolver.solve(nodes, deps, policy="greatest_fixedpoint")
    assert r_gfp.status == "cyclic_fixedpoint"
    assert all(g_gfp.values())

    _, r_tf_gfp = FixedpointSolver.solve(
        ["x"], {"x": ["x"]}, policy="greatest_fixedpoint", initial_values={"x": False}, transition_fn=_oscillate
    )
    assert r_tf_gfp.status == "cyclic_fixedpoint"

    g_cyc, r_cyc = FixedpointSolver.solve(nodes, deps, policy="cyclic_fixedpoint")
    assert r_cyc.status == "cyclic_fixedpoint"
    assert g_cyc["base"] is True and g_cyc["cyc_a"] is False

    g_co, r_co = FixedpointSolver.solve(nodes, deps, policy="coinductive_streaming")
    assert r_co.status == "coinductive_streaming"
    assert all(g_co.values())


def test_bridge_contract_reverse_many_to_one_honest_lossy() -> None:
    """A5: BridgeContract.translate_attrs detects reverse many-to-one collisions without silently dropping keys."""
    from world_sandbox.kernel.relations import BridgeContract

    bridge = BridgeContract(
        bridge_id="br_m2o",
        source_domain="dom_src",
        target_domain="dom_tgt",
        mappings={"alpha": "shared_val", "beta": "shared_val", "gamma": "unique_val"},
        fidelity="exact",
    )

    # Forward direction is unambiguous -> stays verified
    fwd_active, fwd_dormant, fwd_receipt = bridge.translate_attrs(
        {"alpha": 1, "gamma": 2}, source_domain="dom_src"
    )
    assert fwd_active == {"shared_val": 1, "unique_val": 2}
    assert fwd_dormant == {}
    assert fwd_receipt.status == "verified"
    assert not any("reverse_many_to_one_collision" in o for o in fwd_receipt.lossy_omissions)

    # Reverse direction detects alpha/beta collision -> honest approximate/lossy degradation
    rev_active, rev_dormant, rev_receipt = bridge.translate_attrs(
        {"shared_val": 10, "unique_val": 20}, source_domain="dom_tgt"
    )
    assert rev_active == {"alpha": 10, "gamma": 20}
    assert rev_dormant == {}
    assert rev_receipt.status == "approximate"
    assert rev_receipt.details.get("effective_fidelity") == "lossy"
    assert rev_receipt.details.get("reverse_many_to_one_collisions") == {"shared_val": ["alpha", "beta"]}
    assert any(
        "reverse_many_to_one_collision:shared_val->selected=alpha,omitted=beta" in o
        for o in rev_receipt.lossy_omissions
    )

    # 1-to-1 reverse bridge stays verified with zero collision omissions
    bijective = BridgeContract(
        bridge_id="br_1to1",
        source_domain="dom_src",
        target_domain="dom_tgt",
        mappings={"alpha": "x", "gamma": "y"},
        fidelity="exact",
    )
    b_active, _, b_receipt = bijective.translate_attrs({"x": 3, "y": 4}, source_domain="dom_tgt")
    assert b_active == {"alpha": 3, "gamma": 4}
    assert b_receipt.status == "verified"
    assert "reverse_many_to_one_collisions" not in b_receipt.details


if __name__ == "__main__":
    _tests = [
        (name, fn)
        for name, fn in sorted(globals().items())
        if name.startswith("test_") and callable(fn)
    ]
    for _name, _fn in _tests:
        _fn()
        print(f"PASS: {_name}")
    print(f"ALL {len(_tests)} TESTS PASSED")
