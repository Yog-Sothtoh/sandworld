"""Writer Brain (Brief Compiler, Feasibility, ManuscriptManager) and Antigravity 4-Hook CLI Tests."""

from __future__ import annotations

import json
from pathlib import Path

from world_sandbox.agent_hooks import (
    export_hook_templates,
    handle_hook_event,
)
from world_sandbox.plugins.mechanics import get_mechanics_plugins
from world_sandbox.runtime import PluginLoader
from world_sandbox.writer import (
    ManuscriptManager,
    check_scene_feasibility,
    compile_writing_brief,
    propose_chapter_delta,
)


def _build_writer_snapshot() -> dict:
    return {
        "sandbox_id": "writer_test",
        "entities": [
            {
                "entity_id": "obs_scarred",
                "name": "Archivist Mara",
                "entity_type": "character",
                "observer_class": "mortal",
                "focus_tier": "protagonist",
            },
            {
                "entity_id": "obs_plain",
                "name": "Clerk Juno",
                "entity_type": "character",
                "observer_class": "mortal",
                "focus_tier": "standard",
            },
            {
                "entity_id": "vault_secret",
                "name": "Forbidden Ledger",
                "entity_type": "artifact",
            },
            {
                "entity_id": "apophatic_zero",
                "name": "The Unspoken Boundary",
                "entity_type": "concept",
                "predication_policy": "apophatic_only",
                "in_world_exists": False,
                "ontological_mode": "non_existent_active",
            },
            {
                "entity_id": "future_arrival",
                "name": "Future Envoy",
                "entity_type": "character",
                "valid_from": 10.0,
            },
        ],
        "spatial_anchors": [
            {"anchor_id": "a1", "entity_id": "obs_scarred", "container_id": "hall_1", "coords": [0, 0, 0], "valid_from": 0.0, "valid_to": 3.0},
            {"anchor_id": "a2", "entity_id": "obs_scarred", "container_id": "hall_2", "coords": [5, 0, 0], "valid_from": 3.0},
            {"anchor_id": "a3", "entity_id": "obs_scarred", "container_id": "hall_future", "coords": [20, 0, 0], "valid_from": 10.0},
        ],
        "states": [
            {"state_id": "s1", "entity_id": "obs_scarred", "machine_id": "mood", "value": "calm", "valid_from": 0.0, "valid_to": 3.0},
            {"state_id": "s2", "entity_id": "obs_scarred", "machine_id": "mood", "value": "alert", "valid_from": 3.0, "modality": "potential"},
            {"state_id": "s3", "entity_id": "obs_plain", "machine_id": "allegiance", "value": "dual_oath", "valid_from": 0.0, "modality": "paraconsistent_both"},
        ],
        "claims": [
            {
                "claim_id": "cl_known",
                "subject_id": "obs_scarred",
                "predicate": "holds_key",
                "value": True,
                "source_id": "obs_scarred",
                "occurred_at": 1.0,
                "valid_from": 1.0,
            },
            {
                "claim_id": "cl_delayed",
                "subject_id": "obs_plain",
                "predicate": "message_code",
                "value": "DELTA_99",
                "source_id": "obs_plain",
                "occurred_at": 2.0,
                "valid_from": 2.0,
                "received_at_by_observer": {"obs_scarred": 8.0, "obs_plain": 2.0},
            },
            {
                "claim_id": "cl_redacted",
                "subject_id": "vault_secret",
                "predicate": "cipher",
                "value": "SECRET_CIPHER_XYZ",
                "source_id": "obs_plain",
                "occurred_at": 1.0,
                "valid_from": 1.0,
            },
            {
                "claim_id": "cl_superposed",
                "subject_id": "obs_scarred",
                "predicate": "door_outcome",
                "value": "both_open_and_shut",
                "source_id": "obs_scarred",
                "modality": "superposed",
                "occurred_at": 2.0,
                "valid_from": 2.0,
            },
        ],
        "stances": [
            {"stance_id": "st_1", "observer_id": "obs_scarred", "target_id": "cl_superposed", "stance": "suspend", "summary": "Suspends judgment", "at_time": 4.0},
        ],
        "redactions": [
            {
                "mask_id": "rm_vault",
                "target_ids": ["vault_secret"],
                "mode": "full_redact",
                "observer_classes": ["mortal"],
                "author_audit_visible": True,
            }
        ],
        "revisions": [
            {"revision_id": "rev_0", "label": "Initial"},
            {"revision_id": "rev_1", "parent_revision_id": "rev_0", "at_time": 3.0, "label": "Revision 1"},
        ],
        "scars": [
            {
                "scar_id": "scar_mara",
                "observer_id": "obs_scarred",
                "from_revision_id": "rev_0",
                "to_revision_id": "rev_1",
                "target_ids": ["obs_plain"],
                "summary": "Phantom memory of erased hallway conversation",
            }
        ],
        "events": [
            {"event_id": "ev_past", "label": "Archive Opened", "participant_ids": ["obs_scarred"], "occurred_at": 2.0},
            {"event_id": "ev_future", "label": "Future Collapse", "participant_ids": ["future_arrival"], "occurred_at": 12.0},
        ],
        "edges": [],
        "capabilities": [],
        "branches": [{"branch_id": "main", "label": "Main"}],
    }


