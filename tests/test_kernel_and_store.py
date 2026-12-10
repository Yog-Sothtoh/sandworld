"""Layer 0 Kernel, Layer 1 Standard Pack, and Runtime (SQLite + Rustworkx) comprehensive tests."""

from __future__ import annotations

import sqlite3
from fractions import Fraction

import pytest

from world_sandbox.kernel import (
    BridgeContract,
    CardinalDescriptor,
    DerivedDomain,
    EpistemicStance,
    EvaluationReceipt,
    ExtensionEnvelope,
    FixedpointSolver,
    Hyperedge,
    IndexedClaim,
    LawScopeBinding,
    MathStructure,
    MathValue,
    Morphism,
    ObservationReadEvent,
    OrderStructure,
    PreservationObligation,
    RedactionMask,
    RelationContract,
    RelationEdge,
    ResidualScar,
    ScopedHandle,
    SymbolicCollection,
    TemporalEvent,
    TemporalRegime,
    TruthAssessment,
    WorldBranch,
    WorldRevision,
    evaluate_dominant_proportion,
    evaluate_rational_ratio,
)
from world_sandbox.packs.standard import (
    REGISTRY_NAMES,
    BelnapTruthAlgebra,
    CapabilityBinding,
    Entity,
    LineageRecord,
    ManifoldSpec,
    ProperTimeStep,
    RegistrySet,
    ScaleFrame,
    SpatialAnchor,
    StateRecord,
    VisualStateBinding,
    downgrade_claim_to_plane,
    evaluate_claims_for_subject,
    project_entity_lens,
    project_factions,
    project_multiverse,
    project_order_window,
    project_provenance,
    project_scene,
    project_slice,
    project_temporal_diff,
    unfold_fractal,
)
from world_sandbox.runtime import RustworkxGraphIndex, SQLiteFactStore


# ======================================================================
# Layer 0: Microkernel Tests
# ======================================================================


def test_layer0_four_decoupled_axes() -> None:
    """Verify TruthAssessment, EpistemicStance, OntologicalMode+PredicationPolicy, and Modality."""
    # Axis 1: TruthAssessment
    truth = TruthAssessment(value="both", algebra_id="belnap4", confidence=0.75)
    assert TruthAssessment.from_dict(truth.to_dict()) == truth

    # Axis 2: EpistemicStance including active suspension
    stance = EpistemicStance(
        stance_id="st_susp",
        observer_id="obs_1",
        target_id="cl_1",
        stance="suspend",
        summary="Deliberately withholds judgment",
        at_time=3.0,
    )
    assert EpistemicStance.from_dict(stance.to_dict()).stance == "suspend"

    # Axis 3: OntologicalMode + PredicationPolicy + record_exists vs in_world_exists separation
    handle = ScopedHandle(
        handle_id="h_apophatic",
        domain_id="dom_meta",
        record_exists=True,
        in_world_exists=False,
        ontological_mode="non_existent_active",
        predication_policy="apophatic_only",
    )
    rt = ScopedHandle.from_dict(handle.to_dict())
    assert rt.record_exists is True
    assert rt.in_world_exists is False
    assert rt.ontological_mode == "non_existent_active"
    assert rt.predication_policy == "apophatic_only"

    # Axis 4: Modality (potential, superposed, paraconsistent_both) independent of truth_value
    for mod in ("potential", "superposed", "paraconsistent_both"):
        cl = IndexedClaim(
            claim_id=f"c_{mod}",
            subject_id="subj_1",
            predicate="state",
            value="open",
            source_id="src_1",
            truth_value="true",
            modality=mod,
        )
        assert IndexedClaim.from_dict(cl.to_dict()).modality == mod


