"""End-to-end SDK & HTTP API integration tests for executable Layer 0 kernel cascades.

Zone A pure test suite (zero IP/work/geography/philosophy/provider tokens):
1. Sustaining anchor deactivation -> dependent pillar ungrounded cascade -> LawScopeBinding
   auto-deactivation -> TemporalRegime auto-reversion (coupled_spacetime -> partial_order_pool)
   across SDK view_scene, view_entity, compile_writing_brief, and HTTP REST endpoints.
2. Shadow-layer contagion_backprop mutation -> live contagion_effects on target entity across
   view_scene, view_entity, check_scene_feasibility, and anti-spoiler compile_writing_brief.
3. Generic collapse_modal_claim command -> chosen superposed claim collapses to actual,
   exclusive sibling retires to counterfactual, while paraconsistent_both stays preserved.
4. Coupled-spacetime project_temporal_diff & feasibility travel deltas, atemporal zero-delta-time
   movement feasibility, non-blocking dangling_reference_warning, and create_sandbox(exist_ok=True, metadata=...).
"""

from __future__ import annotations

import json
import threading
from typing import Any
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from world_sandbox.api.sdk import WorldSandboxSDK
from world_sandbox.api.server import WorldSandboxHTTPServer
from world_sandbox.writer.brief_compiler import compile_writing_brief
from world_sandbox.writer.feasibility import check_scene_feasibility


def _http_json(
    base_url: str,
    method: str,
    path: str,
    body: dict[str, Any] | None = None,
) -> tuple[int, dict[str, Any]]:
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = Request(f"{base_url}{path}", data=data, headers=headers, method=method)
    try:
        with urlopen(req, timeout=10.0) as resp:
            return int(resp.status), json.loads(resp.read().decode("utf-8"))
    except HTTPError as err:
        raw = err.read().decode("utf-8")
        return int(err.code), json.loads(raw) if raw else {}


@pytest.fixture()
def live_sdk_server(tmp_path):
    db_file = tmp_path / "cascade_integration.db"
    sdk = WorldSandboxSDK(db_file)
    server = WorldSandboxHTTPServer(("127.0.0.1", 0), sdk, quiet=True)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield sdk, f"http://127.0.0.1:{port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3.0)
        sdk.close()


