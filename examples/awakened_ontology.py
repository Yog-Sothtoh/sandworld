"""Example 8: Awakened Watershed, Decoupled Mineral Mind & Negative-Void Perforations.

Demonstrates:
- Living sentient mountain-river (`Container + Distributed + Agency` simultaneously!).
- Petroleum/bitumen deposit awakening into willful agency with decoupled `substrate_binding`.
- Myriad negative-void perforations (`Container(polarity="negative_void")` + `reifies_ref`
  + `SymbolicCollection(kind="intensional_infinite_set")`).
- Observer-effect `ObservationReadEvent` collapsing a `superposed` claim to `actual`.
"""

from __future__ import annotations

from world_sandbox.api.sdk import WorldSandboxSDK


def build_awakened_ontology(sdk: WorldSandboxSDK) -> str:
    sid = "awakened_ontology"
    sdk.create_sandbox(
        sid,
        title="Living Watershed & Negative Voids",
        description=(
            "A sentient river-watershed combining Container+Distributed+Agency, a shale bitumen "
            "deposit awakening via decoupled substrate_binding, negative-void stone perforations, "
            "and an observer-effect read event."
        ),
        exist_ok=True,
    )

    commands = [
        {
            "command_type": "register_entity_type",
            "payload": {"key": "living_watershed", "spec": {"label": "Sentient Geographic Body"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "awakened_deposit", "spec": {"label": "Awakened Mineral Mind"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "negative_void", "spec": {"label": "Reified Negative-Void Aperture"}},
        },
        {
            "command_type": "register_state_machine",
            "payload": {"key": "sentience", "spec": {"states": ["inert", "stirring", "awakened"]}},
        },
        # Regional terrain containers spanned by the living watershed
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "upper_gorge", "name": "Basalt Upper Gorge", "entity_type": "generic"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_gorge_c", "entity_id": "upper_gorge", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_gorge", "entity_id": "upper_gorge", "coords": [-5.2, 0.2, -2.2]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_gorge", "entity_id": "upper_gorge", "shape": "box", "color": "#4f7c6e", "opacity": 0.3, "scale": [1.5, 1.0, 1.5]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "delta_basin", "name": "Silt Delta Basin", "entity_type": "generic"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_delta_c", "entity_id": "delta_basin", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_delta", "entity_id": "delta_basin", "coords": [-4.4, 0.0, 3.0]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_delta", "entity_id": "delta_basin", "shape": "plate", "color": "#3d8594", "opacity": 0.34, "scale": [1.8, 0.8, 1.6]},
        },
        # Living sentient mountain-river: Container + Distributed + Agency simultaneously!
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "singing_watershed",
                "name": "Singing Mountain-River",
                "entity_type": "living_watershed",
                "focus_tier": "protagonist",
                "observer_class": "landscape_mind",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_river_cont",
                "entity_id": "singing_watershed",
                "capability_type": "Container",
                "config": {"is_living_interior": True},
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_river_dist",
                "entity_id": "singing_watershed",
                "capability_type": "Distributed",
                "config": {"controlled_spaces": ["upper_gorge", "delta_basin"], "member_ids": []},
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_river_agency", "entity_id": "singing_watershed", "capability_type": "Agency"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_river", "entity_id": "singing_watershed", "coords": [-4.8, 0.4, 0.4]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_river", "entity_id": "singing_watershed", "shape": "cylinder", "color": "#268ba3", "opacity": 0.65, "scale": [1.3, 1.0, 2.2]},
        },
        {
            "command_type": "add_edge",
            "payload": {"edge_id": "edge_river_gorge", "contract_id": "controls", "source_id": "singing_watershed", "target_id": "upper_gorge", "projection": "controls"},
        },
        {
            "command_type": "add_edge",
            "payload": {"edge_id": "edge_river_delta", "contract_id": "controls", "source_id": "singing_watershed", "target_id": "delta_basin", "projection": "controls"},
        },
        # Petroleum deposit awakening into willful mind with decoupled substrate_binding
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "bitumen_mind",
                "name": "Awakened Shale Bitumen Seam",
                "entity_type": "awakened_deposit",
                "focus_tier": "major",
                "observer_class": "mineral_mind",
                "substrate_binding": {
                    "substrate_id": "shale_seam_04",
                    "policy": "substrate_decoupled",
                    "awakened_at": 4.0,
                },
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_bitumen_agency",
                "entity_id": "bitumen_mind",
                "capability_type": "Agency",
                "valid_from": 4.0,
                "valid_to": 10.0,
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_bitumen", "entity_id": "bitumen_mind", "coords": [0.4, 0.0, 0.2], "stratum": -1},
        },
        {
            "command_type": "set_state",
            "payload": {"state_id": "st_bit_0", "entity_id": "bitumen_mind", "machine_id": "sentience", "value": "inert", "valid_from": 0.0, "valid_to": 4.0},
        },
        {
            "command_type": "set_state",
            "payload": {"state_id": "st_bit_1", "entity_id": "bitumen_mind", "machine_id": "sentience", "value": "awakened", "valid_from": 4.0, "valid_to": 10.0},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_bit_inert", "entity_id": "bitumen_mind", "shape": "box", "color": "#3c4147", "scale": [1.3, 0.7, 1.3], "valid_from": 0.0, "valid_to": 4.0},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_bit_awake", "entity_id": "bitumen_mind", "shape": "octahedron", "color": "#e39524", "scale": [1.4, 1.5, 1.4], "valid_from": 4.0, "valid_to": 10.0},
        },
        # Host limestone arch + reified negative-void perforations + SymbolicCollection
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "pumice_arch", "name": "Perforated Pumice Arch", "entity_type": "generic", "focus_tier": "major"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_arch_c", "entity_id": "pumice_arch", "capability_type": "Container", "config": {"polarity": "positive"}},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_arch", "entity_id": "pumice_arch", "coords": [5.2, 0.4, 0.0]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_arch", "entity_id": "pumice_arch", "shape": "box", "color": "#a8987c", "opacity": 0.34, "scale": [1.9, 1.4, 1.7]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "void_aperture_alpha",
                "name": "Negative-Void Aperture Alpha",
                "entity_type": "negative_void",
                "ontological_mode": "privation",
                "reifies_ref": {"kind": "complement", "host_id": "pumice_arch"},
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_void_a",
                "entity_id": "void_aperture_alpha",
                "capability_type": "Container",
                "config": {"polarity": "negative_void", "host_ref": "pumice_arch"},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_void_a", "entity_id": "void_aperture_alpha", "container_id": "pumice_arch", "coords": [4.8, 0.5, -0.5]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_void_a", "entity_id": "void_aperture_alpha", "shape": "ring", "color": "#8b4b9c", "opacity": 0.72, "scale": [0.85, 0.85, 0.85]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "void_aperture_beta",
                "name": "Negative-Void Aperture Beta",
                "entity_type": "negative_void",
                "ontological_mode": "privation",
                "reifies_ref": {"kind": "complement", "host_id": "pumice_arch"},
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_void_b",
                "entity_id": "void_aperture_beta",
                "capability_type": "Container",
                "config": {"polarity": "negative_void", "host_ref": "pumice_arch"},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_void_b", "entity_id": "void_aperture_beta", "container_id": "pumice_arch", "coords": [5.6, 0.5, 0.5]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_void_b", "entity_id": "void_aperture_beta", "shape": "ring", "color": "#8b4b9c", "opacity": 0.72, "scale": [0.85, 0.85, 0.85]},
        },
        {
            "command_type": "add_derived_domain",
            "payload": {
                "domain_id": "dom_void_complement",
                "op": "complement",
                "host_ref": "pumice_arch",
                "minus_refs": ["pumice_arch"],
                "metadata": {"description": "Perforated negative space carved out of solid stone host"},
            },
        },
        {
            "command_type": "add_symbolic_collection",
            "payload": {
                "collection_id": "myriad_void_perforations",
                "label": "Myriad Pumice Perforations",
                "kind": "intensional_infinite_set",
                "cardinality": "uncountable",
                "parent_id": "pumice_arch",
                "materialized_ids": ["void_aperture_alpha", "void_aperture_beta"],
                "member_template": {"polarity": "negative_void", "ontological_mode": "privation"},
            },
        },
        # Field naturalist whose ObservationReadEvent triggers collapse at t=4.0
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "field_naturalist",
                "name": "Naturalist Talia Wren",
                "entity_type": "generic",
                "focus_tier": "major",
                "observer_class": "researcher",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_talia_agency", "entity_id": "field_naturalist", "capability_type": "Agency"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_talia", "entity_id": "field_naturalist", "coords": [0.4, 0.6, 2.2], "stratum": 0},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_talia", "entity_id": "field_naturalist", "shape": "sphere", "color": "#2f8f7b", "scale": [0.75, 0.75, 0.75]},
        },
        {
            "command_type": "add_read_event",
            "payload": {
                "read_id": "read_bitumen_probe",
                "observer_id": "field_naturalist",
                "target_id": "bitumen_mind",
                "at_time": 4.0,
                "notes": "Acoustic core sampling triggers conscious response in deep bitumen seam.",
            },
        },
        {
            "command_type": "add_claim",
            "payload": {
                "claim_id": "cl_bitumen_superposed",
                "subject_id": "bitumen_mind",
                "predicate": "intentional_agency",
                "value": "uncertain",
                "source_id": "field_naturalist",
                "modality": "superposed",
                "truth_value": "unknown",
                "valid_from": 0.0,
                "valid_to": 4.0,
            },
        },
        {
            "command_type": "add_claim",
            "payload": {
                "claim_id": "cl_bitumen_collapsed",
                "subject_id": "bitumen_mind",
                "predicate": "intentional_agency",
                "value": "verified_willful_signal",
                "source_id": "field_naturalist",
                "modality": "actual",
                "truth_value": "true",
                "valid_from": 4.0,
                "valid_to": 10.0,
            },
        },
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_bitumen_awakening",
                "label": "Observer Read Triggers Bitumen Awakening",
                "scope_entity_id": "bitumen_mind",
                "participant_ids": ["bitumen_mind", "field_naturalist"],
                "occurred_at": 4.0,
                "occurred_end": 5.5,
            },
        },
    ]

    res = sdk.commit(sid, commands)
    if not res.get("committed"):
        raise RuntimeError(f"Failed to build {sid}: {res.get('diagnostics')}")
    return sid