def test_layer0_relation_contract_math_morphism_bridge() -> None:
    """Verify RelationContract, scoped MathStructure, rational/proportion eval, Morphism, BridgeContract."""
    rc = RelationContract(
        contract_id="blend_rel",
        version="2.0.0",
        co_occupancy="interpenetrating",
        separability="inseparable_co_principle",
        allows_self_predication=True,
        mutates_target_qualities=False,
        traits=["homoeomeric_blend"],
    )
    assert RelationContract.from_dict(rc.to_dict()) == rc

    ms = MathStructure(
        structure_id="ms_ratio",
        kind="exact_ratio",
        scope_ref="dom_a",
        valid_from=0.0,
        valid_to=10.0,
        revision_id="rev_0",
        axioms=["archimedean"],
    )
    assert MathStructure.from_dict(ms.to_dict()).scope_ref == "dom_a"

    mv, r_rat = evaluate_rational_ratio(6, 9, unit="share")
    assert r_rat.status == "verified"
    assert mv.numerator == 2 and mv.denominator == 3
    assert mv.as_fraction() == Fraction(2, 3)

    _, r_zero = evaluate_rational_ratio(1, 0)
    assert r_zero.status == "counterexample"

    dom_k, dom_share, r_prop = evaluate_dominant_proportion({"alpha": 3.0, "beta": 1.0})
    assert dom_k == "alpha" and abs(dom_share - 0.75) < 1e-9 and r_prop.status == "verified"

    morph = Morphism(
        morphism_id="m_obs",
        source_id="node_hi",
        target_observer_class="mortal",
        kind="perceptual_compression",
        fidelity="lossy",
        preservation_obligations=[
            PreservationObligation(
                structure_name="connectivity",
                scope="local",
                verification_mode="assumed_by_axiom",
            )
        ],
        payload={"visual_mode": "parametric", "shape": "sphere"},
    )
    m_receipt = morph.to_receipt()
    assert m_receipt.status in ("approximate", "assumed_by_axiom")
    assert any("morphism_lossy" in x for x in m_receipt.lossy_omissions)
    assert any("preserved_by_axiom" in x for x in m_receipt.assumptions)

    # BridgeContract: preserve_opaque_dormant on forward crossing + automatic wake-up on return!
    bridge = BridgeContract(
        bridge_id="br_blend_atom",
        source_domain="dom_blend",
        target_domain="dom_atom",
        mappings={"mass_ratio": "mass_kg"},
        unmapped_policy="preserve_opaque_dormant",
        fidelity="approximate",
        lossy_notes=["continuous_mixture_discretized"],
    )
    active_to_atom, dormant_from_blend, r_fwd = bridge.translate_attrs(
        {"mass_ratio": 4.5, "harmonic_signature": "triad_7"},
        source_domain="dom_blend",
    )
    assert active_to_atom == {"mass_kg": 4.5}
    assert dormant_from_blend == {"harmonic_signature": "triad_7"}
    assert r_fwd.status == "approximate"
    assert any("preserve_opaque_dormant:harmonic_signature" in o for o in r_fwd.lossy_omissions)

    # Return trip to dom_blend wakes dormant attributes automatically
    return_input = {**active_to_atom, "__dormant_opaque__": {"dom_blend": dormant_from_blend}}
    active_back, dormant_back, r_back = bridge.translate_attrs(
        return_input, source_domain="dom_atom"
    )
    assert active_back["mass_ratio"] == 4.5
    assert active_back["harmonic_signature"] == "triad_7"
    assert dormant_back == {}
    assert any("woke_dormant_attrs_for:dom_blend" in a for a in r_back.assumptions)


def test_layer0_temporal_order_fixedpoint_and_receipt_merge() -> None:
    """Verify TemporalRegime, OrderStructure (discrete+dense), FixedpointSolver (5 statuses), EvaluationReceipt.merge."""
    tr = TemporalRegime(domain_id="dom_slow", regime="coupled_spacetime", time_dilation_rate=0.25)
    assert TemporalRegime.from_dict(tr.to_dict()).time_dilation_rate == 0.25

    disc = OrderStructure(
        order_id="ord_disc",
        kind="discrete",
        items=[
            {"id": "u1", "order_key": 1.0, "label": "Ch1", "world_time": 0.0, "chapter_id": "ch1"},
            {"id": "u2", "order_key": 2.0, "label": "Ch2", "world_time": 5.0, "chapter_id": "ch2"},
        ],
    )
    disc_items, disc_r = disc.sample_window(0.0, 3.0)
    assert len(disc_items) == 2 and disc_r.status == "verified"

    dense = OrderStructure(
        order_id="ord_dense",
        kind="dense_interval",
        dense_rule={"min": 0.0, "max": 1.0, "label_prefix": "cut"},
    )
    samples, dense_r = dense.sample_window(0.2, 0.8, samples=5)
    assert len(samples) == 5 and dense_r.status == "bounded"
    assert abs(samples[0]["order_key"] - 0.2) < 1e-9
    assert abs(samples[-1]["order_key"] - 0.8) < 1e-9

    # FixedpointSolver: ALL 5 canonical statuses
    g1, r1 = FixedpointSolver.solve(["a", "b", "c"], {"a": [], "b": ["a"], "c": ["b"]}, policy="well_founded")
    assert r1.status == "verified" and all(g1.values())

    g2, r2 = FixedpointSolver.solve(
        ["f0", "f1"], {"f0": ["f1"], "f1": ["f0"]}, policy="coinductive_streaming"
    )
    assert r2.status == "coinductive_streaming" and all(g2.values())

    g3, r3 = FixedpointSolver.solve(["x", "y"], {"x": ["y"], "y": ["x"]}, policy="strict")
    assert r3.status == "counterexample" and not any(g3.values())

    g4, r4 = FixedpointSolver.solve(["p", "q"], {"p": ["q"], "q": ["p"]}, policy="greatest_fixedpoint")
    assert r4.status == "cyclic_fixedpoint" and all(g4.values())

    g5, r5 = FixedpointSolver.solve(
        ["n0", "n1", "n2", "n3", "n4"],
        {"n0": [], "n1": ["n0"], "n2": ["n1"], "n3": ["n2"], "n4": ["n3"]},
        policy="well_founded",
        max_iterations=2,
    )
    assert r5.status == "budget_exceeded"

    # EvaluationReceipt.merge severity ordering
    merged = (
        EvaluationReceipt(status="verified", assumptions=["a1"])
        .merge(EvaluationReceipt(status="coinductive_streaming", assumptions=["a2"]))
        .merge(EvaluationReceipt(status="approximate", lossy_omissions=["o1"]))
        .merge(EvaluationReceipt(status="counterexample", witness=["w1"]))
    )
    assert merged.status == "counterexample"
    assert merged.assumptions == ["a1", "a2"]
    assert merged.lossy_omissions == ["o1"]
    assert merged.witness == ["w1"]

    # CardinalDescriptor & DerivedDomain & SymbolicCollection round-trips
    cd = CardinalDescriptor(kind="transfinite", tier="aleph_1", rank=2)
    assert CardinalDescriptor.from_dict(cd.to_dict()).rank == 2
    dd = DerivedDomain(domain_id="void_dom", op="complement", host_ref="rock", minus_refs=["cavity_1"])
    assert DerivedDomain.from_dict(dd.to_dict()).op == "complement"
    sc = SymbolicCollection(collection_id="frac_1", kind="fractal_recursion", cardinality="infinite")
    assert SymbolicCollection.from_dict(sc.to_dict()).kind == "fractal_recursion"