def _seed_coupled_cascade_world(sdk: WorldSandboxSDK, sandbox_id: str) -> None:
    sdk.create_sandbox(
        sandbox_id,
        title="Executable Kernel Cascade Test Sandbox",
        metadata={"initial_root_id": "domain_hub"},
    )
    cmds: list[dict[str, Any]] = [
        # Registries: state machines, relation contracts, and rule profile with temporal override
        {
            "command_type": "register_state_machine",
            "payload": {
                "machine_id": "anchor_status",
                "states": ["intact", "contested", "severed"],
            },
        },
        {
            "command_type": "register_state_machine",
            "payload": {
                "machine_id": "pillar_status",
                "states": ["active", "deactivated", "shattered"],
            },
        },
        {
            "command_type": "register_relation_contract",
            "payload": {
                "contract_id": "powered_by",
                "traits": ["sustaining_dependency"],
                "weights_spec": {"cascade_state": "deactivated"},
            },
        },
        {
            "command_type": "register_rule_profile",
            "payload": {
                "profile_id": "coupled_axis_physics",
                "enforces": ["linear_causality"],
                "effects": {
                    "temporal_regime_override": "coupled_spacetime",
                    "coupling_rule": {
                        "zone_present": {"time_offset": 0.0, "rate": 1.0, "temporal_shift": "present"},
                        "zone_past": {"time_offset": -3.5, "rate": 1.0, "temporal_shift": "past"},
                        "zone_future": {"time_offset": 3.5, "rate": 1.0, "temporal_shift": "future"},
                        "zone_frozen": {"time_offset": 0.0, "rate": 0.0, "temporal_shift": "frozen"},
                        "zone_timeless": {"regime_override": "atemporal", "temporal_shift": "atemporal"},
                    },
                },
            },
        },
        # Base temporal regime for domain_core is partial_order_pool (reverts here when law drops!)
        {
            "command_type": "set_temporal_regime",
            "payload": {
                "domain_id": "domain_core",
                "regime": "partial_order_pool",
                "time_dilation_rate": 1.0,
            },
        },
        # Manifold with transfinite cardinal metadata
        {
            "command_type": "add_manifold",
            "payload": {
                "manifold_id": "manifold_core",
                "domain_id": "domain_core",
                "dimensions": 3,
                "topology_mode": "physical",
                "cardinality": {"kind": "countable_infinite", "tier": "aleph_0", "rank": 1},
            },
        },
        # Entities: hub, zones, sustaining anchor, axis pillar, traveler, nested shrine
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "domain_hub",
                "name": "Core Hub",
                "entity_type": "region",
                "domain_id": "domain_core",
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "zone_present",
                "name": "Present Sector",
                "entity_type": "region",
                "domain_id": "domain_core",
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "zone_past",
                "name": "Past Sector",
                "entity_type": "region",
                "domain_id": "domain_core",
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "zone_future",
                "name": "Future Sector",
                "entity_type": "region",
                "domain_id": "domain_core",
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "zone_frozen",
                "name": "Frozen Sector",
                "entity_type": "region",
                "domain_id": "domain_core",
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "zone_timeless",
                "name": "Timeless Sector",
                "entity_type": "region",
                "domain_id": "domain_core",
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "keystone_anchor",
                "name": "Keystone Anchor",
                "entity_type": "artifact",
                "domain_id": "domain_core",
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "axis_pillar",
                "name": "Axis Pillar",
                "entity_type": "structure",
                "domain_id": "domain_core",
                "attrs": {
                    "cardinality": {"kind": "transfinite", "tier": "omega_1", "rank": 2},
                },
            },
        },
        {
            "command_type": "upsert_entity",
            "payload": {
                "entity_id": "traveler_1",
                "name": "Wayfarer",
                "entity_type": "actor",
                "domain_id": "domain_core",
            },
        },
        # Spatial anchors
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_hub", "entity_id": "domain_hub", "coords": [0, 0, 0]},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_present", "entity_id": "zone_present", "container_id": "domain_hub", "coords": [0, 0, 0]},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_past", "entity_id": "zone_past", "container_id": "domain_hub", "coords": [-5, 0, 0]},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_future", "entity_id": "zone_future", "container_id": "domain_hub", "coords": [5, 0, 0]},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_frozen", "entity_id": "zone_frozen", "container_id": "domain_hub", "coords": [0, 0, -5]},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_timeless", "entity_id": "zone_timeless", "container_id": "domain_hub", "coords": [0, 0, 5]},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_keystone", "entity_id": "keystone_anchor", "container_id": "zone_present", "coords": [0.2, 0, 0]},
        },
        {
            "command_type": "set_anchor",
            "payload": {"anchor_id": "anc_pillar", "entity_id": "axis_pillar", "container_id": "zone_present", "coords": [0.5, 1.0, 0]},
        },
        {
            "command_type": "set_anchor",
            "payload": {
                "anchor_id": "anc_trav_t4",
                "entity_id": "traveler_1",
                "container_id": "zone_present",
                "coords": [0.0, 0.0, 0.0],
                "valid_from": 0.0,
                "valid_to": 5.5,
            },
        },
        # Initial states: anchor intact, pillar active
        {
            "command_type": "set_state",
            "payload": {
                "state_id": "st_keystone_init",
                "entity_id": "keystone_anchor",
                "machine_id": "anchor_status",
                "value": "intact",
                "valid_from": 0.0,
            },
        },
        {
            "command_type": "set_state",
            "payload": {
                "state_id": "st_pillar_init",
                "entity_id": "axis_pillar",
                "machine_id": "pillar_status",
                "value": "active",
                "valid_from": 0.0,
            },
        },
        # Sustaining dependency: keystone_anchor sustains axis_pillar
        {
            "command_type": "add_edge",
            "payload": {
                "edge_id": "edge_keystone_sustains_pillar",
                "contract_id": "powered_by",
                "projection": "grounding",
                "source_id": "keystone_anchor",
                "target_id": "axis_pillar",
            },
        },
        # LawScopeBinding driven by axis_pillar -> overrides domain_core to coupled_spacetime
        {
            "command_type": "add_law_binding",
            "payload": {
                "law_binding_id": "law_axis_coupled",
                "source_handle_id": "axis_pillar",
                "scope_ref": "domain_core",
                "rule_profile_id": "coupled_axis_physics",
                "activation_condition": {
                    "state": {"entity_id": "axis_pillar", "machine_id": "pillar_status", "equals": "active"}
                },
                "priority": 120,
            },
        },
        # DerivedDomain (complement: domain_hub minus zone_timeless)
        {
            "command_type": "add_derived_domain",
            "payload": {
                "domain_id": "derived_temporal_sectors",
                "op": "complement",
                "host_ref": "domain_hub",
                "minus_refs": ["zone_timeless"],
            },
        },
        # Omnipresent anchor morphism synced from axis_pillar to zone_future
        {
            "command_type": "add_morphism",
            "payload": {
                "morphism_id": "morph_pillar_omni",
                "kind": "omnipresent_anchor",
                "source_id": "axis_pillar",
                "target_id": "zone_future",
                "fidelity": "exact",
                "payload": {"propagation": "sync_on_change"},
            },
        },
        # Early event & early claim (filtered out under coupled_spacetime at t=5.0,
        # but preserved as pool_concurrent=True when domain reverts to partial_order_pool!)
        {
            "command_type": "add_event",
            "payload": {
                "event_id": "ev_early_pool",
                "label": "Early Convergence",
                "domain_id": "domain_core",
                "scope_entity_id": "axis_pillar",
                "occurred_at": 1.0,
                "occurred_end": 1.5,
            },
        },
        {
            "command_type": "add_claim",
            "payload": {
                "claim_id": "cl_early_pool",
                "subject_id": "axis_pillar",
                "source_id": "traveler_1",
                "predicate": "early_resonance",
                "value": "hum_alpha",
                "valid_from": 0.0,
                "valid_to": 2.0,
            },
        },
    ]
    res = sdk.commit(sandbox_id, cmds)
    assert res["ok"] is True
    assert res["committed"] is True