def test_compile_writing_brief_none_defaults_and_anti_spoiler_guards() -> None:
    """Verify compile_writing_brief handles t=None/revision_id=None, time cutoff, received_at, redactions, scars, constraints, Codex, and Slot-5 adapters."""
    snap = _build_writer_snapshot()

    # 1. t=None, revision_id=None resolves gracefully without crashing
    brief_default = compile_writing_brief(snap, observer_id="omniscient", t=None, revision_id=None)
    assert brief_default["revision_id"] == "rev_1"
    assert brief_default["t"] >= 10.0
    assert brief_default["prompt_text"].startswith("# WorldSandbox Writing Brief")

    # 2. Scarred POV observer at t=4.0:
    # - Anti-spoiler cutoff hides future_arrival & ev_future (t>=10)
    # - received_at hides cl_delayed (received_at=8.0 > 4.0)
    # - RedactionMask hides vault_secret & SECRET_CIPHER_XYZ from prompt_text & known_facts
    # - ResidualScar injected for obs_scarred
    # - Apophatic, potential/superposed, and paraconsistent_both constraints present
    # - Codex Progressions populated
    loader = PluginLoader()
    for b in get_mechanics_plugins():
        loader.mount_plugin(b)

    brief_scarred = compile_writing_brief(
        snap,
        observer_id="obs_scarred",
        t=4.0,
        revision_id="rev_1",
        plugin_loader=loader,
    )
    prompt = brief_scarred["prompt_text"]

    assert "Future Collapse" not in prompt
    assert "Future Envoy" not in prompt
    assert "DELTA_99" not in prompt
    assert brief_scarred["delayed_claim_count"] >= 1
    assert "SECRET_CIPHER_XYZ" not in prompt
    assert "Forbidden Ledger" not in prompt
    assert brief_scarred["redacted_count"] == 1

    # Scarred observer receives their scar memory
    assert len(brief_scarred["residual_scars"]) == 1
    assert "Phantom memory" in prompt

    # Apophatic, uncollapsed modal (potential/superposed), and paraconsistent_both guards present
    assert len(brief_scarred["apophatic_handles"]) >= 1
    assert len(brief_scarred["uncollapsed_modalities"]) >= 2
    assert len(brief_scarred["paraconsistent_facts"]) >= 1
    assert any("apophatic" in c.lower() for c in brief_scarred["constraints"])
    assert any("potential" in c.lower() or "superposed" in c.lower() for c in brief_scarred["constraints"])
    assert any("paraconsistent" in c.lower() for c in brief_scarred["constraints"])

    # Codex progressions & Slot-5 plugin brief adapters populated
    assert len(brief_scarred["codex_progressions"]) >= 1
    assert len(brief_scarred["plugin_summaries"]) >= 1

    # 3. Non-scarred observer MUST NOT receive obs_scarred's scar
    brief_plain = compile_writing_brief(snap, observer_id="obs_plain", t=4.0, revision_id="rev_1")
    assert len(brief_plain["residual_scars"]) == 0
    assert "Phantom memory" not in brief_plain["prompt_text"]

    # 4. Author omniscient audit CAN see redacted targets, cipher, and audit note!
    brief_omni = compile_writing_brief(snap, observer_id="omniscient", t=4.0, revision_id="rev_1")
    assert "SECRET_CIPHER_XYZ" in brief_omni["prompt_text"]
    assert "Forbidden Ledger" in brief_omni["prompt_text"]
    assert any("vault_secret" in c for c in brief_omni["constraints"])