# ======================================================================
# Layer 1: Standard Pack & All 9 Projection Functions
# ======================================================================


def test_layer1_entities_capabilities_belnap_and_registries() -> None:
    """Verify Entity, all 7 capabilities, reifies_ref, substrate_binding, Lineage, Spacetime, Belnap4, 10 Registries."""
    ent = Entity(
        entity_id="spirit_oil",
        name="Awakened Reservoir",
        entity_type="awakened_medium",
        reifies_ref={"kind": "event", "target_id": "ev_drill"},
        substrate_binding={"substrate_entity_id": "basin_1", "decoupled": True},
        focus_tier="major",
    )
    assert Entity.from_dict(ent.to_dict()).substrate_binding["decoupled"] is True

    cap_configs = [
        ("Container", {"polarity": "negative_void", "host_ref": "mountain", "bounded": True}),
        ("Occupant", {"volume": 1.0}),
        ("Distributed", {"controlled_spaces": ["s1", "s2"], "member_ids": ["m1"]}),
        ("Passage", {"from_id": "s1", "to_id": "s2", "kind": "portal", "status": "open"}),
        ("Conceptual", {"layer": "axiom"}),
        ("Agency", {"autonomous": True}),
        ("ResourceField", {"name": "coherence", "value": 0.9, "unit": "idx"}),
    ]
    for idx, (ctype, cfg) in enumerate(cap_configs):
        cb = CapabilityBinding(capability_id=f"cap_{idx}", entity_id="spirit_oil", capability_type=ctype, config=cfg)
        assert CapabilityBinding.from_dict(cb.to_dict()).capability_type == ctype

    lin = LineageRecord(lineage_id="lin_1", kind="SPLIT_FROM", source_ids=["a"], target_ids=["a1", "a2"])
    assert LineageRecord.from_dict(lin.to_dict()).kind == "SPLIT_FROM"

    sf = ScaleFrame(frame_id="sf_micro", domain_id="dom_1", label="Micro", scale_order=-6, unit_label="um")
    ms = ManifoldSpec(manifold_id="mf_4d", domain_id="dom_1", dimensions=4, interior_scale_ratio=10.0)
    pt = ProperTimeStep(step_id="tau_1", entity_id="traveler", tau=1.0, world_time=5.0)
    assert ScaleFrame.from_dict(sf.to_dict()).scale_order == -6
    assert ManifoldSpec.from_dict(ms.to_dict()).dimensions == 4
    assert ProperTimeStep.from_dict(pt.to_dict()).tau == 1.0

    # Belnap4 + received_at delay + downgrade_to_plane
    alg = BelnapTruthAlgebra()
    assert alg.combine("true", "false") == "both"
    assert alg.combine("unknown", "true") == "true"
    assert alg.negate("both") == "both"

    c1 = IndexedClaim(
        claim_id="cl_1",
        subject_id="s1",
        predicate="door_open",
        value=True,
        source_id="w1",
        truth_value="true",
        received_at_by_observer={"obs_late": 5.0},
    )
    c2 = IndexedClaim(
        claim_id="cl_2",
        subject_id="s1",
        predicate="door_open",
        value=False,
        source_id="w2",
        truth_value="true",
        received_at_by_observer={"obs_late": 1.0},
    )
    ev_early = evaluate_claims_for_subject([c1, c2], subject_id="s1", predicate="door_open", observer_id="obs_late", t=2.0)
    assert ev_early.truth.value == "true" and ev_early.value is False
    assert ev_early.receipt.details.get("delayed_claim_count") == 1

    ev_late = evaluate_claims_for_subject([c1, c2], subject_id="s1", predicate="door_open", observer_id="obs_late", t=6.0)
    assert ev_late.truth.value == "both"
    assert len(ev_late.conflicting_claim_ids) == 2

    downgraded = downgrade_claim_to_plane(c1, "mythic", reason="demoted")
    assert downgraded.plane_id == "mythic"
    assert downgraded.metadata["downgraded_from_plane"] == "objective"

    regs = RegistrySet.default()
    assert len(REGISTRY_NAMES) == 10
    reg_dict = regs.to_dict()
    for name in REGISTRY_NAMES:
        assert name in reg_dict