def test_sustaining_anchor_to_law_to_temporal_regime_revert_cascade(live_sdk_server) -> None:
    sdk, base_url = live_sdk_server
    sid = "cascade_law_revert"
    _seed_coupled_cascade_world(sdk, sid)

    # 1. Before severing: keystone intact -> pillar active -> law active -> coupled_spacetime!
    scene_before = sdk.view_scene(sid, t=5.0)
    assert scene_before["effective_temporal_regimes"]["domain_core"]["regime"] == "coupled_spacetime"
    assert scene_before["grounding_summary"]["ungrounded_count"] == 0
    assert any(l["law_binding_id"] == "law_axis_coupled" for l in scene_before["active_laws"])

    nodes_before = {n["id"]: n for n in scene_before["nodes"]}
    assert nodes_before["zone_present"]["effective_local_time"] == pytest.approx(5.0)
    assert nodes_before["zone_present"]["temporal_shift"] == "present"
    assert nodes_before["zone_present"]["effective_temporal_regime"] == "coupled_spacetime"
    assert nodes_before["zone_present"]["ordering_enforced"] is True

    assert nodes_before["zone_past"]["effective_local_time"] == pytest.approx(1.5)
    assert nodes_before["zone_past"]["temporal_shift"] == "past"

    assert nodes_before["zone_future"]["effective_local_time"] == pytest.approx(8.5)
    assert nodes_before["zone_future"]["temporal_shift"] == "future"

    assert nodes_before["zone_frozen"]["time_rate"] == pytest.approx(0.0)
    assert nodes_before["zone_frozen"]["temporal_shift"] == "frozen"

    assert nodes_before["zone_timeless"]["effective_local_time"] is None
    assert nodes_before["zone_timeless"]["effective_temporal_regime"] == "atemporal"
    assert nodes_before["zone_timeless"]["ordering_enforced"] is False

    # Nested entity inherits zone_present's rule
    assert nodes_before["axis_pillar"]["effective_local_time"] == pytest.approx(5.0)
    assert nodes_before["axis_pillar"]["grounding_status"] == "grounded"
    assert "zone_future" in nodes_before["axis_pillar"]["omnipresent_targets"]
    assert len(nodes_before["zone_future"]["omnipresent_synced_from"]) >= 1

    # DerivedDomain evaluation attached cleanly on scene & nodes
    dd_eval = scene_before["derived_domain_evaluations"]["domains"]["derived_temporal_sectors"]
    assert "zone_present" in dd_eval["derived_members"]
    assert "zone_timeless" in dd_eval["excluded_members"]
    assert dd_eval["receipt"]["status"] == "exact"

    # Under coupled_spacetime at t=5.0, early event at t=1.0..1.5 is excluded
    assert not any(ev["event_id"] == "ev_early_pool" for ev in scene_before["active_events"])

    # HTTP entity lens check before deactivation
    st_code, lens_before = _http_json(base_url, "GET", f"/api/sandboxes/{sid}/view/entity/axis_pillar?t=5.0")
    assert st_code == 200
    assert lens_before["grounding_status"] == "grounded"
    assert lens_before["effective_temporal_state"]["effective_local_time"] == pytest.approx(5.0)
    assert lens_before["cardinal_rank"]["kind"] == "transfinite"
    assert lens_before["cardinal_rank"]["rank"] == 2
    assert "pillar_status" in lens_before["state_machine_definitions"]
    assert any(l["law_binding_id"] == "law_axis_coupled" and l["status"] == "active" for l in lens_before["law_cascade_effects"])
    assert not any(c["claim_id"] == "cl_early_pool" for c in lens_before["claims"])

    # 2. Sever keystone_anchor via HTTP POST /commands -> FULL CASCADE!
    st_cmd, cmd_res = _http_json(
        base_url,
        "POST",
        f"/api/sandboxes/{sid}/commands",
        {
            "commands": [
                {
                    "command_type": "set_state",
                    "payload": {
                        "state_id": "st_keystone_severed",
                        "entity_id": "keystone_anchor",
                        "machine_id": "anchor_status",
                        "value": "severed",
                        "valid_from": 5.0,
                    },
                }
            ]
        },
    )
    assert st_cmd == 200
    assert cmd_res["committed"] is True

    # 3. Verify LIVE reversion via HTTP view_scene AND view_entity AND SDK!
    st_sc, scene_after = _http_json(base_url, "GET", f"/api/sandboxes/{sid}/view/scene?t=5.0")
    assert st_sc == 200
    assert scene_after["effective_temporal_regimes"]["domain_core"]["regime"] == "partial_order_pool"
    assert "axis_pillar" in scene_after["grounding_summary"]["ungrounded_ids"]
    assert not any(l["law_binding_id"] == "law_axis_coupled" for l in scene_after["active_laws"])

    trace_after = {tr["law_binding_id"]: tr for tr in scene_after["law_cascade_trace"]}
    assert trace_after["law_axis_coupled"]["status"] == "inactive"
    assert trace_after["law_axis_coupled"]["grounding_status"] == "ungrounded_cascade"

    nodes_after = {n["id"]: n for n in scene_after["nodes"]}
    pillar_after = nodes_after["axis_pillar"]
    assert pillar_after["grounding_status"] == "ungrounded_cascade"
    assert pillar_after["states"]["pillar_status"] == "deactivated"
    assert len(pillar_after["broken_dependencies"]) == 1
    assert pillar_after["broken_dependencies"][0]["source_id"] == "keystone_anchor"
    assert pillar_after["effective_temporal_regime"] == "partial_order_pool"
    assert pillar_after["ordering_enforced"] is False
    assert pillar_after["pool_concurrent"] is True

    # Under reverted partial_order_pool, early event & early claim are NOT discarded and flagged pool_concurrent=True!
    early_evs = [ev for ev in scene_after["active_events"] if ev["event_id"] == "ev_early_pool"]
    assert len(early_evs) == 1
    assert early_evs[0]["pool_concurrent"] is True

    lens_after = sdk.view_entity(sid, "axis_pillar", t=5.0)
    assert lens_after["grounding_status"] == "ungrounded_cascade"
    assert lens_after["states"]["pillar_status"] == "deactivated"
    assert lens_after["temporal_regime"]["regime"] == "partial_order_pool"
    assert lens_after["effective_temporal_state"]["effective_regime"] == "partial_order_pool"
    early_claims = [c for c in lens_after["claims"] if c["claim_id"] == "cl_early_pool"]
    assert len(early_claims) == 1
    assert early_claims[0]["pool_concurrent"] is True

    # Writing brief reflects reverted temporal regime + grounding cascade
    brief = compile_writing_brief(sdk.get_snapshot(sid), observer_id="omniscient", t=5.0)
    assert brief["effective_temporal_regimes"]["domain_core"]["regime"] == "partial_order_pool"
    assert any(gc["entity_id"] == "axis_pillar" for gc in brief["grounding_cascades"])
    assert "derived_temporal_sectors" in brief["derived_domain_evaluations"]["domains"]