def test_feasibility_propose_delta_and_manuscript_manager() -> None:
    """Verify check_scene_feasibility, propose_chapter_delta, and ManuscriptManager."""
    snap = _build_writer_snapshot()

    # Proposing that obs_scarred believes a redacted target or premature claim MUST fail feasibility
    infeasible = check_scene_feasibility(
        snap,
        [
            {
                "command_type": "add_stance",
                "payload": {"observer_id": "obs_scarred", "target_id": "vault_secret", "stance": "believes"},
            },
            {
                "command_type": "add_stance",
                "payload": {"observer_id": "obs_scarred", "target_id": "cl_delayed", "stance": "believes"},
            },
        ],
        observer_id="obs_scarred",
        t=4.0,
    )
    assert infeasible["feasible"] is False
    codes = {d["code"] for d in infeasible["diagnostics"]}
    assert "POV_REDACTION_VIOLATION" in codes
    assert "POV_PREMATURE_KNOWLEDGE" in codes

    # propose_chapter_delta bundles commands + chapter upsert cleanly
    delta = propose_chapter_delta(
        snap,
        chapter_id="ch_01",
        title="Chapter One",
        t=4.5,
        summary_commands=[
            {"command_type": "add_event", "payload": {"event_id": "ev_ch1", "label": "Discovery", "participant_ids": ["obs_scarred"]}},
        ],
    )
    assert delta["feasible"] is True
    assert any(c["command_type"] == "upsert_chapter" for c in delta["commands"])
    assert "obs_scarred" in delta["entity_ids"]
    assert "ev_ch1" in delta["event_ids"]

    # ManuscriptManager bidirectional bindings & OrderStructure generation
    mm = ManuscriptManager()
    ch = mm.upsert_chapter("ch_01", title="Opening", content="Draft text", world_time=1.0, entity_ids=["obs_scarred"])
    assert ch["sync_status"] == "DIRTY"
    mm.bind_events("ch_01", ["ev_past"])
    assert len(mm.chapters_for_entity("obs_scarred")) == 1
    assert len(mm.chapters_for_event("ev_past")) == 1
    assert len(mm.dirty_chapters()) == 1

    order = mm.build_order_structure()
    assert len(order.items) == 1 and order.items[0]["chapter_id"] == "ch_01"
    cmds = mm.to_commands("ch_01")
    assert len(cmds) == 2

    mm.mark_synced("ch_01", tx_seq=42)
    assert mm.dirty_chapters() == []


def test_antigravity_four_hooks_and_template_export(tmp_path: Path) -> None:
    """Verify SessionStart, PreInvocation, PostToolUse, Stop (incl. continuationActive guard), and export_hook_templates."""
    state_file = tmp_path / "sync_state.json"

    # 1. SessionStart (clean initially)
    r_start = handle_hook_event("SessionStart", {"sandboxId": "sb_novel"}, state_path=state_file)
    assert r_start["continue"] is True
    assert r_start["hookEventName"] == "SessionStart"
    assert r_start["pendingChapters"] == []

    # 2. PreInvocation
    r_pre = handle_hook_event("PreInvocation", {}, state_path=state_file)
    assert r_pre["continue"] is True
    assert r_pre["hookEventName"] == "PreInvocation"
    assert "compile_writing_brief" in r_pre["additionalContext"]

    # 3. PostToolUse on manuscript file edit -> marks PENDING_STATE_SYNC
    r_post_edit = handle_hook_event(
        "PostToolUse",
        {"toolName": "write_file", "toolInput": {"filePath": "manuscript/chapter_01.md"}},
        state_path=state_file,
    )
    assert r_post_edit["continue"] is True
    assert r_post_edit["dirtyCount"] == 1
    assert r_post_edit["pendingChapters"][0]["status"] == "PENDING_STATE_SYNC"

    # 4a. Stop WITHOUT continuationActive -> BLOCKS stop because chapter is dirty!
    r_stop_block = handle_hook_event("Stop", {"continuationActive": False}, state_path=state_file)
    assert r_stop_block["continue"] is False
    assert r_stop_block["decision"] == "block"

    # 4b. Stop WITH continuationActive=True -> ALLOWS stop (infinite-loop guard!)
    r_stop_guard = handle_hook_event("Stop", {"continuationActive": True}, state_path=state_file)
    assert r_stop_guard["continue"] is True
    assert r_stop_guard["decision"] == "allow"
    assert r_stop_guard["continuationActive"] is True

    # 5. PostToolUse on sandbox commit tool -> marks chapters CLEAN, then Stop allows!
    r_post_commit = handle_hook_event(
        "PostToolUse",
        {"toolName": "sandbox_commit", "toolOutput": {"committed": True, "latestTxSeq": 15}},
        state_path=state_file,
    )
    assert r_post_commit["dirtyCount"] == 0

    r_stop_clean = handle_hook_event("Stop", {"continuationActive": False}, state_path=state_file)
    assert r_stop_clean["continue"] is True
    assert r_stop_clean["decision"] == "allow"

    # 6. export_hook_templates writes UTF-8 no-BOM valid configs
    export_dir = tmp_path / "exported_templates"
    paths = export_hook_templates(export_dir, db_path="my_world.db")
    hooks_json = json.loads(Path(paths["hooks_json"]).read_text(encoding="utf-8"))
    mcp_json = json.loads(Path(paths["mcp_config"]).read_text(encoding="utf-8"))
    skill_md = Path(paths["writing_skill"]).read_text(encoding="utf-8")

    assert set(hooks_json["hooks"].keys()) == {"SessionStart", "PreInvocation", "PostToolUse", "Stop"}
    assert "world-sandbox" in mcp_json["mcpServers"]
    assert "compile_writing_brief" in skill_md