def test_layer1_all_9_projections_and_array_invariants() -> None:
    """Exercise all 9 projection.py functions and verify array invariants, cycles, ghosts, scars, transitions, fractal."""
    snapshot = {
        "sandbox_id": "proj_test",
        "entities": [
            Entity(entity_id="room_a", name="Room A", entity_type="room").to_dict(),
            Entity(entity_id="room_b", name="Room B", entity_type="room").to_dict(),
            Entity(entity_id="hero", name="Hero", entity_type="character", focus_tier="protagonist").to_dict(),
            Entity(entity_id="guild", name="Guild", entity_type="faction").to_dict(),
            Entity(entity_id="relic", name="Relic", entity_type="item").to_dict(),
            Entity(entity_id="cycle_x", name="Cycle X", entity_type="room").to_dict(),
            Entity(entity_id="cycle_y", name="Cycle Y", entity_type="room").to_dict(),
            # Revised hero name in rev_1 to trigger ghost_nodes when comparing rev_0
            Entity(entity_id="hero", name="Hero Revised", entity_type="character", revision_id="rev_1").to_dict(),
        ],
        "capabilities": [
            CapabilityBinding(
                capability_id="cap_dist",
                entity_id="guild",
                capability_type="Distributed",
                config={"controlled_spaces": ["room_a", "room_b"], "member_ids": ["hero"]},
            ).to_dict(),
        ],
        "spatial_anchors": [
            SpatialAnchor(anchor_id="a_ra", entity_id="room_a", coords=[0.0, 0.0, 0.0], stratum=0, valid_from=0.0).to_dict(),
            SpatialAnchor(anchor_id="a_rb", entity_id="room_b", coords=[10.0, 0.0, 0.0], stratum=-1, valid_from=0.0).to_dict(),
            SpatialAnchor(anchor_id="a_h0", entity_id="hero", container_id="room_a", coords=[0.0, 0.0, 0.0], w_coords=[0.0], valid_from=0.0, valid_to=2.0).to_dict(),
            SpatialAnchor(anchor_id="a_h1", entity_id="hero", container_id="room_a", coords=[2.0, 0.0, 0.0], w_coords=[0.2], valid_from=2.0, valid_to=4.0).to_dict(),
            SpatialAnchor(anchor_id="a_h2", entity_id="hero", container_id="room_b", coords=[10.0, 0.0, 0.0], w_coords=[0.5], valid_from=4.0).to_dict(),
            SpatialAnchor(anchor_id="a_rel", entity_id="relic", container_id="room_a", coords=[1.0, 0.0, 0.0], valid_from=0.0).to_dict(),
        ],
        "states": [
            StateRecord(state_id="st_1", entity_id="hero", machine_id="vitality", value="ready", valid_from=0.0).to_dict(),
        ],
        "visual_bindings": [
            VisualStateBinding(binding_id="vb_h0", entity_id="hero", shape="box", color="#112233", valid_from=0.0, valid_to=4.0).to_dict(),
            VisualStateBinding(binding_id="vb_h1", entity_id="hero", shape="sphere", color="#ff5500", valid_from=4.0).to_dict(),
        ],
        "edges": [
            RelationEdge(edge_id="e_cyc1", contract_id="containment", projection="containment", source_id="cycle_x", target_id="cycle_y").to_dict(),
            RelationEdge(edge_id="e_cyc2", contract_id="containment", projection="containment", source_id="cycle_y", target_id="cycle_x").to_dict(),
            RelationEdge(edge_id="e_own", contract_id="ownership", projection="ownership", source_id="hero", target_id="relic", valid_from=0.0).to_dict(),
            RelationEdge(
                edge_id="e_xbr",
                contract_id="portal",
                projection="traversal",
                source_id="room_a",
                target_id="room_b",
                source_branch_id="main",
                target_branch_id="alt_1",
            ).to_dict(),
        ],
        "branches": [
            WorldBranch(branch_id="main", label="Main").to_dict(),
            WorldBranch(branch_id="alt_1", label="Alt", parent_branch_id="main", fork_at_time=2.0, merge_target_branch_id="main", merge_at_time=5.0, merge_policy="braided_layers").to_dict(),
        ],
        "revisions": [
            WorldRevision(revision_id="rev_0", label="Initial").to_dict(),
            WorldRevision(revision_id="rev_1", parent_revision_id="rev_0", at_time=3.0, label="Overwrite").to_dict(),
        ],
        "scars": [
            ResidualScar(scar_id="sc_1", observer_id="hero", from_revision_id="rev_0", to_revision_id="rev_1", target_ids=["relic"], summary="Remembers prior timeline").to_dict(),
        ],
        "proper_time_steps": [
            ProperTimeStep(step_id="pt_1", entity_id="hero", tau=0.0, world_time=0.0, coords=[0.0, 0.0, 0.0]).to_dict(),
            ProperTimeStep(step_id="pt_2", entity_id="hero", tau=1.0, world_time=4.0, coords=[10.0, 0.0, 0.0]).to_dict(),
        ],
        "symbolic_collections": [
            SymbolicCollection(
                collection_id="frac_gen",
                label="Nested Seed",
                kind="fractal_recursion",
                cardinality="infinite",
                generator_spec={"branching_factor": 2, "scale_ratio": 0.5, "max_preview_depth": 4},
                sparse_overrides={"0/1": {"label": "Anomalous Shard", "tag": "special"}},
            ).to_dict(),
        ],
        "order_structures": [
            OrderStructure(order_id="ord_1", kind="dense_interval", dense_rule={"min": 0.0, "max": 10.0}).to_dict(),
        ],
        "events": [
            TemporalEvent(event_id="ev_1", label="Crossing", participant_ids=["hero"], occurred_at=4.0).to_dict(),
        ],
        "claims": [],
        "stances": [],
        "redactions": [],
        "morphisms": [],
        "manifolds": [ManifoldSpec(manifold_id="mf_1", domain_id="default", dimensions=4).to_dict()],
    }

    # 1. project_scene (including compare_revision_id for ghosts, scars, cycles, footprints)
    scene = project_scene(snapshot, t=4.0, revision_id="rev_1", compare_revision_id="rev_0", observer_id="hero")
    for array_key in (
        "nodes",
        "ghost_nodes",
        "containment_edges",
        "active_relations",
        "distributed_footprints",
        "cycle_links",
        "active_scars",
        "active_events",
    ):
        assert isinstance(scene[array_key], list), f"{array_key} must be a JSON array (list)"
    assert len(scene["distributed_footprints"]) == 1
    assert len(scene["cycle_links"]) >= 1
    assert len(scene["ghost_nodes"]) >= 1
    assert len(scene["active_scars"]) == 1
    assert scene["has_negative_strata"] is True
    assert scene["has_w_dimensions"] is True

    # 2. project_temporal_diff (SLIDE from t=0->2, JUMP/MORPH from t=2->4)
    diff_slide = project_temporal_diff(snapshot, t_from=0.0, t_to=2.0)
    assert any(tr["entity_id"] == "hero" and tr["kind"] == "SLIDE" for tr in diff_slide["transitions"])
    diff_jump = project_temporal_diff(snapshot, t_from=2.0, t_to=4.0)
    assert any(tr["entity_id"] == "hero" and tr["kind"] in ("JUMP", "ENTER", "EXIT", "MORPH") for tr in diff_jump["transitions"])
    assert isinstance(diff_jump["trajectories"], list)

    # 3. project_multiverse
    mv = project_multiverse(snapshot)
    assert isinstance(mv["branches"], list) and len(mv["branches"]) == 2
    assert len(mv["forks"]) >= 1 and len(mv["merges"]) >= 1
    assert len(mv["cross_bridges"]) >= 1 and len(mv["proper_time_ribbons"]) >= 1

    # 4. project_slice (xyt, stratum, w)
    sl_xyt = project_slice(snapshot, axis="xyt")
    sl_str = project_slice(snapshot, axis="stratum")
    sl_w = project_slice(snapshot, axis="w", w_slice=0.5)
    assert len(sl_xyt["points"]) >= 1
    assert any(s["stratum"] == -1 for s in sl_str["strata"])
    assert len(sl_w["w_sections"]) >= 1

    # 5. unfold_fractal
    frac = unfold_fractal(snapshot, generator_id="frac_gen", depth=2)
    assert frac["receipt"]["status"] == "coinductive_streaming"
    assert len(frac["nodes"]) > 1
    assert "0/1" in frac["overrides_applied"]
    assert any(n["node_path"] == "0/1" and n["overridden"] for n in frac["nodes"])

    # 6. project_entity_lens
    lens = project_entity_lens(snapshot, entity_id="hero", t=4.0, revision_id="rev_1", observer_id="hero")
    assert lens["entity"]["id"] == "hero"
    assert len(lens["scars"]) == 1
    assert len(lens["proper_time"]) == 2

    # 7. project_provenance
    prov = project_provenance(snapshot, entity_id="relic")
    assert prov["entity_id"] == "relic"
    assert len(prov["custody_history"]) >= 1

    # 8. project_factions
    fac = project_factions(snapshot, t=4.0)
    assert isinstance(fac["groups"], list) and len(fac["groups"]) == 1
    assert set(fac["groups"][0]["controlled_spaces"]) == {"room_a", "room_b"}

    # 9. project_order_window
    ow = project_order_window(snapshot, order_id="ord_1", start=0.0, end=10.0, samples=5)
    assert len(ow["items"]) == 5