def test_shadow_layer_contagion_backprop_end_to_end(live_sdk_server) -> None:
    sdk, base_url = live_sdk_server
    sid = "cascade_contagion_e2e"
    sdk.create_sandbox(sid, title="Contagion Backprop Sandbox")

    res = sdk.commit(
        sid,
        [
            {
                "command_type": "register_state_machine",
                "payload": {
                    "machine_id": "echo_state",
                    "states": ["dormant", "reflected", "manipulated", "coalescing"],
                },
            },
            {
                "command_type": "register_relation_contract",
                "payload": {
                    "contract_id": "shadow_contagion",
                    "traits": ["contagion_backprop"],
                },
            },
            {
                "command_type": "upsert_entity",
                "payload": {"entity_id": "physical_citadel", "name": "Physical Citadel", "entity_type": "site"},
            },
            {
                "command_type": "upsert_entity",
                "payload": {"entity_id": "echo_slice_node", "name": "Offset Echo Slice", "entity_type": "echo"},
            },
            {
                "command_type": "upsert_entity",
                "payload": {"entity_id": "pov_scout", "name": "Scout", "entity_type": "actor", "observer_class": "mortal"},
            },
            {
                "command_type": "set_anchor",
                "payload": {"anchor_id": "a_citadel", "entity_id": "physical_citadel", "coords": [0, 0, 0], "w_coords": [0.0]},
            },
            {
                "command_type": "set_anchor",
                "payload": {"anchor_id": "a_echo", "entity_id": "echo_slice_node", "coords": [0, -1, 0], "w_coords": [-1.8]},
            },
            {
                "command_type": "set_state",
                "payload": {"state_id": "st_echo_0", "entity_id": "echo_slice_node", "machine_id": "echo_state", "value": "dormant", "valid_from": 0.0},
            },
            {
                "command_type": "add_edge",
                "payload": {
                    "edge_id": "edge_echo_to_citadel",
                    "contract_id": "shadow_contagion",
                    "source_id": "echo_slice_node",
                    "target_id": "physical_citadel",
                    "weight": 0.9,
                },
            },
        ],
    )
    assert res["committed"] is True

    # Dormant -> zero contagion
    scene0 = sdk.view_scene(sid, t=2.0)
    assert scene0["contagion_summary"]["contagion_target_count"] == 0

    # Mutate echo_slice_node -> manipulated at t=3.0
    res2 = sdk.commit(
        sid,
        [
            {
                "command_type": "set_state",
                "payload": {
                    "state_id": "st_echo_manip",
                    "entity_id": "echo_slice_node",
                    "machine_id": "echo_state",
                    "value": "manipulated",
                    "valid_from": 3.0,
                },
            }
        ],
    )
    assert res2["committed"] is True

    # Verify view_scene (HTTP)
    code, scene1 = _http_json(base_url, "GET", f"/api/sandboxes/{sid}/view/scene?t=3.5")
    assert code == 200
    assert "physical_citadel" in scene1["contagion_summary"]["contagion_target_ids"]
    nodes1 = {n["id"]: n for n in scene1["nodes"]}
    cit_effects = nodes1["physical_citadel"]["contagion_effects"]
    assert len(cit_effects) == 1
    assert cit_effects[0]["source_id"] == "echo_slice_node"
    assert cit_effects[0]["effect_kind"] == "contagion_backprop"
    assert "contagion_active" in nodes1["physical_citadel"]["badges"]

    # Verify view_entity
    lens = sdk.view_entity(sid, "physical_citadel", t=3.5)
    assert len(lens["contagion_effects"]) == 1
    assert lens["contagion_effects"][0]["trigger_state"] == "manipulated"

    # Verify compile_writing_brief surfaces contagion_effects
    snap = sdk.get_snapshot(sid)
    brief = compile_writing_brief(snap, observer_id="omniscient", t=3.5)
    assert "physical_citadel" in brief["contagion_effects"]
    assert "Contagion" in brief["prompt_text"]

    # Verify anti-spoiler RedactionMask hides contagion from redacted observer
    sdk.commit(
        sid,
        [
            {
                "command_type": "add_redaction",
                "payload": {
                    "mask_id": "mask_echo_secret",
                    "target_ids": ["echo_slice_node"],
                    "mode": "full_redact",
                    "exempt_observer_ids": ["omniscient"],
                },
            }
        ],
    )
    pov_brief = compile_writing_brief(sdk.get_snapshot(sid), observer_id="pov_scout", t=3.5)
    assert "physical_citadel" not in pov_brief["contagion_effects"]
    assert "echo_slice_node" not in pov_brief["prompt_text"]

    # Verify check_scene_feasibility reports real contagion causal warning
    feas = check_scene_feasibility(sdk.get_snapshot(sid), [], t=3.5)
    assert feas["feasible"] is True
    assert any(d["code"] == "CONTAGION_BACKPROP_WARNING" for d in feas["diagnostics"])


