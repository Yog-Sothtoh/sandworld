"""Example 7: Parallel Multiverse Branches, Retrograde Time Travel & Dilation.

Demonstrates:
- Parallel `WorldBranch` fork (`main` -> `branch_ember` & `branch_frost`) and
  `paraconsistent_union` merge back into `main`.
- Cross-branch traversal portal bridge (`source_branch_id` -> `target_branch_id`).
- Protagonist `ProperTimeStep` (tau) worldline ribbon looping retrograde to coexist with
  younger self (`LineageRecord(kind="CLONE_OF")`), showing crimson dashed retrograde arrow
  in X-Y-T Slice lens.
- `TemporalRegime` with `time_dilation_rate=0.25`.
- Bounded metanarrative reflection entity (`plane_id="meta_narrative"`).
"""

from __future__ import annotations

from world_sandbox.api.sdk import WorldSandboxSDK


def build_multiverse_timetravel(sdk: WorldSandboxSDK) -> str:
    sid = "multiverse_timetravel"
    sdk.create_sandbox(
        sid,
        title="Braided Timelines & Retrograde Loop",
        description=(
            "Parallel WorldBranch forks and paraconsistent_union merge, cross-branch portal "
            "bridge, retrograde ProperTimeStep worldline coexisting with younger self, "
            "time dilation chamber, and bounded metanarrative mirror."
        ),
        exist_ok=True,
    )

    base_commands = [
        {
            "command_type": "register_entity_type",
            "payload": {"key": "chrononaut", "spec": {"label": "Time-Loop Traveler"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "temporal_hub", "spec": {"label": "Spacetime Anchor Chamber"}},
        },
        {
            "command_type": "register_entity_type",
            "payload": {"key": "meta_mirror", "spec": {"label": "Bounded Metanarrative Reflector"}},
        },
        # Time dilation regime on dilation_vault domain
        {
            "command_type": "set_temporal_regime",
            "payload": {
                "domain_id": "dilation_zone",
                "regime": "linear",
                "time_dilation_rate": 0.25,
                "metadata": {"note": "4 world ticks per 1 proper tick inside dilation vault"},
            },
        },
        # Containers
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "chronal_observatory", "name": "Chronal Observatory", "entity_type": "temporal_hub", "focus_tier": "major"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_obs_c", "entity_id": "chronal_observatory", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_obs", "entity_id": "chronal_observatory", "coords": [-4.2, 0.0, 0.0]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_obs", "entity_id": "chronal_observatory", "shape": "cylinder", "color": "#2f7889", "opacity": 0.34, "scale": [1.5, 1.1, 1.5]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "dilation_vault",
                "name": "Quarter-Time Dilation Vault (0.25x)",
                "entity_type": "temporal_hub",
                "domain_id": "dilation_zone",
                "focus_tier": "major",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_dil_c", "entity_id": "dilation_vault", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_dil", "entity_id": "dilation_vault", "domain_id": "dilation_zone", "coords": [4.2, 0.0, -1.8]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_dil", "entity_id": "dilation_vault", "shape": "ring", "color": "#c98b32", "opacity": 0.55, "scale": [1.6, 0.9, 1.6]},
        },
        {
            "command_type": "upsert_entity",
            "payload": {"entity_id": "bifurcation_gate", "name": "Bifurcation Archway", "entity_type": "temporal_hub"},
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_gate_c", "entity_id": "bifurcation_gate", "capability_type": "Container"},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_gate", "entity_id": "bifurcation_gate", "coords": [0.4, 0.0, 3.6]},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_gate", "entity_id": "bifurcation_gate", "shape": "torus", "color": "#7c58b0", "opacity": 0.5, "scale": [1.3, 1.1, 1.3]},
        },
        # Protagonist Chrononaut Kael & younger self coexisting after retrograde jump
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "chrononaut_kael",
                "name": "Chrononaut Kael (Elder Loop)",
                "entity_type": "chrononaut",
                "focus_tier": "protagonist",
                "observer_class": "chrononaut",
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_kael_agency", "entity_id": "chrononaut_kael", "capability_type": "Agency"},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_kael", "entity_id": "chrononaut_kael", "shape": "octahedron", "color": "#2892a8", "scale": [0.9, 1.2, 0.9]},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_kael_0", "entity_id": "chrononaut_kael", "container_id": "chronal_observatory", "coords": [-4.0, 0.6, 0.2], "valid_from": 0.0, "valid_to": 3.0},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_kael_1", "entity_id": "chrononaut_kael", "container_id": "bifurcation_gate", "coords": [0.4, 0.6, 3.5], "valid_from": 3.0, "valid_to": 6.5},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_kael_2", "entity_id": "chrononaut_kael", "container_id": "dilation_vault", "coords": [4.0, 0.6, -1.7], "valid_from": 6.5, "valid_to": 10.0},
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "chrononaut_kael_younger",
                "name": "Kael (Earlier Worldline Instance)",
                "entity_type": "chrononaut",
                "focus_tier": "major",
                "observer_class": "chrononaut",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_kael_y", "entity_id": "chrononaut_kael_younger", "container_id": "chronal_observatory", "coords": [-4.5, 0.6, -0.4], "valid_from": 1.5, "valid_to": 5.0},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {"binding_id": "vb_kael_y", "entity_id": "chrononaut_kael_younger", "shape": "sphere", "color": "#58b08a", "scale": [0.75, 0.75, 0.75]},
        },
        {
            "command_type": "add_lineage",
            "payload": {
                "lineage_id": "lin_kael_self_loop",
                "kind": "CLONE_OF",
                "source_ids": ["chrononaut_kael_younger"],
                "target_ids": ["chrononaut_kael"],
                "at_time": 2.0,
                "metadata": {"coexistence_mode": "proper_time_self_encounter"},
            },
        },
        # Bounded metanarrative reflection entity in conceptual zone
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "chronicle_mirror",
                "name": "Bounded Chronicle Reflection (Depth 1/2)",
                "entity_type": "meta_mirror",
                "plane_id": "meta_narrative",
                "attrs": {"reflection_depth": 1, "max_reflection_depth": 2},
            },
        },
        {
            "command_type": "add_capability",
            "payload": {"capability_id": "cap_mirror_conc", "entity_id": "chronicle_mirror", "capability_type": "Conceptual"},
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_mirror",
                "entity_id": "chronicle_mirror",
                "visual_mode": "procedural_plugin",
                "plugin_url": "/render_plugins/conceptual_warp.js",
                "color": "#8b63c7",
                "scale": [1.3, 1.3, 1.3],
            },
        },
        # ProperTimeStep ribbon with explicit RETROGRADE world_time jump (t=6.0 -> t=2.0)!
        {
            "command_type": "add_proper_time_step",
            "payload": {"step_id": "tau_kael_0", "entity_id": "chrononaut_kael", "tau": 0.0, "world_time": 0.0, "branch_id": "main", "coords": [-4.0, 0.6, 0.2], "label": "Departure"},
        },
        {
            "command_type": "add_proper_time_step",
            "payload": {"step_id": "tau_kael_1", "entity_id": "chrononaut_kael", "tau": 1.0, "world_time": 3.0, "branch_id": "main", "coords": [-1.2, 0.8, 2.4], "label": "Fork Approach"},
        },
        {
            "command_type": "add_proper_time_step",
            "payload": {"step_id": "tau_kael_2", "entity_id": "chrononaut_kael", "tau": 2.0, "world_time": 6.0, "branch_id": "main", "coords": [0.4, 0.6, 3.5], "label": "Apex Before Jump"},
        },
        {
            "command_type": "add_proper_time_step",
            "payload": {"step_id": "tau_kael_3_retro", "entity_id": "chrononaut_kael", "tau": 3.0, "world_time": 2.0, "branch_id": "main", "coords": [-4.2, 0.9, -0.1], "label": "Retrograde Self-Encounter"},
        },
        {
            "command_type": "add_proper_time_step",
            "payload": {"step_id": "tau_kael_4_ember", "entity_id": "chrononaut_kael", "tau": 4.0, "world_time": 5.0, "branch_id": "branch_ember", "coords": [1.8, 1.1, 1.5], "label": "Ember Branch Crossing"},
        },
        {
            "command_type": "add_proper_time_step",
            "payload": {"step_id": "tau_kael_5_merged", "entity_id": "chrononaut_kael", "tau": 5.0, "world_time": 8.5, "branch_id": "main", "coords": [4.0, 0.6, -1.7], "label": "Post-Merge Dilation Vault"},
        },
    ]

    res = sdk.commit(sid, base_commands)
    if not res.get("committed"):
        raise RuntimeError(f"Failed to build base {sid}: {res.get('diagnostics')}")

    # Fork branch_ember at t=3.0 and branch_frost at t=4.5
    sdk.fork_branch(sid, "branch_ember", parent_branch_id="main", fork_at_time=3.0, label="Ember Divergence", copy_state=True)
    sdk.fork_branch(sid, "branch_frost", parent_branch_id="main", fork_at_time=4.5, label="Frost Divergence", copy_state=False)

    # Branch-specific divergent facts + cross-branch portal bridge
    branch_cmds = [
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "ember_beacon",
                "name": "Ember Branch Beacon",
                "entity_type": "temporal_hub",
                "branch_id": "branch_ember",
            },
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_ember_beacon",
                "entity_id": "ember_beacon",
                "coords": [2.2, 0.8, 1.2],
                "branch_id": "branch_ember",
                "valid_from": 3.0,
                "valid_to": 8.0,
            },
        },
        {
            "command_type": "add_visual_binding",
            "payload": {
                "binding_id": "vb_ember_beacon",
                "entity_id": "ember_beacon",
                "shape": "prism",
                "color": "#d95b38",
                "scale": [1.0, 1.3, 1.0],
                "branch_id": "branch_ember",
            },
        },
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_cross_branch_portal",
                "contract_id": "traversal",
                "source_id": "bifurcation_gate",
                "target_id": "ember_beacon",
                "source_branch_id": "main",
                "target_branch_id": "branch_ember",
                "projection": "traversal",
                "status": "open",
                "valid_from": 3.5,
                "valid_to": 8.0,
            },
        },
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_retro_encounter",
                "label": "Retrograde Self-Encounter at Observatory",
                "scope_entity_id": "chronal_observatory",
                "participant_ids": ["chrononaut_kael", "chrononaut_kael_younger"],
                "occurred_at": 2.0,
                "occurred_end": 2.8,
                "explanatory_role": "retrocausal",
            },
        },
    ]
    res2 = sdk.commit(sid, branch_cmds, branch_id="branch_ember")
    if not res2.get("committed"):
        raise RuntimeError(f"Failed to commit branch cmds for {sid}: {res2.get('diagnostics')}")

    # Paraconsistent union merge of branch_ember back into main at t=7.5!
    sdk.merge_branch(
        sid,
        "branch_ember",
        merge_target_branch_id="main",
        merge_policy="paraconsistent_union",
        merge_at_time=7.5,
        materialize_merge=True,
    )
    return sid