# ======================================================================
# Runtime: SQLiteFactStore & RustworkxGraphIndex
# ======================================================================


def test_runtime_sqlite_append_only_triggers_and_id_keys_folding(tmp_path) -> None:
    """Verify append-only triggers reject UPDATE/DELETE, _ID_KEYS preserves multi-bindings, and records are flat."""
    db_path = tmp_path / "ledger.db"
    store = SQLiteFactStore(db_path)
    try:
        store.create_sandbox("sb_1", title="Ledger Test")
        seq1 = store.append_fact(
            "sb_1",
            "entities",
            {"entity_id": "e1", "name": "Node One", "description": "Unique beacon marker"},
        )
        assert seq1 >= 1

        # Append-only triggers MUST reject UPDATE and DELETE on `facts`
        with pytest.raises(sqlite3.DatabaseError, match="append-only"):
            store._conn.execute("UPDATE facts SET kind='tampered' WHERE tx_seq = ?", (seq1,))
        with pytest.raises(sqlite3.DatabaseError, match="append-only"):
            store._conn.execute("DELETE FROM facts WHERE tx_seq = ?", (seq1,))

        # Multiple visual_bindings, spatial_anchors, and proper_time_steps on ONE entity must NOT overwrite each other!
        store.append_fact("sb_1", "visual_bindings", {"binding_id": "vb1", "entity_id": "e1", "shape": "box", "valid_from": 0.0})
        store.append_fact("sb_1", "visual_bindings", {"binding_id": "vb2", "entity_id": "e1", "shape": "sphere", "valid_from": 5.0})
        store.append_fact("sb_1", "spatial_anchors", {"anchor_id": "anc1", "entity_id": "e1", "coords": [0, 0, 0], "valid_from": 0.0})
        store.append_fact("sb_1", "spatial_anchors", {"anchor_id": "anc2", "entity_id": "e1", "coords": [3, 0, 0], "valid_from": 5.0})
        store.append_fact("sb_1", "proper_time_steps", {"step_id": "st1", "entity_id": "e1", "tau": 0.0, "world_time": 0.0})
        store.append_fact("sb_1", "proper_time_steps", {"step_id": "st2", "entity_id": "e1", "tau": 1.0, "world_time": 5.0})

        snap = store.snapshot("sb_1")
        assert len(snap["visual_bindings"]) == 2
        assert len(snap["spatial_anchors"]) == 2
        assert len(snap["proper_time_steps"]) == 2
        # Flat records check: NO nested payload.payload
        for rec in snap["entities"] + snap["visual_bindings"] + snap["spatial_anchors"]:
            assert "payload" not in rec or not isinstance(rec.get("payload"), dict) or "payload" not in rec["payload"]

        # FTS5 search
        hits = store.search_fts("sb_1", "beacon")
        assert len(hits) >= 1 and hits[0]["record_id"] == "e1"
    finally:
        store.close()