def test_collapse_modal_claim_preserves_paraconsistent_both(live_sdk_server) -> None:
    sdk, base_url = live_sdk_server
    sid = "cascade_modal_collapse"
    sdk.create_sandbox(sid, title="Modal Collapse Sandbox")

    sdk.commit(
        sid,
        [
            {"command_type": "upsert_entity", "payload": {"entity_id": "vault_box", "name": "Vault Box"}},
            {"command_type": "upsert_entity", "payload": {"entity_id": "watcher_1", "name": "Watcher"}},
            {
                "command_type": "add_claim",
                "payload": {
                    "claim_id": "cl_alpha",
                    "subject_id": "vault_box",
                    "source_id": "watcher_1",
                    "predicate": "box_state",
                    "value": "open",
                    "modality": "superposed",
                },
            },
            {
                "command_type": "add_claim",
                "payload": {
                    "claim_id": "cl_beta",
                    "subject_id": "vault_box",
                    "source_id": "watcher_1",
                    "predicate": "box_state",
                    "value": "sealed",
                    "modality": "superposed",
                },
            },
            {
                "command_type": "add_claim",
                "payload": {
                    "claim_id": "cl_para",
                    "subject_id": "vault_box",
                    "source_id": "watcher_1",
                    "predicate": "box_state",
                    "value": "both_open_and_sealed",
                    "modality": "paraconsistent_both",
                },
            },
        ],
    )

    # Collapse cl_alpha via HTTP API command
    code, res = _http_json(
        base_url,
        "POST",
        f"/api/sandboxes/{sid}/commands",
        {
            "commands": [
                {
                    "command_type": "collapse_modal_claim",
                    "payload": {
                        "claim_id": "cl_alpha",
                        "observer_id": "watcher_1",
                        "at_time": 6.0,
                    },
                }
            ]
        },
    )
    assert code == 200
    assert res["committed"] is True

    lens = sdk.view_entity(sid, "vault_box", t=6.0)
    claims_by_id = {c["claim_id"]: c for c in lens["claims"]}
    assert claims_by_id["cl_alpha"]["modality"] == "actual"
    assert claims_by_id["cl_alpha"]["metadata"]["collapsed_by"] == "watcher_1"
    assert claims_by_id["cl_beta"]["modality"] == "counterfactual"
    assert claims_by_id["cl_beta"]["metadata"]["superseded_by_claim_id"] == "cl_alpha"
    # paraconsistent_both MUST be preserved intact!
    assert claims_by_id["cl_para"]["modality"] == "paraconsistent_both"

    # Attempting to collapse paraconsistent_both directly must be blocked!
    blocked = sdk.commit(
        sid,
        [
            {
                "command_type": "collapse_modal_claim",
                "payload": {"claim_id": "cl_para", "observer_id": "watcher_1", "at_time": 7.0},
            }
        ],
    )
    assert blocked["ok"] is False
    assert blocked["committed"] is False
    assert any(d["code"] == "PARACONSISTENT_COLLAPSE_FORBIDDEN" for d in blocked["diagnostics"])