def test_hook_cli_sandbox_prefixed_tools_mcp_nested_output_and_template_alignment(tmp_path: Path) -> None:
    """Verify hook_cli recognizes sandbox_* prefixed tools, parses nested MCP structuredContent/content, and aligns template names."""
    from world_sandbox.api.sdk import WorldSandboxSDK

    state_file = tmp_path / "mcp_sync_state.json"

    # 1. sandbox_upsert_chapter marks chapter PENDING_STATE_SYNC
    r1 = handle_hook_event(
        "PostToolUse",
        {"toolName": "sandbox_upsert_chapter", "toolInput": {"chapter_id": "ch_mcp_01"}},
        state_path=state_file,
    )
    assert r1["dirtyCount"] == 1
    assert r1["pendingChapters"][0]["chapter_id"] == "ch_mcp_01"

    # 2. sandbox_commit_commands with nested MCP structuredContent marks CLEAN + captures latest_tx_seq
    r2 = handle_hook_event(
        "PostToolUse",
        {
            "toolName": "sandbox_commit_commands",
            "toolOutput": {
                "structuredContent": {"committed": True, "latest_tx_seq": 42},
                "isError": False,
            },
        },
        state_path=state_file,
    )
    assert r2["dirtyCount"] == 0
    assert r2["syncState"]["last_synced_tx_seq"] == 42

    # 3. sandbox_propose_chapter_delta marks chapter PENDING_STATE_SYNC
    r3 = handle_hook_event(
        "PostToolUse",
        {"toolName": "sandbox_propose_chapter_delta", "toolInput": {"chapter_id": "ch_mcp_02"}},
        state_path=state_file,
    )
    assert r3["dirtyCount"] == 1

    # 4. Nested MCP content[0].text JSON with committed: True marks CLEAN + captures latest_tx_seq
    r4 = handle_hook_event(
        "PostToolUse",
        {
            "toolName": "custom_gateway_wrapper",
            "toolOutput": {
                "content": [
                    {
                        "type": "text",
                        "text": json.dumps({"committed": True, "latest_tx_seq": 77}),
                    }
                ],
                "isError": False,
            },
        },
        state_path=state_file,
    )
    assert r4["dirtyCount"] == 0
    assert r4["syncState"]["last_synced_tx_seq"] == 77

    # 5. Template export aligns all tool names to actual sandbox_* MCP names
    export_dir = tmp_path / "aligned_templates"
    paths = export_hook_templates(export_dir, db_path="aligned.db")
    skill_md = Path(paths["writing_skill"]).read_text(encoding="utf-8")
    for expected_tool in (
        "`sandbox_compile_writing_brief`",
        "`sandbox_check_feasibility`",
        "`sandbox_propose_chapter_delta`",
        "`sandbox_commit_commands`",
    ):
        assert expected_tool in skill_md, f"Missing aligned MCP tool name {expected_tool}"

    # 6. SDK compile_writing_brief forwards target_container_id to brief_compiler
    with WorldSandboxSDK(":memory:") as sdk:
        sdk.create_sandbox("brief_tc_sb", title="Target Container Brief")
        sdk.commit(
            "brief_tc_sb",
            [
                {"command_type": "upsert_entity", "payload": {"entity_id": "room_a", "name": "Room A", "entity_type": "location"}},
                {"command_type": "upsert_entity", "payload": {"entity_id": "hero", "name": "Hero", "entity_type": "character"}},
                {"command_type": "set_anchor", "payload": {"anchor_id": "a_hero", "entity_id": "hero", "container_id": "room_a", "coords": [0, 0, 0]}},
            ],
        )
        brief = sdk.compile_writing_brief("brief_tc_sb", observer_id="hero", target_container_id="room_a")
        assert isinstance(brief, dict) and "prompt_text" in brief