def test_runtime_sqlite_migration_unmount_rollback_and_portable_roundtrip() -> None:
    """Verify audited plugin schema migration, plugin_absent_opaque unmount, checkpoint rollback, JSON round-trip."""
    store = SQLiteFactStore(":memory:")
    try:
        store.create_sandbox("sb_mig", title="Migration Test")
        store.append_fact(
            "sb_mig",
            "plugins",
            {"plugin_id": "custom_ext", "plugin_semver": "1.0.0", "schema_version": "1.0.0", "status": "active"},
            plugin_id="custom_ext",
            plugin_semver="1.0.0",
            schema_version="1.0.0",
        )
        store.append_fact(
            "sb_mig",
            "extensions",
            {"id": "ext_rec_1", "plugin_id": "custom_ext", "schema_version": "1.0.0", "legacy_val": 42},
            record_id="ext_rec_1",
            plugin_id="custom_ext",
            plugin_semver="1.0.0",
            schema_version="1.0.0",
        )

        # Audited schema migration 1.0.0 -> 2.0.0
        mig_report = store.migrate_plugin_schema(
            "sb_mig",
            "custom_ext",
            from_schema_version="1.0.0",
            to_schema_version="2.0.0",
            target_semver="2.0.0",
            migrator=lambda rec: {**rec, "modern_val": rec.get("legacy_val", 0) * 2},
        )
        assert mig_report["migrated_count"] == 1
        snap_mig = store.snapshot("sb_mig")
        ext_rec = next(r for r in snap_mig.get("extensions", []) if r.get("id") == "ext_rec_1")
        assert ext_rec["modern_val"] == 84 and ext_rec["schema_version"] == "2.0.0"

        # Lossless unmount degradation -> plugin_absent_opaque
        unmount_res = store.mark_plugin_unmounted("sb_mig", "custom_ext", reason="user_disabled")
        assert unmount_res["status"] == "plugin_absent_opaque"
        assert unmount_res["preserved_extension_facts"] >= 1
        snap_unmounted = store.snapshot("sb_mig")
        ext_degraded = next(r for r in snap_unmounted.get("extensions", []) if r.get("id") == "ext_rec_1")
        assert ext_degraded["status"] == "plugin_absent_opaque"
        assert ext_degraded["modern_val"] == 84  # data preserved losslessly!

        # Checkpoint + append-only rollback
        chk = store.create_checkpoint("sb_mig", label="before_extra")
        store.append_fact("sb_mig", "entities", {"entity_id": "temp_node", "name": "Temp"})
        assert any(e["entity_id"] == "temp_node" for e in store.snapshot("sb_mig")["entities"])

        rb = store.rollback_to_tx_seq("sb_mig", chk["at_tx_seq"], reason="undo_temp")
        assert rb["compensating_facts"] >= 1
        assert not any(e["entity_id"] == "temp_node" for e in store.snapshot("sb_mig")["entities"])

        # Portable JSON export/import round-trip
        exported = store.export_sandbox_dict("sb_mig")
        imp = store.import_sandbox_dict(exported, target_sandbox_id="sb_mig_clone")
        assert imp["imported_facts"] == exported["summary"]["fact_count"]
        orig_snap = store.snapshot("sb_mig")
        clone_snap = store.snapshot("sb_mig_clone")
        assert len(orig_snap["plugins"]) == len(clone_snap["plugins"])
        assert len(orig_snap.get("extensions", [])) == len(clone_snap.get("extensions", []))
    finally:
        store.close()