def test_coupled_travel_diff_atemporal_feasibility_dangling_warning_and_metadata_update(
    live_sdk_server,
) -> None:
    sdk, _base_url = live_sdk_server
    sid = "cascade_travel_and_hygiene"
    _seed_coupled_cascade_world(sdk, sid)

    # 1. Coupled-spacetime travel feasibility (zone_present -> zone_past)
    move_cmd = {
        "command_type": "set_anchor",
        "payload": {
            "anchor_id": "anc_trav_t6",
            "entity_id": "traveler_1",
            "container_id": "zone_past",
            "coords": [-5.0, 0.0, 0.0],
            "valid_from": 6.0,
        },
    }
    feas_coupled = check_scene_feasibility(
        sdk.get_snapshot(sid),
        [move_cmd],
        t=6.0,
    )
    assert feas_coupled["feasible"] is True
    assert len(feas_coupled["coupled_travel_deltas"]) == 1
    td = feas_coupled["coupled_travel_deltas"][0]
    assert td["temporal_anomaly"] == "backward_past"
    assert td["induced_time_shift"] == pytest.approx(-3.5)
    assert any(d["code"] == "COUPLED_SPACETIME_TRAVEL_SHIFT" for d in feas_coupled["diagnostics"])

    # Commit the move and check project_temporal_diff()
    sdk.commit(sid, [move_cmd])
    diff = sdk.view_diff(sid, t_from=5.0, t_to=6.0)
    assert len(diff["coupled_travel_deltas"]) >= 1
    trav_delta = next(d for d in diff["coupled_travel_deltas"] if d["entity_id"] == "traveler_1")
    assert trav_delta["temporal_anomaly"] == "backward_past"
    assert trav_delta["induced_time_shift"] == pytest.approx(-3.5)
    trav_trans = next(tr for tr in diff["transitions"] if tr["entity_id"] == "traveler_1")
    assert trav_trans["coupled_travel_delta"]["temporal_anomaly"] == "backward_past"

    # 2. Atemporal domain allows delta_world_time == 0 movement in feasibility
    sdk.commit(
        sid,
        [
            {"command_type": "set_temporal_regime", "payload": {"domain_id": "domain_eternal", "regime": "atemporal"}},
            {"command_type": "upsert_entity", "payload": {"entity_id": "eternal_agent", "name": "Eternal Agent", "domain_id": "domain_eternal"}},
            {"command_type": "set_anchor", "payload": {"anchor_id": "anc_et_0", "entity_id": "eternal_agent", "coords": [0, 0, 0], "valid_from": 5.0}},
        ],
    )
    feas_atemp = check_scene_feasibility(
        sdk.get_snapshot(sid),
        [
            {
                "command_type": "set_anchor",
                "payload": {"anchor_id": "anc_et_1", "entity_id": "eternal_agent", "coords": [100, 0, 0], "valid_from": 5.0},
            }
        ],
        t=5.0,
    )
    assert feas_atemp["feasible"] is True
    assert len(feas_atemp["coupled_travel_deltas"]) == 1
    assert feas_atemp["coupled_travel_deltas"][0]["delta_world_time"] == 0.0
    assert feas_atemp["coupled_travel_deltas"][0]["atemporal_movement_allowed"] is True

    # 3. Non-blocking dangling_reference_warning advisory on unknown entity ID
    dangling_res = sdk.commit(
        sid,
        [
            {
                "command_type": "add_edge",
                "payload": {
                    "edge_id": "edge_typo_ref",
                    "contract_id": "relation",
                    "source_id": "traveler_1",
                    "target_id": "nonexistent_typo_target",
                },
            }
        ],
    )
    assert dangling_res["ok"] is True
    assert dangling_res["committed"] is True
    warn_diags = [d for d in dangling_res["diagnostics"] if d["code"] == "dangling_reference_warning"]
    assert len(warn_diags) == 1
    assert warn_diags[0]["severity"] == "warning"
    assert "nonexistent_typo_target" in warn_diags[0]["entity_ids"]

    # 4. create_sandbox(..., exist_ok=True, metadata=...) persists metadata updates
    updated_meta = sdk.create_sandbox(
        sid,
        exist_ok=True,
        metadata={"camera_presets": [{"id": "preset_1", "label": "Preset 1"}]},
    )
    assert updated_meta["metadata"]["initial_root_id"] == "domain_hub"
    assert updated_meta["metadata"]["camera_presets"][0]["id"] == "preset_1"
    fresh_scene = sdk.view_scene(sid, t=5.0)
    assert len(fresh_scene["camera_presets"]) == 1
