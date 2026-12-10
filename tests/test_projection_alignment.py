"""Pure-Python alignment verification suite for WorldSandbox V3 projection layer."""

from __future__ import annotations

import unittest
from typing import Any

from world_sandbox.packs.standard.projection import (
    _evaluate_law_condition,
    _find_resource_field_value,
    _node_differs,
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
from world_sandbox.plugins.builtin.epistemic_hygiene import (
    evaluate as evaluate_epistemic_hygiene,
)
from world_sandbox.plugins.mechanics.dynamic_law_field import (
    evaluate as evaluate_dynamic_law_field,
)
from world_sandbox.writer.brief_compiler import compile_writing_brief


def _base_snapshot(**overrides: Any) -> dict[str, Any]:
    snap: dict[str, Any] = {
        "sandbox_id": "sb_align_test",
        "metadata": {},
        "registries": {},
        "branches": [
            {
                "branch_id": "main",
                "label": "Main",
                "parent_branch_id": None,
                "fork_at_time": None,
            }
        ],
        "revisions": [
            {
                "revision_id": "rev_0",
                "parent_revision_id": None,
                "at_time": 0.0,
                "label": "Initial",
                "branch_id": "main",
            }
        ],
        "manifolds": [],
        "scale_frames": [],
        "entities": [],
        "capabilities": [],
        "spatial_anchors": [],
        "states": [],
        "visual_bindings": [],
        "edges": [],
        "events": [],
        "claims": [],
        "redactions": [],
        "proper_time_steps": [],
        "scars": [],
        "morphisms": [],
        "law_bindings": [],
        "temporal_regimes": [],
        "derived_domains": [],
        "symbolic_collections": [],
    }
    snap.update(overrides)
    return snap


class TestProjectionAlignment(unittest.TestCase):
    # ------------------------------------------------------------------
    # 1. Multi-scale ScaleFrame + floating_origin + interior_scale_ratio + scale_ladders
    # ------------------------------------------------------------------
    def test_multiscale_frame_rebase_and_interior_ratio(self) -> None:
        snap = _base_snapshot(
            registries={
                "scale_ladders": {
                    "cosmic_to_room": {
                        "steps": ["sf_orbit", "sf_pocket"],
                        "unit_progression": ["km", "m"],
                    }
                }
            },
            scale_frames=[
                {
                    "frame_id": "sf_orbit",
                    "domain_id": "orbital",
                    "label": "Orbital Frame",
                    "scale_order": 6,
                    "unit_label": "km",
                    "meters_equivalent": 1000.0,
                    "floating_origin": [1000.0, 2000.0, -50.0],
                },
                {
                    "frame_id": "sf_pocket",
                    "domain_id": "pocket_dim",
                    "label": "Pocket Frame",
                    "scale_order": 0,
                    "unit_label": "m",
                    "meters_equivalent": 1.0,
                    "floating_origin": [10.0, 10.0, 0.0],
                },
            ],
            manifolds=[
                {
                    "manifold_id": "mf_pocket",
                    "domain_id": "pocket_dim",
                    "topology_mode": "physical",
                    "dimensions": 3,
                    "interior_scale_ratio": 12.5,
                }
            ],
            entities=[
                {"entity_id": "station", "name": "Orbital Station", "domain_id": "orbital"},
                {"entity_id": "tardis", "name": "Pocket Box", "domain_id": "pocket_dim"},
                {"entity_id": "custom_box", "name": "Custom Box", "domain_id": "default"},
                {"entity_id": "plain_rock", "name": "Plain Rock", "domain_id": "default"},
            ],
            capabilities=[
                {
                    "capability_id": "cap_tardis_c",
                    "entity_id": "tardis",
                    "capability_type": "Container",
                    "config": {},
                },
                {
                    "capability_id": "cap_custom_c",
                    "entity_id": "custom_box",
                    "capability_type": "Container",
                    "config": {"interior_scale_ratio": 42.0},
                },
            ],
            spatial_anchors=[
                {
                    "anchor_id": "a_station",
                    "entity_id": "station",
                    "domain_id": "orbital",
                    "scale_frame_id": "sf_orbit",
                    "coords": [1005.5, 2010.0, -45.0],
                    "valid_from": 0.0,
                },
                {
                    "anchor_id": "a_tardis",
                    "entity_id": "tardis",
                    "domain_id": "pocket_dim",
                    "coords": [13.0, 14.0, 2.0],
                    "valid_from": 0.0,
                },
                {
                    "anchor_id": "a_plain",
                    "entity_id": "plain_rock",
                    "domain_id": "default",
                    "coords": [1.0, 2.0, 3.0],
                    "valid_from": 0.0,
                },
            ],
        )

        scene = project_scene(snap, t=0.0)
        self.assertEqual(len(scene["scale_frames"]), 2)
        self.assertEqual(scene["scale_frames"][0]["frame_id"], "sf_orbit")
        self.assertIn("cosmic_to_room", scene["scale_ladders"])

        nodes = {n["id"]: n for n in scene["nodes"]}

        # Explicit scale_frame_id match + floating origin rebase
        st = nodes["station"]
        self.assertIsNotNone(st["scale_frame"])
        self.assertEqual(st["scale_frame"]["frame_id"], "sf_orbit")
        self.assertEqual(st["scale_frame"]["scale_order"], 6)
        self.assertEqual(st["scale_frame"]["unit_label"], "km")
        self.assertAlmostEqual(st["scale_frame"]["meters_equivalent"], 1000.0)
        self.assertEqual(st["scale_frame"]["floating_origin"], [1000.0, 2000.0, -50.0])
        self.assertEqual(st["rebased_coords"], [5.5, 10.0, 5.0])
        self.assertEqual(st["spatial_anchor"]["rebased_coords"], [5.5, 10.0, 5.0])

        # Domain-level fallback ScaleFrame + ManifoldSpec.interior_scale_ratio
        td = nodes["tardis"]
        self.assertIsNotNone(td["scale_frame"])
        self.assertEqual(td["scale_frame"]["frame_id"], "sf_pocket")
        self.assertEqual(td["rebased_coords"], [3.0, 4.0, 2.0])
        self.assertAlmostEqual(td["interior_scale_ratio"], 12.5)

        # Container capability config interior_scale_ratio override
        cb = nodes["custom_box"]
        self.assertAlmostEqual(cb["interior_scale_ratio"], 42.0)

        # No matching ScaleFrame
        pr = nodes["plain_rock"]
        self.assertIsNone(pr["scale_frame"])
        self.assertIsNone(pr["rebased_coords"])
        self.assertAlmostEqual(pr["interior_scale_ratio"], 1.0)

    # ------------------------------------------------------------------
    # 2. Observer lens & full_redact leak closure + claim latency + multiverse redaction
    # ------------------------------------------------------------------
    def test_full_redact_closes_all_scene_leaks(self) -> None:
        snap = _base_snapshot(
            scale_frames=[
                {
                    "frame_id": "sf_base",
                    "domain_id": "default",
                    "floating_origin": [1.0, 1.0, 0.0],
                }
            ],
            entities=[
                {"entity_id": "obs_mortal", "name": "Witness", "observer_class": "mortal"},
                {"entity_id": "vault", "name": "Vault"},
                {"entity_id": "secret_core", "name": "Secret Core", "attrs": {"code": "X99"}},
                {"entity_id": "inner_relic", "name": "Inner Relic"},
                {"entity_id": "guild", "name": "Guild"},
            ],
            capabilities=[
                {
                    "capability_id": "c_vault",
                    "entity_id": "vault",
                    "capability_type": "Container",
                },
                {
                    "capability_id": "c_guild_dist",
                    "entity_id": "guild",
                    "capability_type": "Distributed",
                    "config": {
                        "controlled_spaces": ["vault", "secret_core"],
                        "member_ids": ["obs_mortal", "secret_core"],
                    },
                },
                {
                    "capability_id": "c_secret_dist",
                    "entity_id": "secret_core",
                    "capability_type": "Distributed",
                    "config": {"controlled_spaces": ["vault"]},
                },
            ],
            spatial_anchors=[
                {
                    "anchor_id": "a_vault",
                    "entity_id": "vault",
                    "coords": [0.0, 0.0, 0.0],
                    "valid_from": 0.0,
                },
                {
                    "anchor_id": "a_secret",
                    "entity_id": "secret_core",
                    "container_id": "vault",
                    "scale_frame_id": "sf_base",
                    "coords": [5.0, 6.0, 0.0],
                    "valid_from": 0.0,
                },
                {
                    "anchor_id": "a_relic",
                    "entity_id": "inner_relic",
                    "container_id": "secret_core",
                    "coords": [5.0, 6.0, 1.0],
                    "valid_from": 0.0,
                },
            ],
            events=[
                {
                    "event_id": "ev_participant_secret",
                    "label": "Clandestine Handoff",
                    "scope_entity_id": "vault",
                    "participant_ids": ["obs_mortal", "secret_core"],
                    "occurred_at": 1.0,
                    "occurred_end": 2.0,
                },
                {
                    "event_id": "ev_public",
                    "label": "Public Shift",
                    "scope_entity_id": "vault",
                    "participant_ids": ["obs_mortal"],
                    "occurred_at": 1.0,
                    "occurred_end": 2.0,
                },
            ],
            redactions=[
                {
                    "mask_id": "msk_secret",
                    "target_ids": ["secret_core"],
                    "mode": "full_redact",
                    "observer_classes": ["mortal"],
                    "author_audit_visible": True,
                }
            ],
        )

        # Non-omniscient observer: zero leakage
        mortal_scene = project_scene(snap, t=1.5, observer_id="obs_mortal")
        m_nodes = {n["id"]: n for n in mortal_scene["nodes"]}
        sc = m_nodes["secret_core"]
        self.assertTrue(sc["observed_form"]["redacted"])
        self.assertEqual(sc["observed_form"]["redaction_mode"], "full_redact")
        self.assertIsNone(sc["spatial_anchor"])
        self.assertIsNone(sc["parent_id"])
        self.assertEqual(sc["children"], [])
        self.assertIsNone(sc["scale_frame"])
        self.assertIsNone(sc["rebased_coords"])
        self.assertEqual(sc["attrs"], {})
        self.assertEqual(sc["states"], {})
        self.assertEqual(sc["active_events"], [])

        # Neighboring nodes must not leak parent/child link to redacted entity
        self.assertNotIn("secret_core", m_nodes["vault"]["children"])
        self.assertIsNone(m_nodes["inner_relic"]["parent_id"])

        # Zones: must not appear in physical_ids
        self.assertNotIn("secret_core", mortal_scene["zones"]["physical_ids"])

        # Top-level containment_edges must not reference secret_core
        for ce in mortal_scene["containment_edges"]:
            self.assertNotEqual(ce["parent"], "secret_core")
            self.assertNotEqual(ce["child"], "secret_core")

        # Top-level distributed_footprints must omit secret_core entity & references
        fp_ids = {fp["entity_id"] for fp in mortal_scene["distributed_footprints"]}
        self.assertNotIn("secret_core", fp_ids)
        self.assertIn("guild", fp_ids)
        guild_fp = [fp for fp in mortal_scene["distributed_footprints"] if fp["entity_id"] == "guild"][0]
        self.assertNotIn("secret_core", guild_fp["space_ids"])
        self.assertNotIn("secret_core", guild_fp["member_ids"])

        # Top-level active_events must filter events whose participant_ids contain secret_core
        ev_ids = {ev["event_id"] for ev in mortal_scene["active_events"]}
        self.assertNotIn("ev_participant_secret", ev_ids)
        self.assertIn("ev_public", ev_ids)

        # Omniscient observer still sees everything
        omni_scene = project_scene(snap, t=1.5, observer_id="omniscient")
        o_nodes = {n["id"]: n for n in omni_scene["nodes"]}
        self.assertIsNotNone(o_nodes["secret_core"]["spatial_anchor"])
        self.assertEqual(o_nodes["secret_core"]["parent_id"], "vault")
        self.assertIn("secret_core", omni_scene["zones"]["physical_ids"])
        self.assertIn("ev_participant_secret", {ev["event_id"] for ev in omni_scene["active_events"]})

    def test_claim_modality_badge_respects_received_at_by_observer(self) -> None:
        snap = _base_snapshot(
            entities=[
                {"entity_id": "obs_alice", "name": "Alice", "observer_class": "mortal"},
                {"entity_id": "relic", "name": "Relic"},
            ],
            claims=[
                {
                    "claim_id": "cl_rumor",
                    "subject_id": "relic",
                    "predicate": "cursed",
                    "value": True,
                    "source_id": "scout",
                    "modality": "rumored",
                    "valid_from": 0.0,
                    "received_at_by_observer": {"obs_alice": 10.0},
                }
            ],
        )

        # Before receipt (t=5.0): non-omniscient observer must not see modality:rumored
        early = project_scene(snap, t=5.0, observer_id="obs_alice")
        early_relic = [n for n in early["nodes"] if n["id"] == "relic"][0]
        self.assertNotIn("modality:rumored", early_relic["badges"])

        # At/after receipt (t=10.0): observer sees modality:rumored
        received = project_scene(snap, t=10.0, observer_id="obs_alice")
        rec_relic = [n for n in received["nodes"] if n["id"] == "relic"][0]
        self.assertIn("modality:rumored", rec_relic["badges"])

        # Omniscient sees it even at t=5.0
        omni = project_scene(snap, t=5.0, observer_id="omniscient")
        omni_relic = [n for n in omni["nodes"] if n["id"] == "relic"][0]
        self.assertIn("modality:rumored", omni_relic["badges"])

    def test_multiverse_redaction_respects_branch_revision_window_and_bridges(self) -> None:
        snap = _base_snapshot(
            branches=[
                {"branch_id": "main", "label": "Main", "parent_branch_id": None, "fork_at_time": None},
                {"branch_id": "alt", "label": "Alt", "parent_branch_id": "main", "fork_at_time": 2.0},
            ],
            revisions=[
                {"revision_id": "rev_0", "parent_revision_id": None, "at_time": 0.0, "branch_id": "main"},
                {"revision_id": "rev_1", "parent_revision_id": "rev_0", "at_time": 5.0, "branch_id": "main"},
            ],
            entities=[
                {"entity_id": "obs_1", "name": "Observer", "observer_class": "mortal"},
                {"entity_id": "agent_a", "name": "Agent A"},
                {"entity_id": "agent_b", "name": "Agent B"},
            ],
            edges=[
                # Bridge involving agent_a in alt during [4, 8] -> masked in alt
                {
                    "edge_id": "br_masked_alt",
                    "source_branch_id": "main",
                    "source_id": "agent_b",
                    "target_branch_id": "alt",
                    "target_id": "agent_a",
                    "projection": "portal",
                    "valid_from": 4.0,
                    "valid_to": 8.0,
                },
                # Bridge outside redaction time window [0, 2] -> NOT masked
                {
                    "edge_id": "br_early_window",
                    "source_branch_id": "main",
                    "source_id": "agent_b",
                    "target_branch_id": "alt",
                    "target_id": "agent_a",
                    "projection": "portal",
                    "valid_from": 0.0,
                    "valid_to": 2.0,
                },
            ],
            proper_time_steps=[
                # Step on main at t=6.0 -> alt-only mask must NOT redact this
                {
                    "step_id": "st_main",
                    "entity_id": "agent_a",
                    "tau": 0.0,
                    "world_time": 6.0,
                    "branch_id": "main",
                    "coords": [1.0, 0.0, 0.0],
                    "label": "Main Step",
                },
                # Step on alt at t=6.0 -> inside alt mask window [4, 8], redacted
                {
                    "step_id": "st_alt_in",
                    "entity_id": "agent_a",
                    "tau": 1.0,
                    "world_time": 6.0,
                    "branch_id": "alt",
                    "coords": [2.0, 0.0, 0.0],
                    "label": "Alt Secret Step",
                },
                # Step on alt at t=1.0 -> outside window [4, 8], NOT redacted
                {
                    "step_id": "st_alt_out",
                    "entity_id": "agent_a",
                    "tau": 2.0,
                    "world_time": 1.0,
                    "branch_id": "alt",
                    "coords": [3.0, 0.0, 0.0],
                    "label": "Alt Early Step",
                },
            ],
            redactions=[
                {
                    "mask_id": "msk_alt_win",
                    "target_ids": ["agent_a"],
                    "mode": "full_redact",
                    "observer_classes": ["mortal"],
                    "branch_id": "alt",
                    "revision_id": "rev_1",
                    "valid_from": 4.0,
                    "valid_to": 8.0,
                }
            ],
        )

        # At rev_0: rev_1 mask is not visible yet -> both bridges & all 3 steps visible
        mv_rev0 = project_multiverse(snap, observer_id="obs_1", revision_id="rev_0")
        self.assertEqual(
            {b["edge_id"] for b in mv_rev0["cross_bridges"]},
            {"br_masked_alt", "br_early_window"},
        )
        ribbon_rev0 = [r for r in mv_rev0["proper_time_ribbons"] if r["entity_id"] == "agent_a"][0]
        self.assertEqual(len(ribbon_rev0["steps"]), 3)
        self.assertEqual(ribbon_rev0["name"], "Agent A")

        # At rev_1: alt mask active on [4, 8] -> br_masked_alt removed, br_early_window kept
        mv_rev1 = project_multiverse(snap, observer_id="obs_1", revision_id="rev_1")
        self.assertEqual(
            {b["edge_id"] for b in mv_rev1["cross_bridges"]},
            {"br_early_window"},
        )
        ribbon_rev1 = [r for r in mv_rev1["proper_time_ribbons"] if r["entity_id"] == "agent_a"][0]
        # st_alt_in (alt, t=6.0) is removed; st_main (main, t=6.0) & st_alt_out (alt, t=1.0) remain
        self.assertEqual(len(ribbon_rev1["steps"]), 2)
        self.assertEqual([s["label"] for s in ribbon_rev1["steps"]], ["Main Step", "Alt Early Step"])

    # ------------------------------------------------------------------
    # 3. project_slice late-entering entities & container_id/z/stratum + events fork_cutoffs & adaptive window
    # ------------------------------------------------------------------
    def test_project_slice_includes_late_entities_and_preserves_fields(self) -> None:
        snap = _base_snapshot(
            manifolds=[
                {
                    "manifold_id": "mf_4d",
                    "domain_id": "default",
                    "topology_mode": "physical",
                    "dimensions": 4,
                }
            ],
            entities=[
                {"entity_id": "room_a", "name": "Room A", "valid_from": 0.0},
                {"entity_id": "early_hero", "name": "Early Hero", "valid_from": 0.0},
                {"entity_id": "late_arrival", "name": "Late Arrival", "valid_from": 6.0},
            ],
            spatial_anchors=[
                {
                    "anchor_id": "a_early_0",
                    "entity_id": "early_hero",
                    "container_id": "room_a",
                    "coords": [0.0, 0.0, 1.5],
                    "stratum": 0,
                    "valid_from": 0.0,
                },
                {
                    "anchor_id": "a_late_1",
                    "entity_id": "late_arrival",
                    "container_id": "room_a",
                    "coords": [4.0, 5.0, 2.5],
                    "w_coords": [0.2],
                    "stratum": -1,
                    "valid_from": 6.0,
                },
                {
                    "anchor_id": "a_late_2",
                    "entity_id": "late_arrival",
                    "container_id": "room_a",
                    "coords": [8.0, 9.0, 3.5],
                    "w_coords": [0.2],
                    "stratum": -1,
                    "valid_from": 9.0,
                },
            ],
        )

        sl = project_slice(snap, axis="xyt", t_min=0.0, t_max=10.0, w_slice=0.0)
        late_pts = [p for p in sl["points"] if p["entity_id"] == "late_arrival"]
        self.assertEqual(len(late_pts), 2)
        self.assertEqual(late_pts[0]["container_id"], "room_a")
        self.assertAlmostEqual(late_pts[0]["z"], 2.5)
        self.assertEqual(late_pts[0]["stratum"], -1)

        late_segs = [s for s in sl["segments"] if s["entity_id"] == "late_arrival"]
        self.assertEqual(len(late_segs), 1)
        self.assertEqual(late_segs[0]["container_id"], "room_a")
        self.assertAlmostEqual(late_segs[0]["z"], 3.5)
        self.assertAlmostEqual(late_segs[0]["from_z"], 2.5)
        self.assertEqual(late_segs[0]["stratum"], -1)

        # Late entity also present in strata and w_sections
        strata_map = {st["stratum"]: st["entity_ids"] for st in sl["strata"]}
        self.assertIn("late_arrival", strata_map.get(-1, []))
        self.assertIn("late_arrival", {ws["entity_id"] for ws in sl["w_sections"]})

    def test_events_fork_cutoff_and_adaptive_window(self) -> None:
        snap = _base_snapshot(
            branches=[
                {"branch_id": "main", "label": "Main", "parent_branch_id": None, "fork_at_time": None},
                {"branch_id": "alt", "label": "Alt", "parent_branch_id": "main", "fork_at_time": 100.0},
            ],
            entities=[
                {"entity_id": "world", "name": "World", "valid_from": 0.0, "valid_to": 1000.0},
            ],
            events=[
                # Main event before fork (t=50), no occurred_end -> adaptive window = max(0.5, 1000*0.02) = 20.0
                {
                    "event_id": "ev_pre_fork",
                    "label": "Pre-Fork Milestone",
                    "scope_entity_id": "world",
                    "occurred_at": 50.0,
                    "branch_id": "main",
                },
                # Main event AFTER fork (t=200) -> must NOT leak into alt branch
                {
                    "event_id": "ev_post_fork_main",
                    "label": "Main Only Post-Fork",
                    "scope_entity_id": "world",
                    "occurred_at": 200.0,
                    "occurred_end": 250.0,
                    "branch_id": "main",
                },
            ],
        )

        # Adaptive window: span=1000 -> window=20.0, so at t=60.0 (50 + 10 <= 70) ev_pre_fork is still active
        # (under old hardcoded +0.5 it would have disappeared at t=50.6)
        scene_main_60 = project_scene(snap, t=60.0, branch_id="main")
        self.assertIn("ev_pre_fork", {e["event_id"] for e in scene_main_60["active_events"]})

        # Past adaptive window (t=75.0 > 70.0) it is inactive
        scene_main_75 = project_scene(snap, t=75.0, branch_id="main")
        self.assertNotIn("ev_pre_fork", {e["event_id"] for e in scene_main_75["active_events"]})

        # Fork cutoff: main's post-fork event at t=200..250 is visible on main, NOT on alt
        scene_main_220 = project_scene(snap, t=220.0, branch_id="main")
        self.assertIn("ev_post_fork_main", {e["event_id"] for e in scene_main_220["active_events"]})

        scene_alt_220 = project_scene(snap, t=220.0, branch_id="alt")
        self.assertNotIn("ev_post_fork_main", {e["event_id"] for e in scene_alt_220["active_events"]})

    # ------------------------------------------------------------------
    # 4. Enhanced _node_differs, added_in_revision, and project_temporal_diff transit info
    # ------------------------------------------------------------------
    def test_node_differs_and_added_in_revision(self) -> None:
        base_node = {
            "id": "e1",
            "name": "Hero",
            "in_world_exists": True,
            "ontological_mode": "existent",
            "states": {"hp": 100},
            "visual_binding": {"color": "#fff"},
            "attrs": {"title": "Squire"},
            "active_events": [],
            "grounding_status": "grounded",
            "contagion_effects": [],
            "capabilities": [],
            "zone": "physical",
            "spatial_anchor": {"coords": [0.0, 0.0, 0.0], "container_id": None, "stratum": 0, "precision": "exact", "w_coords": []},
        }
        self.assertFalse(_node_differs(base_node, dict(base_node)))

        for field, mutated in (
            ("attrs", {"title": "Knight"}),
            ("active_events", [{"event_id": "ev1"}]),
            ("grounding_status", "ungrounded_cascade"),
            ("contagion_effects", [{"source": "curse"}]),
            ("capabilities", [{"capability_type": "Agency"}]),
            ("zone", "conceptual"),
        ):
            mod_node = dict(base_node)
            mod_node[field] = mutated
            self.assertTrue(_node_differs(base_node, mod_node), f"_node_differs missed field: {field}")

        # Integration with project_scene compare_revision_id
        snap = _base_snapshot(
            revisions=[
                {"revision_id": "rev_0", "parent_revision_id": None, "at_time": 0.0, "branch_id": "main"},
                {"revision_id": "rev_1", "parent_revision_id": "rev_0", "at_time": 1.0, "branch_id": "main"},
            ],
            entities=[
                {"entity_id": "e_attr", "name": "Artifact", "attrs": {"tier": 1}, "revision_id": "rev_0"},
                {"entity_id": "e_attr", "name": "Artifact", "attrs": {"tier": 2}, "revision_id": "rev_1"},
                {"entity_id": "e_new", "name": "Newcomer", "revision_id": "rev_1"},
            ],
        )

        scene = project_scene(snap, t=2.0, revision_id="rev_1", compare_revision_id="rev_0")
        ghost_ids = {g["id"] for g in scene["ghost_nodes"]}
        self.assertIn("e_attr", ghost_ids)

        nodes = {n["id"]: n for n in scene["nodes"]}
        self.assertFalse(nodes["e_attr"]["added_in_revision"])
        self.assertTrue(nodes["e_new"]["added_in_revision"])
        self.assertIn("added_in_revision", nodes["e_new"]["badges"])

    def test_temporal_diff_transit_annotations(self) -> None:
        snap = _base_snapshot(
            entities=[
                {"entity_id": "city_a", "name": "City A"},
                {"entity_id": "city_b", "name": "City B"},
                {"entity_id": "courier", "name": "Courier"},
                {"entity_id": "static_voyager", "name": "Voyager"},
            ],
            spatial_anchors=[
                {
                    "anchor_id": "a_c_0",
                    "entity_id": "courier",
                    "coords": [0.0, 0.0, 0.0],
                    "precision": "in_transit",
                    "transit_from": "city_a",
                    "transit_to": "city_b",
                    "transit_progress": 0.2,
                    "valid_from": 0.0,
                    "valid_to": 5.0,
                },
                {
                    "anchor_id": "a_c_1",
                    "entity_id": "courier",
                    "coords": [5.0, 0.0, 0.0],
                    "precision": "in_transit",
                    "transit_from": "city_a",
                    "transit_to": "city_b",
                    "transit_progress": 0.8,
                    "valid_from": 5.0,
                    "valid_to": 10.0,
                },
                # Same coords, only transit_progress advances -> emits TRANSIT transition
                {
                    "anchor_id": "a_v_0",
                    "entity_id": "static_voyager",
                    "coords": [1.0, 1.0, 0.0],
                    "precision": "in_transit",
                    "transit_from": "city_a",
                    "transit_to": "city_b",
                    "transit_progress": 0.1,
                    "valid_from": 0.0,
                    "valid_to": 5.0,
                },
                {
                    "anchor_id": "a_v_1",
                    "entity_id": "static_voyager",
                    "coords": [1.0, 1.0, 0.0],
                    "precision": "in_transit",
                    "transit_from": "city_a",
                    "transit_to": "city_b",
                    "transit_progress": 0.6,
                    "valid_from": 5.0,
                    "valid_to": 10.0,
                },
            ],
        )

        diff = project_temporal_diff(snap, t_from=1.0, t_to=6.0)
        tr_by_id = {tr["entity_id"]: tr for tr in diff["transitions"]}

        self.assertIn("courier", tr_by_id)
        self.assertEqual(tr_by_id["courier"]["kind"], "SLIDE")
        c_tr = tr_by_id["courier"]["transit"]
        self.assertEqual(c_tr["transit_from"], "city_a")
        self.assertEqual(c_tr["transit_to"], "city_b")
        self.assertAlmostEqual(c_tr["transit_progress"], 0.8)
        self.assertAlmostEqual(c_tr["from_progress"], 0.2)
        self.assertAlmostEqual(c_tr["to_progress"], 0.8)

        self.assertIn("static_voyager", tr_by_id)
        self.assertEqual(tr_by_id["static_voyager"]["kind"], "TRANSIT")
        v_tr = tr_by_id["static_voyager"]["transit"]
        self.assertEqual(v_tr["transit_from"], "city_a")
        self.assertEqual(v_tr["transit_to"], "city_b")
        self.assertAlmostEqual(v_tr["transit_progress"], 0.6)

        traj_by_id = {tj["entity_id"]: tj for tj in diff["trajectories"]}
        self.assertTrue(any("transit" in pt for pt in traj_by_id["courier"]["points"]))


    # ------------------------------------------------------------------
    # 9. Dynamic branch merge projection (prefer_target / prefer_source / paraconsistent_union)
    # ------------------------------------------------------------------
    def test_dynamic_branch_merge_projection_policies(self) -> None:
        def _make_merge_snap(policy: str) -> dict[str, Any]:
            return _base_snapshot(
                branches=[
                    {"branch_id": "main", "label": "Main", "parent_branch_id": None, "fork_at_time": None},
                    {
                        "branch_id": "alt",
                        "label": "Alt",
                        "parent_branch_id": "main",
                        "fork_at_time": 2.0,
                        "merge_target_branch_id": "main",
                        "merge_at_time": 5.0,
                        "merge_policy": policy,
                    },
                ],
                entities=[
                    {"entity_id": "room_a", "name": "Room A", "branch_id": "main"},
                    {"entity_id": "room_b", "name": "Room B", "branch_id": "main"},
                    {"entity_id": "hero", "name": "Hero", "branch_id": "main"},
                    {"entity_id": "alt_relic", "name": "Alt Relic", "branch_id": "alt", "valid_from": 3.0},
                ],
                spatial_anchors=[
                    {
                        "anchor_id": "a_hero_main",
                        "entity_id": "hero",
                        "container_id": "room_a",
                        "coords": [1.0, 0.0, 0.0],
                        "branch_id": "main",
                        "valid_from": 3.0,
                    },
                    {
                        "anchor_id": "a_hero_alt",
                        "entity_id": "hero",
                        "container_id": "room_b",
                        "coords": [9.0, 0.0, 0.0],
                        "branch_id": "alt",
                        "valid_from": 3.0,
                    },
                    {
                        "anchor_id": "a_relic_alt",
                        "entity_id": "alt_relic",
                        "container_id": "room_b",
                        "coords": [5.0, 2.0, 0.0],
                        "branch_id": "alt",
                        "valid_from": 3.0,
                    },
                ],
                states=[
                    {
                        "state_id": "s_hero_main",
                        "entity_id": "hero",
                        "machine_id": "fate",
                        "value": "survived",
                        "branch_id": "main",
                        "valid_from": 3.0,
                    },
                    {
                        "state_id": "s_hero_alt",
                        "entity_id": "hero",
                        "machine_id": "fate",
                        "value": "fallen",
                        "branch_id": "alt",
                        "valid_from": 3.0,
                    },
                    {
                        "state_id": "s_relic_alt",
                        "entity_id": "alt_relic",
                        "machine_id": "charge",
                        "value": "full",
                        "branch_id": "alt",
                        "valid_from": 3.0,
                    },
                ],
            )

        # Before merge_at_time (t=4.0), alt_relic is not merged into main
        pre_scene = project_scene(_make_merge_snap("prefer_source"), t=4.0, branch_id="main")
        pre_nodes = {n["id"]: n for n in pre_scene["nodes"]}
        self.assertNotIn("alt_relic", pre_nodes)
        self.assertEqual(pre_nodes["hero"]["states"]["fate"], "survived")
        self.assertEqual(pre_nodes["hero"]["spatial_anchor"]["container_id"], "room_a")

        # After merge (t=6.0) with prefer_target: alt_relic merged in, hero keeps main state & anchor
        pt_scene = project_scene(_make_merge_snap("prefer_target"), t=6.0, branch_id="main")
        pt_nodes = {n["id"]: n for n in pt_scene["nodes"]}
        self.assertIn("alt_relic", pt_nodes)
        self.assertEqual(pt_nodes["alt_relic"]["states"]["charge"], "full")
        self.assertEqual(pt_nodes["alt_relic"]["spatial_anchor"]["container_id"], "room_b")
        self.assertEqual(pt_nodes["hero"]["states"]["fate"], "survived")
        self.assertEqual(pt_nodes["hero"]["spatial_anchor"]["container_id"], "room_a")

        # After merge (t=6.0) with prefer_source: alt overrides hero state & anchor
        ps_scene = project_scene(_make_merge_snap("prefer_source"), t=6.0, branch_id="main")
        ps_nodes = {n["id"]: n for n in ps_scene["nodes"]}
        self.assertIn("alt_relic", ps_nodes)
        self.assertEqual(ps_nodes["hero"]["states"]["fate"], "fallen")
        self.assertEqual(ps_nodes["hero"]["spatial_anchor"]["container_id"], "room_b")
        self.assertEqual(ps_nodes["hero"]["spatial_anchor"]["coords"], [9.0, 0.0, 0.0])

        # After merge (t=6.0) with paraconsistent_union: retains dual-truth markers & coexisting records
        pu_scene = project_scene(_make_merge_snap("paraconsistent_union"), t=6.0, branch_id="main")
        pu_nodes = {n["id"]: n for n in pu_scene["nodes"]}
        self.assertIn("alt_relic", pu_nodes)
        self.assertIn("modality:paraconsistent_both", pu_nodes["hero"]["badges"])
        coexist = pu_nodes["hero"]["paraconsistent_states"]["fate"]
        self.assertEqual(len(coexist), 2)
        self.assertEqual({c["value"] for c in coexist}, {"survived", "fallen"})
        self.assertEqual({c["branch_id"] for c in coexist}, {"main", "alt"})
        self.assertEqual(pu_scene["receipt"]["status"], "assumed_by_axiom")

        # Querying the source branch (alt) that declares merge_target_branch_id="main" after merge
        alt_view = project_scene(_make_merge_snap("prefer_target"), t=6.0, branch_id="alt")
        alt_nodes = {n["id"]: n for n in alt_view["nodes"]}
        self.assertEqual(alt_nodes["hero"]["states"]["fate"], "survived")
        self.assertEqual(alt_nodes["hero"]["spatial_anchor"]["container_id"], "room_a")

    def test_dynamic_branch_merge_idempotent_with_materialized_merge(self) -> None:
        from world_sandbox.api.sdk import WorldSandboxSDK

        with WorldSandboxSDK(":memory:") as sdk:
            sdk.create_sandbox("sb_mat_merge", title="Materialized Merge")
            sdk.add_entity("sb_mat_merge", "hero", "Hero")
            sdk.set_state("sb_mat_merge", "st_m", "hero", "fate", "survived", valid_from=0.0, branch_id="main")
            sdk.fork_branch("sb_mat_merge", "alt", parent_branch_id="main", fork_at_time=2.0)
            sdk.add_entity("sb_mat_merge", "alt_relic", "Alt Relic", branch_id="alt", valid_from=3.0)
            sdk.set_state("sb_mat_merge", "st_a", "hero", "fate", "fallen", valid_from=3.0, branch_id="alt")
            sdk.merge_branch(
                "sb_mat_merge",
                "alt",
                merge_target_branch_id="main",
                merge_at_time=5.0,
                merge_policy="paraconsistent_union",
                materialize_merge=True,
            )
            scene = sdk.view_scene("sb_mat_merge", t=6.0, branch_id="main")
            node_ids = [n["id"] for n in scene["nodes"]]
            self.assertEqual(node_ids.count("hero"), 1)
            self.assertEqual(node_ids.count("alt_relic"), 1)
            hero = next(n for n in scene["nodes"] if n["id"] == "hero")
            self.assertIn("modality:paraconsistent_both", hero["badges"])
            coexist = hero["paraconsistent_states"]["fate"]
            self.assertEqual(len(coexist), 2)
            self.assertEqual({c["value"] for c in coexist}, {"survived", "fallen"})

    # ------------------------------------------------------------------
    # 10. Cross-revision and cross-branch view_diff (projection, SDK, HTTP API)
    # ------------------------------------------------------------------
    def test_cross_revision_and_cross_branch_diff(self) -> None:
        snap = _base_snapshot(
            branches=[
                {"branch_id": "main", "label": "Main", "parent_branch_id": None, "fork_at_time": None},
                {"branch_id": "alt", "label": "Alt", "parent_branch_id": "main", "fork_at_time": 1.0},
            ],
            revisions=[
                {"revision_id": "rev_0", "parent_revision_id": None, "at_time": 0.0, "branch_id": "main"},
                {"revision_id": "rev_1", "parent_revision_id": "rev_0", "at_time": 2.0, "branch_id": "main"},
            ],
            entities=[
                {"entity_id": "room_1", "name": "Room 1", "branch_id": "main", "revision_id": "rev_0"},
                {"entity_id": "room_2", "name": "Room 2", "branch_id": "main", "revision_id": "rev_0"},
                {"entity_id": "hero", "name": "Hero", "branch_id": "main", "revision_id": "rev_0"},
                {"entity_id": "vanished", "name": "Vanished", "branch_id": "main", "revision_id": "rev_0"},
                {
                    "entity_id": "vanished",
                    "name": "Vanished",
                    "in_world_exists": False,
                    "branch_id": "main",
                    "revision_id": "rev_1",
                },
                {"entity_id": "added_in_r1", "name": "Added R1", "branch_id": "main", "revision_id": "rev_1"},
                {"entity_id": "alt_only", "name": "Alt Only", "branch_id": "alt", "revision_id": "rev_0"},
            ],
            spatial_anchors=[
                {
                    "anchor_id": "a_h_r0",
                    "entity_id": "hero",
                    "container_id": "room_1",
                    "coords": [0.0, 0.0, 0.0],
                    "branch_id": "main",
                    "revision_id": "rev_0",
                    "valid_from": 0.0,
                },
                {
                    "anchor_id": "a_h_r1",
                    "entity_id": "hero",
                    "container_id": "room_2",
                    "coords": [10.0, 0.0, 0.0],
                    "branch_id": "main",
                    "revision_id": "rev_1",
                    "valid_from": 0.0,
                },
            ],
            states=[
                {
                    "state_id": "s_h_r0",
                    "entity_id": "hero",
                    "machine_id": "mood",
                    "value": "calm",
                    "branch_id": "main",
                    "revision_id": "rev_0",
                    "valid_from": 0.0,
                },
                {
                    "state_id": "s_h_alt",
                    "entity_id": "hero",
                    "machine_id": "mood",
                    "value": "alert",
                    "branch_id": "alt",
                    "revision_id": "rev_0",
                    "valid_from": 2.0,
                },
            ],
        )

        # Cross-revision diff at same timestamp
        rev_diff = project_temporal_diff(
            snap,
            t_from=2.0,
            t_to=2.0,
            branch_id="main",
            revision_id="rev_0",
            to_revision_id="rev_1",
        )
        self.assertTrue(rev_diff["diff_scope"]["cross_revision"])
        self.assertFalse(rev_diff["diff_scope"]["cross_branch"])
        self.assertEqual(rev_diff["diff_scope"]["from_revision_id"], "rev_0")
        self.assertEqual(rev_diff["diff_scope"]["to_revision_id"], "rev_1")
        tr_rev = {tr["entity_id"]: tr for tr in rev_diff["transitions"]}
        self.assertEqual(tr_rev["added_in_r1"]["kind"], "ENTER")
        self.assertEqual(tr_rev["vanished"]["kind"], "EXIT")
        self.assertEqual(tr_rev["hero"]["kind"], "JUMP")
        self.assertEqual(tr_rev["hero"]["from_container"], "room_1")
        self.assertEqual(tr_rev["hero"]["to_container"], "room_2")
        self.assertIn("added_in_r1", rev_diff["summary"]["added"])
        self.assertIn("vanished", rev_diff["summary"]["removed"])
        self.assertIn("hero", rev_diff["summary"]["moved"])

        # Cross-branch diff
        br_diff = project_temporal_diff(
            snap,
            t_from=3.0,
            t_to=3.0,
            branch_id="main",
            revision_id="rev_0",
            to_branch_id="alt",
            to_revision_id="rev_0",
        )
        self.assertTrue(br_diff["diff_scope"]["cross_branch"])
        self.assertFalse(br_diff["diff_scope"]["cross_revision"])
        self.assertEqual(br_diff["diff_scope"]["from_branch_id"], "main")
        self.assertEqual(br_diff["diff_scope"]["to_branch_id"], "alt")
        tr_br = {tr["entity_id"]: tr for tr in br_diff["transitions"]}
        self.assertEqual(tr_br["alt_only"]["kind"], "ENTER")
        self.assertEqual(tr_br["hero"]["kind"], "MORPH")
        self.assertEqual(tr_br["hero"]["state_changes"]["mood"], {"from": "calm", "to": "alert"})

    def test_view_diff_cross_branch_via_sdk_and_http(self) -> None:
        import json
        import threading
        from urllib.request import urlopen
        from world_sandbox.api.sdk import WorldSandboxSDK
        from world_sandbox.api.server import WorldSandboxHTTPServer

        with WorldSandboxSDK(":memory:") as sdk:
            sdk.create_sandbox("sb_diff_http", title="Diff HTTP")
            sdk.add_entity("sb_diff_http", "hero", "Hero")
            sdk.set_state("sb_diff_http", "s0", "hero", "status", "idle", valid_from=0.0, branch_id="main")
            sdk.fork_branch("sb_diff_http", "alt", parent_branch_id="main", fork_at_time=1.0)
            sdk.set_state("sb_diff_http", "s1", "hero", "status", "active", valid_from=2.0, branch_id="alt")

            sdk_res = sdk.view_diff(
                "sb_diff_http",
                t_from=3.0,
                t_to=3.0,
                branch_id="main",
                to_branch_id="alt",
            )
            self.assertTrue(sdk_res["diff_scope"]["cross_branch"])
            self.assertEqual(sdk_res["transitions"][0]["kind"], "MORPH")

            srv = WorldSandboxHTTPServer(("127.0.0.1", 0), sdk, quiet=True)
            port = srv.server_address[1]
            t_srv = threading.Thread(target=srv.serve_forever, daemon=True)
            t_srv.start()
            try:
                url = (
                    f"http://127.0.0.1:{port}/api/sandboxes/sb_diff_http/view/diff"
                    "?t_from=3.0&t_to=3.0&branch_id=main&to_branch_id=alt"
                )
                with urlopen(url, timeout=5) as resp:
                    payload = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(payload["diff_scope"]["cross_branch"])
                self.assertEqual(payload["diff_scope"]["to_branch_id"], "alt")
                self.assertEqual(payload["transitions"][0]["state_changes"]["status"]["to"], "active")
            finally:
                srv.shutdown()
                srv.server_close()

    # ------------------------------------------------------------------
    # 11. Hyperedge projection in view_scene (branch/revision/time/full_redact)
    # ------------------------------------------------------------------
    def test_hyperedge_scene_projection_and_full_redact(self) -> None:
        snap = _base_snapshot(
            branches=[
                {"branch_id": "main", "label": "Main", "parent_branch_id": None, "fork_at_time": None},
                {"branch_id": "alt", "label": "Alt", "parent_branch_id": "main", "fork_at_time": 1.0},
            ],
            revisions=[
                {"revision_id": "rev_0", "parent_revision_id": None, "at_time": 0.0, "branch_id": "main"},
                {"revision_id": "rev_1", "parent_revision_id": "rev_0", "at_time": 2.0, "branch_id": "main"},
            ],
            entities=[
                {"entity_id": "obs_mortal", "name": "Witness", "observer_class": "mortal"},
                {"entity_id": "alice", "name": "Alice"},
                {"entity_id": "bob", "name": "Bob"},
                {"entity_id": "secret_agent", "name": "Secret Agent"},
            ],
            hyperedges=[
                {
                    "hyperedge_id": "he_treaty",
                    "contract_id": "tripartite_pact",
                    "role_bindings": {"signatory": ["alice", "bob"]},
                    "label": "Peace Pact",
                    "valid_from": 1.0,
                    "valid_to": 5.0,
                    "branch_id": "main",
                    "revision_id": "rev_0",
                    "metadata": {"clause": "non_aggression"},
                },
                {
                    "hyperedge_id": "he_secret_cabal",
                    "contract_id": "conspiracy",
                    "role_bindings": {"leader": ["secret_agent"], "member": ["alice"]},
                    "label": "Secret Cabal",
                    "valid_from": 0.0,
                    "valid_to": 10.0,
                    "branch_id": "main",
                    "revision_id": "rev_0",
                    "metadata": {"classified": True},
                },
                {
                    "hyperedge_id": "he_direct_masked",
                    "contract_id": "ritual",
                    "role_bindings": {"caster": ["alice", "bob"]},
                    "label": "Hidden Ritual",
                    "valid_from": 0.0,
                    "valid_to": 10.0,
                    "branch_id": "main",
                    "revision_id": "rev_0",
                    "metadata": {},
                },
                {
                    "hyperedge_id": "he_alt_only",
                    "contract_id": "alliance",
                    "role_bindings": {"ally": ["alice", "bob"]},
                    "label": "Alt Alliance",
                    "valid_from": 2.0,
                    "valid_to": 10.0,
                    "branch_id": "alt",
                    "revision_id": "rev_0",
                    "metadata": {},
                },
                {
                    "hyperedge_id": "he_rev1_only",
                    "contract_id": "retcon_pact",
                    "role_bindings": {"party": ["alice", "bob"]},
                    "label": "Rev1 Pact",
                    "valid_from": 0.0,
                    "valid_to": 10.0,
                    "branch_id": "main",
                    "revision_id": "rev_1",
                    "metadata": {},
                },
            ],
            redactions=[
                {
                    "mask_id": "rm_secret_ent",
                    "target_ids": ["secret_agent"],
                    "blocked_observers": ["obs_mortal"],
                    "mode": "full_redact",
                },
                {
                    "mask_id": "rm_direct_he",
                    "target_ids": ["he_direct_masked"],
                    "blocked_observers": ["obs_mortal"],
                    "mode": "full_redact",
                },
            ],
        )

        # Omniscient at main/rev_0/t=3.0 sees he_treaty, he_secret_cabal, he_direct_masked (not alt or rev_1)
        s_omni = project_scene(snap, t=3.0, branch_id="main", revision_id="rev_0", observer_id="omniscient")
        omni_by_id = {h["hyperedge_id"]: h for h in s_omni["active_hyperedges"]}
        self.assertEqual(set(omni_by_id.keys()), {"he_treaty", "he_secret_cabal", "he_direct_masked"})
        treaty = omni_by_id["he_treaty"]
        self.assertEqual(treaty["contract_id"], "tripartite_pact")
        self.assertEqual(treaty["role_bindings"], {"signatory": ["alice", "bob"]})
        self.assertEqual(treaty["label"], "Peace Pact")
        self.assertEqual(treaty["valid_from"], 1.0)
        self.assertEqual(treaty["valid_to"], 5.0)
        self.assertEqual(treaty["metadata"], {"clause": "non_aggression"})

        # Outside time window (t=6.0): he_treaty expires
        s_late = project_scene(snap, t=6.0, branch_id="main", revision_id="rev_0", observer_id="omniscient")
        self.assertNotIn("he_treaty", {h["hyperedge_id"] for h in s_late["active_hyperedges"]})

        # Revision rev_1 includes he_rev1_only
        s_rev1 = project_scene(snap, t=3.0, branch_id="main", revision_id="rev_1", observer_id="omniscient")
        self.assertIn("he_rev1_only", {h["hyperedge_id"] for h in s_rev1["active_hyperedges"]})

        # Branch alt includes he_alt_only
        s_alt = project_scene(snap, t=3.0, branch_id="alt", revision_id="rev_0", observer_id="omniscient")
        self.assertIn("he_alt_only", {h["hyperedge_id"] for h in s_alt["active_hyperedges"]})

        # Mortal observer: full_redact hides both participant-redacted (he_secret_cabal) and directly masked (he_direct_masked)
        s_mortal = project_scene(snap, t=3.0, branch_id="main", revision_id="rev_0", observer_id="obs_mortal")
        mortal_ids = {h["hyperedge_id"] for h in s_mortal["active_hyperedges"]}
        self.assertEqual(mortal_ids, {"he_treaty"})


    # ------------------------------------------------------------------
    # 12. _resolve_revisions triggered_by_event_id preservation
    # ------------------------------------------------------------------
    def test_resolve_revisions_preserves_triggered_by_event_id(self) -> None:
        snap = _base_snapshot(
            revisions=[
                {
                    "revision_id": "rev_0",
                    "parent_revision_id": None,
                    "at_time": 0.0,
                    "label": "Initial",
                    "branch_id": "main",
                    "triggered_by_event_id": None,
                },
                {
                    "revision_id": "rev_1",
                    "parent_revision_id": "rev_0",
                    "at_time": 5.0,
                    "label": "Retcon",
                    "branch_id": "main",
                    "triggered_by_event_id": "ev_retcon_cause",
                },
            ]
        )
        scene = project_scene(snap, t=5.0, revision_id="rev_1")
        revs = {r["revision_id"]: r for r in scene["revisions"]}
        self.assertIsNone(revs["rev_0"]["triggered_by_event_id"])
        self.assertEqual(revs["rev_1"]["triggered_by_event_id"], "ev_retcon_cause")

    # ------------------------------------------------------------------
    # 13. negation_only redaction closes eid, state, and event leaks
    # ------------------------------------------------------------------
    def test_negation_only_redaction_strips_eid_states_and_events(self) -> None:
        snap = _base_snapshot(
            entities=[
                {"entity_id": "obs_mortal", "name": "Witness", "observer_class": "mortal"},
                {"entity_id": "secret_eid_999", "name": "Unspoken Entity"},
            ],
            states=[
                {
                    "state_id": "st_1",
                    "entity_id": "secret_eid_999",
                    "machine_id": "aura",
                    "value": "radiant",
                    "valid_from": 0.0,
                }
            ],
            events=[
                {
                    "event_id": "ev_secret",
                    "label": "Hidden Act",
                    "scope_entity_id": "secret_eid_999",
                    "participant_ids": ["secret_eid_999"],
                    "occurred_at": 1.0,
                    "occurred_end": 3.0,
                }
            ],
            redactions=[
                {
                    "mask_id": "msk_neg",
                    "target_ids": ["secret_eid_999"],
                    "mode": "negation_only",
                    "observer_classes": ["mortal"],
                }
            ],
        )
        scene = project_scene(snap, t=2.0, observer_id="obs_mortal")
        node = {n["id"]: n for n in scene["nodes"]}["secret_eid_999"]
        self.assertEqual(node["observed_form"]["label_override"], "[REDACTED_NEGATION_ONLY]")
        self.assertNotIn("secret_eid_999", node["observed_form"]["label_override"])
        self.assertEqual(node["states"], {})
        self.assertEqual(node["active_events"], [])
        self.assertIn("negation_only", node["badges"])

    # ------------------------------------------------------------------
    # 14. project_provenance truncates lineage_history by revision_id & t and sorts by at_time
    # ------------------------------------------------------------------
    def test_project_provenance_lineage_truncation_and_sorting(self) -> None:
        snap = _base_snapshot(
            revisions=[
                {"revision_id": "rev_0", "parent_revision_id": None, "at_time": 0.0, "branch_id": "main"},
                {"revision_id": "rev_1", "parent_revision_id": "rev_0", "at_time": 2.0, "branch_id": "main"},
                {"revision_id": "rev_2", "parent_revision_id": "rev_1", "at_time": 8.0, "branch_id": "main"},
            ],
            entities=[
                {"entity_id": "sword", "name": "Sword", "valid_from": 0.0},
                {"entity_id": "ore", "name": "Ore", "valid_from": 0.0},
                {"entity_id": "shard_a", "name": "Shard A", "valid_from": 0.0},
            ],
            lineages=[
                {
                    "lineage_id": "lin_late_rev1",
                    "kind": "split",
                    "source_ids": ["sword"],
                    "target_ids": ["shard_a"],
                    "at_time": 6.0,
                    "branch_id": "main",
                    "revision_id": "rev_1",
                },
                {
                    "lineage_id": "lin_early_rev0",
                    "kind": "forged",
                    "source_ids": ["ore"],
                    "target_ids": ["sword"],
                    "at_time": 1.0,
                    "branch_id": "main",
                    "revision_id": "rev_0",
                },
                {
                    "lineage_id": "lin_future_rev2",
                    "kind": "reforged",
                    "source_ids": ["shard_a"],
                    "target_ids": ["sword"],
                    "at_time": 4.0,
                    "branch_id": "main",
                    "revision_id": "rev_2",
                },
            ],
        )
        # At rev_1, t=5.0: lin_future_rev2 (rev_2) and lin_late_rev1 (t=6.0 > 5.0) are excluded
        prov_r1_t5 = project_provenance(snap, entity_id="sword", branch_id="main", revision_id="rev_1", t=5.0)
        self.assertEqual([l["lineage_id"] for l in prov_r1_t5["lineage_history"]], ["lin_early_rev0"])

        # At rev_2, t=10.0: all 3 visible and strictly sorted by at_time (1.0, 4.0, 6.0)
        prov_r2_t10 = project_provenance(snap, entity_id="sword", branch_id="main", revision_id="rev_2", t=10.0)
        self.assertEqual(
            [l["lineage_id"] for l in prov_r2_t10["lineage_history"]],
            ["lin_early_rev0", "lin_future_rev2", "lin_late_rev1"],
        )

    # ------------------------------------------------------------------
    # 15. non_existent_active compatibility in _evaluate_law_condition & project_temporal_diff
    # ------------------------------------------------------------------
    def test_non_existent_active_law_condition_and_temporal_diff(self) -> None:
        entities_by_id = {
            "ghost_law": {
                "entity_id": "ghost_law",
                "in_world_exists": False,
                "ontological_mode": "non_existent_active",
            },
            "dead_plain": {
                "entity_id": "dead_plain",
                "in_world_exists": False,
                "ontological_mode": "existent",
            },
        }
        states = {"ghost_law": {"phase": "resonant"}, "dead_plain": {"phase": "resonant"}}
        self.assertTrue(
            _evaluate_law_condition(
                {"entity_id": "ghost_law", "state_machine": "phase", "equals": "resonant"},
                entities_by_id,
                states,
                {},
            )
        )
        self.assertFalse(
            _evaluate_law_condition(
                {"entity_id": "dead_plain", "state_machine": "phase", "equals": "resonant"},
                entities_by_id,
                states,
                {},
            )
        )

        # ENTER & EXIT transitions for non_existent_active entities
        snap = _base_snapshot(
            entities=[
                {
                    "entity_id": "phantom",
                    "name": "Phantom Presence",
                    "in_world_exists": False,
                    "ontological_mode": "non_existent_active",
                    "valid_from": 2.0,
                    "valid_to": 6.0,
                }
            ]
        )
        diff_enter = project_temporal_diff(snap, t_from=1.0, t_to=3.0)
        tr_enter = {tr["entity_id"]: tr for tr in diff_enter["transitions"]}
        self.assertIn("phantom", tr_enter)
        self.assertEqual(tr_enter["phantom"]["kind"], "ENTER")

        diff_exit = project_temporal_diff(snap, t_from=5.0, t_to=7.0)
        tr_exit = {tr["entity_id"]: tr for tr in diff_exit["transitions"]}
        self.assertIn("phantom", tr_exit)
        self.assertEqual(tr_exit["phantom"]["kind"], "EXIT")

    # ------------------------------------------------------------------
    # 16. _find_resource_field_value linear interpolation
    # ------------------------------------------------------------------
    def test_find_resource_field_value_linear_interpolation(self) -> None:
        # Inline samples
        caps_samples = [
            {
                "capability_type": "ResourceField",
                "config": {
                    "name": "mana",
                    "interpolation": "linear",
                    "samples": [{"t": 0.0, "value": 10.0}, {"t": 10.0, "value": 50.0}],
                },
            }
        ]
        self.assertAlmostEqual(_find_resource_field_value(caps_samples, "mana", t=2.5), 20.0)
        self.assertAlmostEqual(_find_resource_field_value(caps_samples, "mana", t=5.0), 30.0)
        self.assertAlmostEqual(_find_resource_field_value(caps_samples, "mana", t=15.0), 50.0)

        # Start/end value over [valid_from, valid_to]
        caps_span = [
            {
                "capability_type": "ResourceField",
                "valid_from": 0.0,
                "valid_to": 4.0,
                "config": {
                    "name": "heat",
                    "value": 100.0,
                    "end_value": 200.0,
                    "interpolation": "linear",
                },
            }
        ]
        self.assertAlmostEqual(_find_resource_field_value(caps_span, "heat", t=1.0), 125.0)
        self.assertTrue(
            _evaluate_law_condition(
                {"entity_id": "core", "resource_field": "heat", "min_value": 120.0, "max_value": 130.0},
                {"core": {"entity_id": "core", "in_world_exists": True}},
                {},
                {"core": caps_span},
                t=1.0,
            )
        )
        self.assertFalse(
            _evaluate_law_condition(
                {"entity_id": "core", "resource_field": "heat", "min_value": 160.0},
                {"core": {"entity_id": "core", "in_world_exists": True}},
                {},
                {"core": caps_span},
                t=1.0,
            )
        )

    # ------------------------------------------------------------------
    # 17. epistemic_hygiene plugin alignment (apophatic CN/EN + states/attrs + receptacle_neutral)
    # ------------------------------------------------------------------
    def test_epistemic_hygiene_apophatic_and_receptacle_neutral_alignment(self) -> None:
        snap = _base_snapshot(
            entities=[
                {
                    "entity_id": "the_one",
                    "name": "The One",
                    "predication_policy": "apophatic_only",
                    "attrs": {"非_有形": True, "color": "golden"},
                },
                {
                    "entity_id": "chora",
                    "name": "Chora Receptacle",
                    "ontological_mode": "receptacle_neutral",
                    "attrs": {"temperature": "warm"},
                },
            ],
            claims=[
                {
                    "claim_id": "c_zh_neg",
                    "subject_id": "the_one",
                    "predicate": "非_受造",
                    "value": True,
                    "truth_value": "true",
                    "claim_kind": "literal",
                    "source_id": "sage",
                },
                {
                    "claim_id": "c_en_pos",
                    "subject_id": "the_one",
                    "predicate": "has_mass",
                    "value": True,
                    "truth_value": "true",
                    "claim_kind": "literal",
                    "source_id": "sage",
                },
            ],
            states=[
                {
                    "state_id": "st_apo_ok",
                    "entity_id": "the_one",
                    "machine_id": "form",
                    "value": "无_形态",
                    "valid_from": 0.0,
                },
                {
                    "state_id": "st_apo_bad",
                    "entity_id": "the_one",
                    "machine_id": "mood",
                    "value": "wrathful",
                    "valid_from": 0.0,
                },
                {
                    "state_id": "st_chora_first",
                    "entity_id": "chora",
                    "machine_id": "phase",
                    "value": "solid",
                    "valid_from": 0.0,
                },
            ],
        )
        diags, _, receipt = evaluate_epistemic_hygiene(snap, {"t": 1.0, "branch_id": "main"})
        self.assertEqual(receipt.status, "counterexample")

        apophatic_diags = [d for d in diags if d.code == "APOPHATIC_POSITIVE_ASSERTION"]
        apophatic_msgs = " | ".join(d.message for d in apophatic_diags)
        # Chinese negated claim & state must NOT be flagged
        self.assertNotIn("c_zh_neg", apophatic_msgs)
        self.assertNotIn("非_有形", apophatic_msgs)
        self.assertNotIn("无_形态", apophatic_msgs)
        # Positive claim, positive state, and positive attr MUST be flagged
        self.assertIn("c_en_pos", apophatic_msgs)
        self.assertIn("mood=wrathful", apophatic_msgs)
        self.assertIn("attr:color", apophatic_msgs)

        # receptacle_neutral first state write AND first qualitative attr write MUST be flagged
        immut_diags = [d for d in diags if d.code == "IMMUTABLE_TARGET_MUTATION"]
        immut_msgs = " | ".join(d.message for d in immut_diags)
        self.assertIn("state:phase", immut_msgs)
        self.assertIn("attr:temperature", immut_msgs)

    # ------------------------------------------------------------------
    # 18. dynamic_law_field evaluates activation_condition on existing LawScopeBindings
    # ------------------------------------------------------------------
    def test_dynamic_law_field_evaluates_binding_activation_condition(self) -> None:
        snap = _base_snapshot(
            entities=[
                {"entity_id": "zone_x", "name": "Zone X"},
                {"entity_id": "beacon", "name": "Beacon"},
            ],
            capabilities=[
                {
                    "capability_id": "rf_flux",
                    "entity_id": "zone_x",
                    "capability_type": "ResourceField",
                    "scope_ref": "zone_x",
                    "valid_from": 0.0,
                    "config": {
                        "name": "flux",
                        "value": 95.0,
                        "activates_profile": "high_flux_law",
                        "threshold": 80.0,
                        "threshold_op": "gte",
                    },
                }
            ],
            states=[
                {
                    "state_id": "st_beacon",
                    "entity_id": "beacon",
                    "machine_id": "power",
                    "value": "offline",
                    "valid_from": 0.0,
                }
            ],
            law_bindings=[
                {
                    "law_binding_id": "lb_cond",
                    "source_handle_id": "beacon",
                    "scope_ref": "zone_x",
                    "rule_profile_id": "high_flux_law",
                    "active": True,
                    "valid_from": 0.0,
                    "activation_condition": {
                        "state": {"entity_id": "beacon", "machine_id": "power", "equals": "online"}
                    },
                }
            ],
        )
        # Condition fails (beacon is offline), so lb_cond is NOT active -> must recommend activation
        diags_off, props_off, _ = evaluate_dynamic_law_field(snap, {"t": 1.0, "branch_id": "main"})
        self.assertTrue(any(d.code == "LAW_FIELD_PROFILE_ACTIVATION_RECOMMENDED" for d in diags_off))
        self.assertTrue(any(p.command_type == "add_law_binding" for p in props_off))

        # When beacon is online, condition passes -> already_bound, no duplicate activation warning
        snap["states"][0]["value"] = "online"
        diags_on, props_on, _ = evaluate_dynamic_law_field(snap, {"t": 1.0, "branch_id": "main"})
        self.assertFalse(any(d.code == "LAW_FIELD_PROFILE_ACTIVATION_RECOMMENDED" for d in diags_on))
        self.assertFalse(any(p.command_type == "add_law_binding" for p in props_on))

    # ------------------------------------------------------------------
    # 19. brief_compiler Narrative Obligations tracking & anti-spoiler redaction
    # ------------------------------------------------------------------
    def test_brief_compiler_tracks_narrative_obligations_and_redaction(self) -> None:
        snap = _base_snapshot(
            entities=[
                {"entity_id": "obs_pov", "name": "POV Hero", "observer_class": "mortal"},
                {"entity_id": "secret_villain", "name": "Secret Villain"},
                {
                    "entity_id": "ob_ent_vow",
                    "name": "Ancient Oath",
                    "attrs": {
                        "obligation_status": "open",
                        "obligation_summary": "Return the key before eclipse.",
                        "due_at": 10.0,
                    },
                    "valid_from": 0.0,
                },
            ],
            obligations=[
                {
                    "obligation_id": "ob_top_open",
                    "title": "Unpaid Debt",
                    "summary": "Repay the ferryman.",
                    "status": "open",
                    "introduced_at": 1.0,
                    "due_at": 8.0,
                    "resolved_at": 9.0,  # future resolution at t=5.0 -> must stay OPEN at t=5.0
                    "entity_ids": ["obs_pov"],
                },
                {
                    "obligation_id": "ob_top_done",
                    "title": "Delivered Letter",
                    "summary": "Letter handed to courier.",
                    "status": "resolved",
                    "introduced_at": 0.0,
                    "resolved_at": 3.0,
                    "entity_ids": ["obs_pov"],
                },
                {
                    "obligation_id": "ob_secret",
                    "title": "Hidden Betrayal",
                    "summary": "Villain strikes at midnight.",
                    "status": "open",
                    "introduced_at": 1.0,
                    "entity_ids": ["secret_villain"],
                },
                {
                    "obligation_id": "ob_future",
                    "title": "Future Foreshadowing",
                    "summary": "Only introduced at t=12.",
                    "status": "open",
                    "introduced_at": 12.0,
                    "entity_ids": ["obs_pov"],
                },
            ],
            events=[
                {
                    "event_id": "ev_promise",
                    "label": "Bridge Promise",
                    "description": "Meet at the old bridge.",
                    "occurred_at": 2.0,
                    "participant_ids": ["obs_pov"],
                    "metadata": {"obligation": {"status": "open", "due_at": 6.0}},
                }
            ],
            claims=[
                {
                    "claim_id": "cl_prophecy",
                    "subject_id": "obs_pov",
                    "predicate": "prophecy_fulfilled",
                    "value": "pending",
                    "source_id": "oracle",
                    "occurred_at": 2.0,
                    "valid_from": 0.0,
                    "metadata": {"kind": "obligation", "obligation_status": "open"},
                }
            ],
            redactions=[
                {
                    "mask_id": "msk_villain",
                    "target_ids": ["secret_villain"],
                    "mode": "full_redact",
                    "observer_classes": ["mortal"],
                }
            ],
        )

        # At t=5.0 for mortal POV:
        # open: ob_top_open (resolved_at=9.0 > 5.0!), ev_promise, cl_prophecy, ob_ent_vow
        # resolved: ob_top_done
        # concealed: ob_secret (redacted), ob_future (t=12 > 5)
        brief_mortal = compile_writing_brief(snap, observer_id="obs_pov", t=5.0)
        open_ids = {o["obligation_id"] for o in brief_mortal["open_obligations"]}
        resolved_ids = {o["obligation_id"] for o in brief_mortal["resolved_obligations"]}

        self.assertEqual(open_ids, {"ob_top_open", "ev_promise", "cl_prophecy", "ob_ent_vow"})
        self.assertEqual(resolved_ids, {"ob_top_done"})
        self.assertNotIn("ob_secret", open_ids)
        self.assertNotIn("ob_future", open_ids)
        self.assertIn("## Open Narrative Obligations", brief_mortal["prompt_text"])
        self.assertIn("Repay the ferryman.", brief_mortal["prompt_text"])
        self.assertNotIn("Villain strikes at midnight.", brief_mortal["prompt_text"])

        # At t=9.5 for omniscient: ob_top_open is now resolved, ob_secret is visible
        brief_omni = compile_writing_brief(snap, observer_id="omniscient", t=9.5)
        omni_open_ids = {o["obligation_id"] for o in brief_omni["open_obligations"]}
        omni_resolved_ids = {o["obligation_id"] for o in brief_omni["resolved_obligations"]}
        self.assertIn("ob_top_open", omni_resolved_ids)
        self.assertIn("ob_secret", omni_open_ids)


    # ------------------------------------------------------------------
    # 17. Full-redact closure: Scene name & author_audit_visible=False
    # ------------------------------------------------------------------
    def test_full_redact_scene_name_and_author_audit_hidden(self) -> None:
        snap = _base_snapshot(
            entities=[
                {"entity_id": "obs_mortal", "name": "Mortal", "observer_class": "mortal"},
                {"entity_id": "secret_soft", "name": "Soft Secret", "attrs": {"k": "v1"}},
                {"entity_id": "secret_hard", "name": "Hard Secret", "attrs": {"k": "v2"}},
            ],
            spatial_anchors=[
                {"anchor_id": "a1", "entity_id": "secret_soft", "coords": [1.0, 2.0, 3.0], "valid_from": 0.0},
                {"anchor_id": "a2", "entity_id": "secret_hard", "coords": [4.0, 5.0, 6.0], "valid_from": 0.0},
            ],
            redactions=[
                {
                    "mask_id": "msk_soft",
                    "target_ids": ["secret_soft"],
                    "mode": "full_redact",
                    "observer_classes": ["mortal"],
                    "author_audit_visible": True,
                },
                {
                    "mask_id": "msk_hard",
                    "target_ids": ["secret_hard"],
                    "mode": "full_redact",
                    "observer_classes": ["mortal"],
                    "author_audit_visible": False,
                },
            ],
        )

        mortal_scene = project_scene(snap, t=1.0, observer_id="obs_mortal")
        m_nodes = {n["id"]: n for n in mortal_scene["nodes"]}
        self.assertIn("secret_soft", m_nodes)
        self.assertEqual(m_nodes["secret_soft"]["name"], "[REDACTED]")
        self.assertNotIn("secret_hard", m_nodes)
        self.assertNotIn("secret_hard", mortal_scene["zones"]["physical_ids"])
        self.assertNotIn("secret_hard", mortal_scene["zones"]["unanchored_ids"])

        omni_scene = project_scene(snap, t=1.0, observer_id="omniscient")
        o_nodes = {n["id"]: n for n in omni_scene["nodes"]}
        self.assertEqual(o_nodes["secret_soft"]["name"], "Soft Secret")

    # ------------------------------------------------------------------
    # 18. Ghost nodes redaction & ResidualScar exemption
    # ------------------------------------------------------------------
    def test_full_redact_ghost_nodes_respects_redaction_and_residual_scar(self) -> None:
        snap = _base_snapshot(
            revisions=[
                {"revision_id": "rev_0", "parent_revision_id": None, "at_time": 0.0},
                {"revision_id": "rev_1", "parent_revision_id": "rev_0", "at_time": 2.0},
            ],
            entities=[
                {"entity_id": "obs_plain", "name": "Plain", "observer_class": "mortal"},
                {"entity_id": "obs_scarred", "name": "Scarred", "observer_class": "mortal"},
                {
                    "entity_id": "secret_obj",
                    "name": "Forbidden Archive",
                    "attrs": {"code": "ALPHA-99"},
                    "revision_id": "rev_0",
                },
                {
                    "entity_id": "secret_vanish",
                    "name": "Erased Archive",
                    "attrs": {"code": "OMEGA-00"},
                    "revision_id": "rev_0",
                },
            ],
            spatial_anchors=[
                {"anchor_id": "a_so", "entity_id": "secret_obj", "coords": [9.0, 1.0, 0.0], "valid_from": 0.0, "revision_id": "rev_0"},
                {"anchor_id": "a_sv", "entity_id": "secret_vanish", "coords": [8.0, 2.0, 0.0], "valid_from": 0.0, "revision_id": "rev_0"},
            ],
            redactions=[
                {
                    "mask_id": "msk_r1_soft",
                    "target_ids": ["secret_obj"],
                    "mode": "full_redact",
                    "observer_classes": ["mortal"],
                    "author_audit_visible": True,
                    "revision_id": "rev_1",
                },
                {
                    "mask_id": "msk_r1_hard",
                    "target_ids": ["secret_vanish"],
                    "mode": "full_redact",
                    "observer_classes": ["mortal"],
                    "author_audit_visible": False,
                    "revision_id": "rev_1",
                },
            ],
            scars=[
                {
                    "scar_id": "sc_mem",
                    "observer_id": "obs_scarred",
                    "from_revision_id": "rev_0",
                    "to_revision_id": "rev_1",
                    "target_ids": ["secret_obj"],
                    "summary": "Remembers Forbidden Archive",
                }
            ],
        )

        # Plain mortal without scar: ghost_nodes must not leak rev_0 name/attrs/coords; hard-hidden ghost omitted
        plain_scene = project_scene(
            snap, t=3.0, revision_id="rev_1", compare_revision_id="rev_0", observer_id="obs_plain"
        )
        ghosts_plain = {g["id"]: g for g in plain_scene["ghost_nodes"]}
        self.assertNotIn("secret_vanish", ghosts_plain)
        if "secret_obj" in ghosts_plain:
            g_so = ghosts_plain["secret_obj"]
            self.assertEqual(g_so["name"], "[REDACTED]")
            self.assertEqual(g_so["attrs"], {})
            self.assertIsNone(g_so["spatial_anchor"])

        # Scarred mortal: retains rev_0 memory of secret_obj via ResidualScar
        scar_scene = project_scene(
            snap, t=3.0, revision_id="rev_1", compare_revision_id="rev_0", observer_id="obs_scarred"
        )
        ghosts_scar = {g["id"]: g for g in scar_scene["ghost_nodes"]}
        self.assertIn("secret_obj", ghosts_scar)
        self.assertEqual(ghosts_scar["secret_obj"]["name"], "Forbidden Archive")
        self.assertEqual(ghosts_scar["secret_obj"]["attrs"].get("code"), "ALPHA-99")

    # ------------------------------------------------------------------
    # 19. Temporal diff skips full_redact entities (no spurious JUMP/moved or coord leak)
    # ------------------------------------------------------------------
    def test_full_redact_temporal_diff_skips_spurious_jump_and_hides_coords(self) -> None:
        snap = _base_snapshot(
            revisions=[
                {"revision_id": "rev_0", "parent_revision_id": None, "at_time": 0.0},
                {"revision_id": "rev_1", "parent_revision_id": "rev_0", "at_time": 2.0},
            ],
            entities=[
                {"entity_id": "obs_mortal", "name": "Mortal", "observer_class": "mortal"},
                {"entity_id": "secret_base", "name": "Black Site", "revision_id": "rev_0"},
                {"entity_id": "public_rover", "name": "Rover", "revision_id": "rev_0"},
            ],
            spatial_anchors=[
                {"anchor_id": "a_sb", "entity_id": "secret_base", "coords": [42.0, 99.0, 0.0], "valid_from": 0.0},
                {"anchor_id": "a_r0", "entity_id": "public_rover", "coords": [0.0, 0.0, 0.0], "valid_from": 0.0, "valid_to": 2.0},
                {"anchor_id": "a_r1", "entity_id": "public_rover", "coords": [5.0, 0.0, 0.0], "valid_from": 2.0},
            ],
            redactions=[
                {
                    "mask_id": "msk_sb",
                    "target_ids": ["secret_base"],
                    "mode": "full_redact",
                    "observer_classes": ["mortal"],
                    "revision_id": "rev_1",
                }
            ],
        )

        diff = project_temporal_diff(
            snap,
            t_from=1.0,
            t_to=3.0,
            revision_id="rev_0",
            to_revision_id="rev_1",
            observer_id="obs_mortal",
        )
        tr_ids = {tr["entity_id"] for tr in diff["transitions"]}
        traj_ids = {tj["entity_id"] for tj in diff["trajectories"]}
        self.assertNotIn("secret_base", tr_ids)
        self.assertNotIn("secret_base", diff["summary"]["moved"])
        self.assertNotIn("secret_base", traj_ids)
        self.assertNotIn("Black Site", str(diff))
        self.assertIn("public_rover", tr_ids)
        self.assertIn("public_rover", diff["summary"]["moved"])

    # ------------------------------------------------------------------
    # 20. Entity lens full_redact closes raw_name, tags, substrate, reifies, stances, morphisms, proper_time, law_bindings, provenance
    # ------------------------------------------------------------------
    def test_full_redact_entity_lens_masks_all_sensitive_fields(self) -> None:
        snap = _base_snapshot(
            entities=[
                {"entity_id": "obs_mortal", "name": "Mortal", "observer_class": "mortal"},
                {
                    "entity_id": "secret_god",
                    "name": "True Name Azathoth",
                    "tags": ["cosmic", "forbidden"],
                    "substrate_binding": {"kind": "void_substrate", "ref": "sub_0"},
                    "reifies_ref": {"kind": "law", "id": "law_1"},
                    "attrs": {"secret": "yes"},
                },
            ],
            spatial_anchors=[
                {"anchor_id": "a_sg", "entity_id": "secret_god", "coords": [1.0, 1.0, 1.0], "valid_from": 0.0},
            ],
            stances=[
                {"stance_id": "st_1", "observer_id": "obs_mortal", "target_id": "secret_god", "stance": "fear"},
            ],
            morphisms=[
                {"morphism_id": "m_1", "source_id": "secret_god", "target_id": "obs_mortal", "kind": "perceptual_compression", "payload": {}},
            ],
            proper_time_steps=[
                {"step_id": "pt_1", "entity_id": "secret_god", "tau": 0.0, "world_time": 0.0, "coords": [1.0, 1.0, 1.0]},
            ],
            law_bindings=[
                {"binding_id": "lb_1", "source_handle_id": "secret_god", "scope_ref": "default", "law_id": "law_1", "active": True},
            ],
            redactions=[
                {
                    "mask_id": "msk_sg",
                    "target_ids": ["secret_god"],
                    "mode": "full_redact",
                    "observer_classes": ["mortal"],
                    "author_audit_visible": True,
                }
            ],
        )

        lens = project_entity_lens(snap, entity_id="secret_god", t=1.0, observer_id="obs_mortal")
        self.assertEqual(lens["entity"]["name"], "[REDACTED]")
        self.assertEqual(lens["entity"]["raw_name"], "[REDACTED]")
        self.assertEqual(lens["entity"]["tags"], [])
        self.assertIsNone(lens["entity"]["substrate_binding"])
        self.assertIsNone(lens["entity"]["reifies_ref"])
        self.assertEqual(lens["stances"], [])
        self.assertEqual(lens["morphisms"], [])
        self.assertEqual(lens["proper_time"], [])
        self.assertEqual(lens["law_bindings"], [])
        self.assertEqual(lens["provenance"]["entity_name"], "[REDACTED]")
        self.assertEqual(lens["provenance"]["physical_history"], [])
        self.assertEqual(lens["provenance"]["custody_history"], [])
        self.assertEqual(lens["provenance"]["lineage_history"], [])

        # Also verify author_audit_visible=False does not leak provenance when target_node is removed
        snap["redactions"][0]["author_audit_visible"] = False
        lens_hidden = project_entity_lens(snap, entity_id="secret_god", t=1.0, observer_id="obs_mortal")
        self.assertIsNone(lens_hidden["entity"])
        self.assertEqual(lens_hidden["provenance"]["entity_name"], "[REDACTED]")
        self.assertEqual(lens_hidden["provenance"]["physical_history"], [])

    # ------------------------------------------------------------------
    # 21. ProperTimeStep drives scene(axis_mode="proper_time"/"world_time") and diff
    # ------------------------------------------------------------------
    def test_proper_time_step_drives_scene_and_diff_retrograde_bullet(self) -> None:
        snap = _base_snapshot(
            entities=[
                {"entity_id": "wall", "name": "Wall", "entity_type": "room"},
                {"entity_id": "corridor", "name": "Corridor", "entity_type": "room"},
                {"entity_id": "gun", "name": "Gun", "entity_type": "room"},
                {"entity_id": "bullet", "name": "Inverted Bullet", "entity_type": "item"},
            ],
            proper_time_steps=[
                {"step_id": "pt_0", "entity_id": "bullet", "tau": 0.0, "world_time": 10.0, "coords": [10.0, 0.0, 0.0], "container_id": "wall"},
                {"step_id": "pt_1", "entity_id": "bullet", "tau": 5.0, "world_time": 5.0, "coords": [5.0, 0.0, 0.0], "container_id": "corridor"},
                {"step_id": "pt_2", "entity_id": "bullet", "tau": 10.0, "world_time": 0.0, "coords": [0.0, 0.0, 0.0], "container_id": "gun"},
            ],
        )

        # Proper-time axis: tau=2.5 interpolates between pt_0 (tau=0, x=10, wall) and pt_1 (tau=5, x=5, corridor)
        sc_tau = project_scene(snap, t=2.5, axis_mode="proper_time")
        b_tau = {n["id"]: n for n in sc_tau["nodes"]}["bullet"]
        self.assertAlmostEqual(b_tau["spatial_anchor"]["coords"][0], 7.5, places=5)
        self.assertEqual(b_tau["spatial_anchor"]["container_id"], "wall")
        self.assertEqual(b_tau["parent_id"], "wall")

        # World-time axis: t=2.5 interpolates between pt_2 (wt=0, x=0, gun) and pt_1 (wt=5, x=5, corridor)
        sc_wt = project_scene(snap, t=2.5, axis_mode="world_time")
        b_wt = {n["id"]: n for n in sc_wt["nodes"]}["bullet"]
        self.assertAlmostEqual(b_wt["spatial_anchor"]["coords"][0], 2.5, places=5)
        self.assertEqual(b_wt["spatial_anchor"]["container_id"], "gun")

        # Temporal diff in world_time: bullet moves gun [0,0,0] -> wall [10,0,0]
        diff_wt = project_temporal_diff(snap, t_from=0.0, t_to=10.0)
        b_tr_wt = [tr for tr in diff_wt["transitions"] if tr["entity_id"] == "bullet"][0]
        self.assertEqual(b_tr_wt["kind"], "JUMP")
        self.assertEqual(b_tr_wt["from_coords"], [0.0, 0.0, 0.0])
        self.assertEqual(b_tr_wt["to_coords"], [10.0, 0.0, 0.0])
        self.assertEqual(b_tr_wt["from_container"], "gun")
        self.assertEqual(b_tr_wt["to_container"], "wall")
        b_traj_wt = [tj for tj in diff_wt["trajectories"] if tj["entity_id"] == "bullet"][0]
        self.assertEqual(len(b_traj_wt["points"]), 3)

        # Temporal diff in proper_time: bullet moves wall [10,0,0] -> gun [0,0,0]
        diff_tau = project_temporal_diff(snap, t_from=0.0, t_to=10.0, axis_mode="proper_time")
        b_tr_tau = [tr for tr in diff_tau["transitions"] if tr["entity_id"] == "bullet"][0]
        self.assertEqual(b_tr_tau["from_coords"], [10.0, 0.0, 0.0])
        self.assertEqual(b_tr_tau["to_coords"], [0.0, 0.0, 0.0])
        self.assertEqual(b_tr_tau["from_container"], "wall")
        self.assertEqual(b_tr_tau["to_container"], "gun")

    # ------------------------------------------------------------------
    # 22. Five orthogonal projection isolation & boundary fixes
    # ------------------------------------------------------------------
    def test_five_orthogonal_projection_fixes(self) -> None:
        # 22a. unfold_fractal pads 2D coords to 3D without IndexError
        snap_frac = _base_snapshot(
            symbolic_collections=[
                {
                    "collection_id": "frac_2d",
                    "label": "2D Fractal",
                    "kind": "fractal_recursion",
                    "generator_spec": {"branching_factor": 2, "scale_ratio": 0.5},
                    "sparse_overrides": {
                        "": {"coords": [3.0, 4.0]},
                        "0": {"coords": [1.0, 2.0]},
                    },
                }
            ]
        )
        unfolded = unfold_fractal(snap_frac, generator_id="frac_2d", depth=2)
        self.assertGreaterEqual(len(unfolded["nodes"]), 3)
        for nd in unfolded["nodes"]:
            self.assertEqual(len(nd["coords"]), 3)

        # 22b. project_entity_lens filters proper_time_steps, derived_domains, temporal_regimes, manifolds by branch/rev
        snap_lens = _base_snapshot(
            branches=[
                {"branch_id": "main", "label": "Main", "parent_branch_id": None, "fork_at_time": None},
                {"branch_id": "alt", "label": "Alt", "parent_branch_id": "main", "fork_at_time": 5.0},
            ],
            revisions=[
                {"revision_id": "rev_0", "parent_revision_id": None, "at_time": 0.0},
                {"revision_id": "rev_1", "parent_revision_id": "rev_0", "at_time": 2.0},
            ],
            entities=[{"entity_id": "hero", "name": "Hero", "domain_id": "dom_a"}],
            proper_time_steps=[
                {"step_id": "pt_main", "entity_id": "hero", "tau": 0.0, "world_time": 1.0, "branch_id": "main", "revision_id": "rev_0"},
                {"step_id": "pt_alt", "entity_id": "hero", "tau": 1.0, "world_time": 6.0, "branch_id": "alt", "revision_id": "rev_0"},
                {"step_id": "pt_r1", "entity_id": "hero", "tau": 2.0, "world_time": 3.0, "branch_id": "main", "revision_id": "rev_1"},
            ],
            derived_domains=[
                {"domain_id": "dd_main", "host_ref": "hero", "branch_id": "main", "revision_id": "rev_0"},
                {"domain_id": "dd_alt", "host_ref": "hero", "branch_id": "alt", "revision_id": "rev_0"},
            ],
            temporal_regimes=[
                {"regime_id": "tr_alt", "domain_id": "dom_a", "regime": "atemporal", "branch_id": "alt", "revision_id": "rev_0"},
                {"regime_id": "tr_main", "domain_id": "dom_a", "regime": "linear", "branch_id": "main", "revision_id": "rev_0"},
            ],
            manifolds=[
                {"manifold_id": "mf_alt", "domain_id": "dom_a", "dimensions": 5, "branch_id": "alt", "revision_id": "rev_0"},
                {"manifold_id": "mf_main", "domain_id": "dom_a", "dimensions": 3, "branch_id": "main", "revision_id": "rev_0"},
            ],
        )
        lens_main_r0 = project_entity_lens(snap_lens, entity_id="hero", t=1.0, branch_id="main", revision_id="rev_0")
        self.assertEqual([s["step_id"] for s in lens_main_r0["proper_time"]], ["pt_main"])
        self.assertEqual([d["domain_id"] for d in lens_main_r0["derived_domains"]], ["dd_main"])
        self.assertEqual(lens_main_r0["temporal_regime"]["regime"], "linear")

        # 22c. project_provenance filters entity_names by _rec_allowed (no cross-branch pollution)
        snap_prov = _base_snapshot(
            branches=[
                {"branch_id": "main", "label": "Main", "parent_branch_id": None, "fork_at_time": None},
                {"branch_id": "alt", "label": "Alt", "parent_branch_id": "main", "fork_at_time": 2.0},
            ],
            entities=[
                {"entity_id": "relic", "name": "Main Relic", "branch_id": "main"},
                {"entity_id": "relic", "name": "Alt Cursed Relic", "branch_id": "alt"},
            ],
        )
        prov_main = project_provenance(snap_prov, entity_id="relic", branch_id="main")
        self.assertEqual(prov_main["entity_name"], "Main Relic")

        # 22d. project_factions deduplicates active_claims by claim_id & supports observer_id redaction
        snap_fac = _base_snapshot(
            revisions=[
                {"revision_id": "rev_0", "parent_revision_id": None, "at_time": 0.0},
                {"revision_id": "rev_1", "parent_revision_id": "rev_0", "at_time": 2.0},
            ],
            entities=[
                {"entity_id": "obs_mortal", "name": "Mortal", "observer_class": "mortal"},
                {"entity_id": "guild", "name": "Guild", "entity_type": "faction"},
                {"entity_id": "cabal", "name": "Secret Cabal", "entity_type": "faction"},
                {"entity_id": "member_a", "name": "Member A"},
            ],
            capabilities=[
                {"capability_id": "c1", "entity_id": "guild", "capability_type": "Distributed", "config": {"member_ids": ["member_a"]}},
                {"capability_id": "c2", "entity_id": "cabal", "capability_type": "Distributed", "config": {"member_ids": []}},
            ],
            claims=[
                {"claim_id": "cl_dup", "subject_id": "guild", "predicate": "stance", "value": "peace", "source_id": "member_a", "revision_id": "rev_0"},
                {"claim_id": "cl_dup", "subject_id": "guild", "predicate": "stance", "value": "war", "source_id": "member_a", "revision_id": "rev_1"},
            ],
            redactions=[
                {"mask_id": "msk_cabal", "target_ids": ["cabal"], "mode": "full_redact", "observer_classes": ["mortal"]},
            ],
        )
        fac_omni = project_factions(snap_fac, t=3.0, revision_id="rev_1")
        guild_entry = [g for g in fac_omni["groups"] if g["entity_id"] == "guild"][0]
        self.assertEqual(guild_entry["claims_count"], 1)
        self.assertIn("cabal", {g["entity_id"] for g in fac_omni["groups"]})

        fac_mortal = project_factions(snap_fac, t=3.0, revision_id="rev_1", observer_id="obs_mortal")
        self.assertNotIn("cabal", {g["entity_id"] for g in fac_mortal["groups"]})

        # 22e. project_order_window filters default_events by branch_id/revision_id & normalizes (lo, hi)
        snap_ord = _base_snapshot(
            branches=[
                {"branch_id": "main", "label": "Main", "parent_branch_id": None, "fork_at_time": None},
                {"branch_id": "alt", "label": "Alt", "parent_branch_id": "main", "fork_at_time": 5.0},
            ],
            revisions=[
                {"revision_id": "rev_0", "parent_revision_id": None, "at_time": 0.0},
                {"revision_id": "rev_1", "parent_revision_id": "rev_0", "at_time": 2.0},
            ],
            events=[
                {"event_id": "ev_main_r0", "label": "Main R0", "occurred_at": 3.0, "branch_id": "main", "revision_id": "rev_0"},
                {"event_id": "ev_main_r1", "label": "Main R1", "occurred_at": 4.0, "branch_id": "main", "revision_id": "rev_1"},
                {"event_id": "ev_alt_r0", "label": "Alt R0", "occurred_at": 6.0, "branch_id": "alt", "revision_id": "rev_0"},
            ],
        )
        ow = project_order_window(
            snap_ord, start=10.0, end=2.0, branch_id="main", revision_id="rev_0"
        )
        self.assertEqual(ow["start"], 2.0)
        self.assertEqual(ow["end"], 10.0)
        self.assertEqual([it["id"] for it in ow["items"]], ["ev_main_r0"])

if __name__ == "__main__":
    unittest.main(verbosity=2)