def test_runtime_rustworkx_pure_cycle_open_path_and_causal_ripple() -> None:
    """Verify rustworkx pure-cycle safety (A->B->A), open-only shortest path, and causal ripple."""
    snap = {
        "sandbox_id": "rx_test",
        "entities": [
            {"entity_id": "a", "name": "A"},
            {"entity_id": "b", "name": "B"},
            {"entity_id": "c", "name": "C"},
            {"entity_id": "d", "name": "D"},
        ],
        "edges": [
            # Pure unrooted containment cycle a -> b -> a
            {"edge_id": "cyc1", "projection": "containment", "source_id": "a", "target_id": "b"},
            {"edge_id": "cyc2", "projection": "containment", "source_id": "b", "target_id": "a"},
            # Traversal: direct a -> d is collapsed, detour a -> c -> d is open
            {"edge_id": "t_bad", "projection": "traversal", "source_id": "a", "target_id": "d", "status": "collapsed", "weight": 1.0},
            {"edge_id": "t_ok1", "projection": "traversal", "source_id": "a", "target_id": "c", "status": "open", "weight": 2.0},
            {"edge_id": "t_ok2", "projection": "traversal", "source_id": "c", "target_id": "d", "status": "open", "weight": 3.0},
            # Causal chain a -> c -> d
            {"edge_id": "caus1", "projection": "causal", "explanatory_role": "efficient", "source_id": "a", "target_id": "c"},
            {"edge_id": "caus2", "projection": "causal", "explanatory_role": "efficient", "source_id": "c", "target_id": "d"},
        ],
    }

    idx = RustworkxGraphIndex.from_snapshot(snap)
    assert idx.has_cycle("containment") is True
    back = idx.containment_cycle_edges()
    assert len(back) >= 1

    # Cycle-safe ancestors/descendants must terminate cleanly with cyclic_fixedpoint receipt
    desc_rep = idx.descendants_report("a", projection="containment")
    assert desc_rep["cycle_detected"] is True
    assert "b" in desc_rep["descendants"]
    assert desc_rep["receipt"]["status"] == "cyclic_fixedpoint"

    # Open-only shortest path skips collapsed edge t_bad and takes a -> c -> d
    sp = idx.shortest_path_report("a", "d", require_open=True)
    assert sp["found"] is True
    assert sp["path"] == ["a", "c", "d"]
    assert sp["cost"] == 5.0
    assert sp["blocked_edges_skipped"] >= 1

    # Causal ripple propagates from a to c (hop 1) and d (hop 2)
    ripple = idx.causal_ripple("a", max_hops=3, projections=("causal",))
    affected_ids = set(ripple.get("affected_ids", []))
    layer_ids = {item["id"] for layer in ripple["layers"] for item in layer["nodes"]}
    assert affected_ids == layer_ids
    assert "c" in affected_ids and "d" in affected_ids


def test_builtin_apophatic_predication_guard_without_plugins() -> None:
    """`predication_policy == 'apophatic_only'` is natively enforced by CommandBus even with 0 plugins mounted."""
    from world_sandbox.runtime.command_bus import CommandBus

    store = SQLiteFactStore(":memory:")
    bus = CommandBus(store)
    bus.create_sandbox("sb_apophatic_native", title="Native Apophatic Guard Test")

    # 1. Create an apophatic_only handle + valid metaphor and negated claims -> commits cleanly with 0 plugins
    ok_res = bus.commit(
        "sb_apophatic_native",
        [
            {
                "command_type": "upsert_entity",
                "payload": {
                    "entity_id": "ineffable_source",
                    "name": "Transcendent Source",
                    "ontological_mode": "beyond_being",
                    "predication_policy": "apophatic_only",
                },
            },
            {
                "command_type": "add_claim",
                "payload": {
                    "claim_id": "cl_metaphor",
                    "subject_id": "ineffable_source",
                    "predicate": "radiates_like_beacon",
                    "value": "symbolic_light",
                    "source_id": "scribe_1",
                    "claim_kind": "metaphor",
                    "truth_value": "true",
                },
            },
            {
                "command_type": "add_claim",
                "payload": {
                    "claim_id": "cl_neg_pred",
                    "subject_id": "ineffable_source",
                    "predicate": "not_finite",
                    "value": True,
                    "source_id": "scribe_1",
                    "claim_kind": "literal",
                    "truth_value": "true",
                },
            },
            {
                "command_type": "add_claim",
                "payload": {
                    "claim_id": "cl_false_lit",
                    "subject_id": "ineffable_source",
                    "predicate": "has_mass",
                    "value": 100,
                    "source_id": "scribe_1",
                    "claim_kind": "literal",
                    "truth_value": "false",
                },
            },
        ],
    )
    assert ok_res["ok"] is True
    assert ok_res["committed"] is True

    # 2. Positive literal claim on apophatic_only handle -> blocked natively without any mounted plugin
    bad_claim = bus.commit(
        "sb_apophatic_native",
        [
            {
                "command_type": "add_claim",
                "payload": {
                    "claim_id": "cl_pos_forbidden",
                    "subject_id": "ineffable_source",
                    "predicate": "size_meters",
                    "value": 100,
                    "source_id": "scribe_1",
                    "claim_kind": "literal",
                    "truth_value": "true",
                },
            }
        ],
    )
    assert bad_claim["ok"] is False
    assert bad_claim["committed"] is False
    assert any(d["code"] == "APOPHATIC_POSITIVE_ASSERTION" for d in bad_claim["diagnostics"])
    assert bad_claim["receipt"]["status"] == "counterexample"

    # 3. Affirmative literal state assignment on apophatic_only handle -> also blocked natively
    bad_state = bus.rehearse(
        "sb_apophatic_native",
        [
            {
                "command_type": "set_state",
                "payload": {
                    "state_id": "st_pos_forbidden",
                    "entity_id": "ineffable_source",
                    "machine_id": "temperature",
                    "value": "hot",
                },
            }
        ],
    )
    assert bad_state["ok"] is False
    assert any(d["code"] == "APOPHATIC_POSITIVE_STATE" for d in bad_state["diagnostics"])

    # 4. Explicit exemption proof permits audited override
    exempt_res = bus.rehearse(
        "sb_apophatic_native",
        [
            {
                "command_type": "add_claim",
                "payload": {
                    "claim_id": "cl_pos_exempt",
                    "subject_id": "ineffable_source",
                    "predicate": "size_meters",
                    "value": 100,
                    "source_id": "scribe_1",
                    "claim_kind": "literal",
                    "truth_value": "true",
                },
            }
        ],
        exemption_proofs=[{"code": "APOPHATIC_POSITIVE_ASSERTION", "entity_id": "ineffable_source"}],
    )
    assert exempt_res["ok"] is True
    store.close()


