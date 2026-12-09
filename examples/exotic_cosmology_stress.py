"""Example 9: Exotic Cosmology Full-Spectrum V3 Stress Harness.

Demonstrates:
- `atemporal` + `partial_order_pool` + `coupled_spacetime` TemporalRegimes.
- `WorldRevision` (`rev_0` -> `rev_1` ghost diff overlay!) + `ResidualScar` golden scar link
  on singularity observer.
- `RedactionMask` (hidden as `[REDACTED]` from mortal observer, visible in omniscient audit
  and exempt singularity observer).
- Observer `Morphism` switching: same entity rendered via `/render_plugins/world_tree_pulse.js`
  in higher/omniscient lens vs finite sphere in mortal lens with honest `lossy` receipt badge!
- `/render_plugins/vortex_fractal.js` + `coinductive_streaming` fractal generator with
  `sparse_overrides`.
- Dynamic `LawScopeBinding`, cross-domain `BridgeContract`, `apophatic_only` handle,
  `in_world_exists=False` active non-existent observer, `suspend` epistemic stance, and
  dense `OrderStructure`.
"""

from __future__ import annotations

from world_sandbox.api.sdk import WorldSandboxSDK


def build_exotic_cosmology_stress(sdk: WorldSandboxSDK) -> str:
    sid = "exotic_cosmology_stress"
    sdk.create_sandbox(
        sid,
        title="Exotic Cosmology Stress Harness",
        description=(
            "Full-spectrum V3 cosmology stress sandbox: atemporal & partial-order regimes, "
            "WorldRevision ghost diff + ResidualScar, RedactionMask, Observer Morphism switching, "
            "coinductive vortex fractal, dynamic LawScopeBinding, BridgeContract, apophatic handle, "
            "non-existent active observer, suspended judgment, and dense OrderStructure."
        ),
        exist_ok=True,
    )

    rev0_commands = [
        # Open registry entries
        {
            "command_type": "register_entity_type",
            "payload": {"key": "axial_cosmology", "spec": {"label": "Axial Cosmological Pillar"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "fractal_vortex", "spec": {"label": "Coinductive Vortex Engine"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "apophatic_boundary", "spec": {"label": "Apophatic Horizon"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "witness_observer", "spec": {"label": "Observer Lens Entity"}},
        },
        {
            "command_type": "register_rule_profile",
            "payload": {
                "key": "consensus_field_law",
                "spec": {"label": "Dynamic Consensus Field Constraint", "priority": 120},
            },
        },
        # Three heterogeneous TemporalRegimes
        {
            "command_type": "set_temporal_regime",
            "payload": {"domain_id": "domain_eternal", "regime": "atemporal", "time_dilation_rate": 0.0},
        },
        {
            "command_type": "set_temporal_regime",
            "payload": {"domain_id": "domain_pool", "regime": "partial_order_pool", "time_dilation_rate": 1.0},
        },
        {
            "command_type": "set_temporal_regime",
            "payload": {
                "domain_id": "domain_coupled",
                "regime": "coupled_spacetime",
                "time_dilation_rate": 1.0,
                "coupling_rule": {"metric": "lorentz_coupled", "cone_limit": 1.0},
            },
        },
        # Manifolds
        {
            "command_type": "add_manifold",
            "payload": {
                "manifold_id": "mf_coupled",
                "domain_id": "domain_coupled",
                "label": "Coupled Spacetime Sector",
                "topology_mode": "physical",
                "dimensions": 3,
                "bounded": True,
            },
        },
        {
            "command_type": "add_manifold",
            "payload": {
                "manifold_id": "mf_eternal_conceptual",
                "domain_id": "domain_eternal",
                "label": "Atemporal Conceptual Axis",
                "topology_mode": "conceptual",
                "dimensions": {"kind": "countable_infinite", "tier": "aleph_0", "rank": 1},
                "bounded": False,
            },
        },
        # Cross-domain BridgeContract preserving unmapped attributes as opaque dormant
        {
            "command_type": "add_bridge",
            "payload": {
                "bridge_id": "bridge_coupled_to_eternal",
                "source_domain": "domain_coupled",
                "target_domain": "domain_eternal",
                "mappings": {"momentum": "harmonic_rank", "phase_index": "ordinal_tier"},
                "unmapped_policy": "preserve_opaque_dormant",
                "fidelity": "approximate",
                "lossy_notes": ["Rest mass remains opaque dormant outside coupled spacetime."],
            },
        },
        # Dense OrderStructure
        {
            "command_type": "set_order_structure",
            "payload": {
                "order_id": "ord_dense_cosmology",
                "kind": "dense_interval",
                "items": [
                    {"id": "epoch_0", "order_key": 0.0, "label": "Axiom Genesis", "world_time": 0.0},
                    {"id": "epoch_mid", "order_key": 5.0, "label": "Retroactive Revision Point", "world_time": 5.0},
                    {"id": "epoch_end", "order_key": 10.0, "label": "Convergent Asymptote", "world_time": 10.0},
                ],
                "dense_rule": {"subdivision": "rational_bisection", "supports_infinite_refinement": True},
            },
        },
        # Observers: Singularity Witness, Mortal Scholar, and Active Non-Existent Null Watcher!
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "obs_singularity",
                "name": "Singularity Witness Veyl",
                "entity_type": "witness_observer",
                "domain_id": "domain_coupled",
                "focus_tier": "protagonist",
                "observer_class": "singularity_witness",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_veyl_agency", "entity_id": "obs_singularity", "capability_type": "Agency"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_veyl", "entity_id": "obs_singularity", "domain_id": "domain_coupled", "coords": [-5.2, 0.8, 2.4]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_veyl", "entity_id": "obs_singularity", "shape": "octahedron", "color": "#e3a72f", "scale": [0.95, 1.3, 0.95]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "obs_mortal",
                "name": "Mortal Cartographer Ira",
                "entity_type": "witness_observer",
                "domain_id": "domain_coupled",
                "focus_tier": "major",
                "observer_class": "mortal",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_ira_agency", "entity_id": "obs_mortal", "capability_type": "Agency"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_ira", "entity_id": "obs_mortal", "domain_id": "domain_coupled", "coords": [-5.0, 0.6, -2.4]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_ira", "entity_id": "obs_mortal", "shape": "sphere", "color": "#4f8d72", "scale": [0.8, 0.8, 0.8]},
        },
        # Active NON-EXISTENT in-world observer (`in_world_exists=False` + Agency!)
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "null_watcher",
                "name": "Unborn Null-Witness",
                "entity_type": "witness_observer",
                "domain_id": "domain_coupled",
                "in_world_exists": False,
                "ontological_mode": "non_existent_active",
                "observer_class": "null_witness",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_null_agency", "entity_id": "null_watcher", "capability_type": "Agency"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_null", "entity_id": "null_watcher", "domain_id": "domain_coupled", "coords": [5.4, 1.0, -3.2]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_null", "entity_id": "null_watcher", "shape": "ring", "color": "#a85c7a", "opacity": 0.62, "scale": [1.0, 1.0, 1.0]},
        },
        # Axial Pillar: rendered via /render_plugins/world_tree_pulse.js normally,
        # compressed via lossy Morphism to finite sphere for mortal observer!
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "axial_pillar",
                "name": "Luminous Axial Pillar",
                "entity_type": "axial_cosmology",
                "domain_id": "domain_coupled",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {
                "capability_id": "cap_pillar_field",
                "entity_id": "axial_pillar",
                "capability_type": "ResourceField",
                "config": {"name": "consensus_density", "value": 82.0, "unit": "coh"},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_pillar", "entity_id": "axial_pillar", "domain_id": "domain_coupled", "coords": [0.0, 1.4, 0.0]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_pillar_true",
                "entity_id": "axial_pillar",
                "visual_mode": "procedural_plugin",
                "plugin_url": "/render_plugins/world_tree_pulse.js",
                "color": "#3f8c7a",
                "scale": [1.4, 3.0, 1.4],
                "state_params": {"pulse_rate": 1.2},
            },
        },
        {
            "command_type": "add_morphism",
            "payload": {
                "morphism_id": "mor_pillar_mortal_lossy",
                "source_id": "axial_pillar",
                "target_observer_class": "mortal",
                "kind": "perceptual_compression",
                "fidelity": "lossy",
                "payload": {
                    "visual_mode": "parametric",
                    "shape": "sphere",
                    "color": "#8c7a64",
                    "scale": [1.2, 1.2, 1.2],
                    "label_override": "Finite Stone Monolith (Lossy View)",
                },
            },
        },
        # Vortex Fractal core using /render_plugins/vortex_fractal.js + coinductive_streaming
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "recursive_vortex_core",
                "name": "Coinductive Vortex Engine",
                "entity_type": "fractal_vortex",
                "domain_id": "domain_coupled",
                "focus_tier": "major",
                "attrs": {"fractal_generator_id": "vortex_coinductive_gen"},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_vortex", "entity_id": "recursive_vortex_core", "domain_id": "domain_coupled", "coords": [4.8, 1.2, 2.2]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_vortex",
                "entity_id": "recursive_vortex_core",
                "visual_mode": "procedural_plugin",
                "plugin_url": "/render_plugins/vortex_fractal.js",
                "color": "#2d8fa3",
                "scale": [1.6, 1.6, 1.6],
                "state_params": {"scale_ratio": 0.62, "spin": 1.15},
            },
        },
        {
            "command_type": "add_symbolic_collection",
            "payload": {
                "collection_id": "vortex_coinductive_gen",
                "label": "Recursive Vortex Gyre",
                "kind": "fractal_recursion",
                "cardinality": "infinite",
                "domain_id": "domain_coupled",
                "parent_id": "recursive_vortex_core",
                "member_template": {"entity_type": "fractal_vortex", "coinductive": True},
                "generator_spec": {
                    "branching_factor": 2,
                    "scale_ratio": 0.56,
                    "radial_spread": 2.3,
                    "label_prefix": "Vortex Ring",
                    "max_preview_depth": 5,
                },
                "sparse_overrides": {
                    "0/1": {"label": "Singularity Eddy [0/1]", "pinned": True},
                    "1/0": {"label": "Phase-Inverted Loop [1/0]", "polarity": "inverted"},
                },
            },
        },
        # Redacted Engine (hidden from obs_mortal, visible to omniscient & obs_singularity!)
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "veiled_engine",
                "name": "Censored Antimemetic Vault",
                "entity_type": "generic",
                "domain_id": "domain_coupled",
                "focus_tier": "major",
                "attrs": {"classification": "self_erasing_archive"},
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_veiled", "entity_id": "veiled_engine", "domain_id": "domain_coupled", "coords": [0.4, 0.8, 4.6]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_veiled", "entity_id": "veiled_engine", "shape": "box", "color": "#b83b4a", "scale": [1.2, 1.2, 1.2]},
        },
        {
            "command_type": "add_redaction",
            "payload": {
                "mask_id": "mask_veiled_engine",
                "target_ids": ["veiled_engine"],
                "mode": "full_redact",
                "observer_classes": ["mortal"],
                "exempt_observer_ids": ["obs_singularity"],
                "author_audit_visible": True,
                "reason": "Self-censoring conceptual hazard hidden from ordinary observers.",
            },
        },
        # Apophatic-only handle in elevated eternal conceptual zone + suspended judgment stance
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "unspeakable_horizon",
                "name": "Apophatic Horizon",
                "entity_type": "apophatic_boundary",
                "domain_id": "domain_eternal",
                "ontological_mode": "subsistent",
                "predication_policy": "apophatic_only",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_apophatic_c", "entity_id": "unspeakable_horizon", "capability_type": "Conceptual"},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_apophatic",
                "entity_id": "unspeakable_horizon",
                "visual_mode": "procedural_plugin",
                "plugin_url": "/render_plugins/conceptual_warp.js",
                "color": "#6f4e9c",
                "scale": [1.5, 1.5, 1.5],
            },
        },
        {
            "command_type": "add_stance",
            "payload": {
                "stance_id": "sta_mortal_suspend",
                "observer_id": "obs_mortal",
                "target_id": "unspeakable_horizon",
                "stance": "suspend",
                "summary": "Withholds both positive assertion and denial regarding the apophatic horizon.",
            },
        },
        # Spire & Herald that will be retroactively altered in rev_1!
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "sanctum_spire", "name": "Ivory Sanctum Spire", "entity_type": "generic", "domain_id": "domain_coupled", "focus_tier": "major"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_spire_rev0", "entity_id": "sanctum_spire", "domain_id": "domain_coupled", "coords": [-2.6, 0.9, -3.6]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_spire_rev0", "entity_id": "sanctum_spire", "shape": "prism", "color": "#d6c8a8", "scale": [1.1, 1.9, 1.1]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "erased_herald", "name": "Herald of the First Axiom", "entity_type": "generic", "domain_id": "domain_coupled"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_herald_rev0", "entity_id": "erased_herald", "domain_id": "domain_coupled", "coords": [-1.2, 0.7, -3.2]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_herald_rev0", "entity_id": "erased_herald", "shape": "cylinder", "color": "#58a3b8", "scale": [0.7, 1.2, 0.7]},
        },
        # Dynamic LawScopeBinding gated on axial_pillar consensus_density >= 50
        {
            "command_type": "add_law_binding",
            "payload": {
                "law_binding_id": "law_consensus_dampener",
                "source_handle_id": "axial_pillar",
                "scope_ref": "domain_coupled",
                "rule_profile_id": "consensus_field_law",
                "priority": 120,
                "conflict_policy": "priority_layered",
                "activation_condition": {
                    "entity_id": "axial_pillar",
                    "resource_field": "consensus_density",
                    "min_value": 50.0,
                },
                "parameters": {"threshold": 50.0, "mode": "stabilize_metric"},
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_grounding_horizon",
                "contract_id": "grounding",
                "source_id": "unspeakable_horizon",
                "target_id": "axial_pillar",
                "projection": "grounding",
                "explanatory_role": "atemporal_grounding",
            },
        },
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_axiom_rewrite",
                "label": "Retroactive Axiom Rewrite (rev_0 -> rev_1)",
                "scope_entity_id": "sanctum_spire",
                "participant_ids": ["obs_singularity", "sanctum_spire", "erased_herald"],
                "occurred_at": 5.0,
                "occurred_end": 6.5,
            },
        },
    ]

    res0 = sdk.commit(sid, rev0_commands)
    if not res0.get("committed"):
        raise RuntimeError(f"Failed to build rev_0 for {sid}: {res0.get('diagnostics')}")

    # Create WorldRevision rev_1 retroactively shifting sanctum_spire & erasing erased_herald!
    sdk.create_revision(
        sid,
        "rev_1",
        parent_revision_id="rev_0",
        at_time=5.0,
        triggered_by_event_id="ev_axiom_rewrite",
        label="Post-Rewrite Revision (rev_1)",
        branch_id="main",
        clone_parent=False,
    )

    rev1_commands = [
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "sanctum_spire",
                "name": "Obsidian Sanctum Spire (Rewritten)",
                "entity_type": "generic",
                "domain_id": "domain_coupled",
                "focus_tier": "major",
                "revision_id": "rev_1",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_spire_rev1",
                "entity_id": "sanctum_spire",
                "domain_id": "domain_coupled",
                "coords": [1.8, 1.3, -4.0],
                "revision_id": "rev_1",
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_spire_rev1",
                "entity_id": "sanctum_spire",
                "shape": "prism",
                "color": "#2f3e52",
                "scale": [1.2, 2.2, 1.2],
                "revision_id": "rev_1",
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "erased_herald",
                "name": "Herald of the First Axiom",
                "entity_type": "generic",
                "domain_id": "domain_coupled",
                "in_world_exists": False,
                "ontological_mode": "privation",
                "revision_id": "rev_1",
            },
        },
        # Golden ResidualScar retained by Singularity Witness across rev_0 -> rev_1!
        {
            "command_type": "add_scar",
            "payload": {
                "scar_id": "scar_veyl_spire",
                "observer_id": "obs_singularity",
                "from_revision_id": "rev_0",
                "to_revision_id": "rev_1",
                "target_ids": ["sanctum_spire", "erased_herald"],
                "decay_mode": "persistent",
                "summary": "Veyl remembers the Ivory Spire's prior coordinates and the erased Herald from rev_0.",
                "valid_from": 5.0,
                "revision_id": "rev_1",
            },
        },
    ]

    res1 = sdk.commit(sid, rev1_commands, revision_id="rev_1")
    if not res1.get("committed"):
        raise RuntimeError(f"Failed to build rev_1 for {sid}: {res1.get('diagnostics')}")
    return sid