def test_builtin_emanation_receptacle_and_common_invariants_without_plugins() -> None:
    """Emanation, quality-neutral receptacle, redaction leak, revision chain, and modal collapse work out-of-the-box with 0 plugins."""
    from world_sandbox.runtime.command_bus import CommandBus

    store = SQLiteFactStore(":memory:")
    bus = CommandBus(store)
    bus.create_sandbox("sb_common_builtin", title="Built-in Common Metaphysics Test")

    # Verify RegistrySet.default() ships emanation, participates_in, imprints_upon, mixture, sympathetic_resonance
    snap0 = store.snapshot("sb_common_builtin")
    default_contracts = snap0["registries"]["relation_contracts"]
    for cid in ("emanation", "participates_in", "imprints_upon", "mixture", "sympathetic_resonance"):
        assert cid in default_contracts
    default_modes = snap0["registries"]["ontological_modes"]
    for mid in ("beyond_being", "eternal_archetype", "receptacle_neutral"):
        assert mid in default_modes

    # 1. Emanation: non-depleting source -> downstream tier; destroying downstream does not harm source,
    #    but losing source flags EMANATION_SOURCE_LOST warning on active downstream
    res_setup = bus.commit(
        "sb_common_builtin",
        [
            {"command_type": "upsert_entity", "payload": {"entity_id": "src_origin", "name": "Apex Source"}},
            {"command_type": "upsert_entity", "payload": {"entity_id": "tier_child", "name": "Emanated Tier"}},
            {
                "command_type": "add_edge",
                "payload": {
                    "edge_id": "ed_eman_1",
                    "contract_id": "emanation",
                    "projection": "emanation",
                    "explanatory_role": "emanation",
                    "source_id": "src_origin",
                    "target_id": "tier_child",
                },
            },
            {
                "command_type": "upsert_entity",
                "payload": {
                    "entity_id": "neutral_canvas",
                    "name": "Quality-Neutral Medium",
                    "ontological_mode": "receptacle_neutral",
                },
            },
        ],
    )
    assert res_setup["ok"] is True

    # Losing sustaining source flags EMANATION_SOURCE_LOST warning
    res_src_lost = bus.rehearse(
        "sb_common_builtin",
        [
            {
                "command_type": "upsert_entity",
                "payload": {"entity_id": "src_origin", "name": "Apex Source", "in_world_exists": False},
            }
        ],
    )
    assert res_src_lost["ok"] is True  # warning does not block author drafts
    assert any(d["code"] == "EMANATION_SOURCE_LOST" for d in res_src_lost["diagnostics"])

    # 2. Mutating quality-neutral receptacle with persistent state is natively blocked (error)
    res_mut = bus.rehearse(
        "sb_common_builtin",
        [
            {
                "command_type": "set_state",
                "payload": {
                    "state_id": "st_bad_mut",
                    "entity_id": "neutral_canvas",
                    "machine_id": "thermal",
                    "value": "burning",
                },
            }
        ],
    )
    assert res_mut["ok"] is False
    assert any(d["code"] == "IMMUTABLE_RECEPTACLE_MUTATION" for d in res_mut["diagnostics"])

    # 3. RedactionMask leak, orphan revision, and unobserved modal collapse (while sparing paraconsistent_both)
    res_ep = bus.rehearse(
        "sb_common_builtin",
        [
            {"command_type": "upsert_entity", "payload": {"entity_id": "obs_regular", "name": "Witness"}},
            {"command_type": "upsert_entity", "payload": {"entity_id": "secret_obj", "name": "Veiled Object"}},
            {
                "command_type": "add_redaction",
                "payload": {"mask_id": "msk_1", "target_ids": ["secret_obj"], "mode": "full_redact"},
            },
            {
                "command_type": "add_claim",
                "payload": {
                    "claim_id": "cl_leak",
                    "subject_id": "secret_obj",
                    "predicate": "shape",
                    "value": "spherical",
                    "source_id": "obs_regular",
                    "claim_kind": "literal",
                },
            },
            {
                "command_type": "create_revision",
                "payload": {"revision_id": "rev_orphan", "parent_revision_id": "rev_missing_999"},
            },
            {
                "command_type": "add_claim",
                "payload": {
                    "claim_id": "cl_pot",
                    "subject_id": "tier_child",
                    "predicate": "outcome",
                    "value": "ascended",
                    "source_id": "obs_regular",
                    "modality": "potential",
                },
            },
            {
                "command_type": "add_claim",
                "payload": {
                    "claim_id": "cl_act",
                    "subject_id": "tier_child",
                    "predicate": "outcome",
                    "value": "ascended",
                    "source_id": "obs_regular",
                    "modality": "actual",
                },
            },
        ],
    )
    codes = {d["code"] for d in res_ep["diagnostics"]}
    assert "REDACTION_LEAK" in codes
    assert "ORPHAN_WORLD_REVISION" in codes
    assert "UNOBSERVED_MODAL_COLLAPSE" in codes
    store.close()
