"""Local JSON-RPC 2.0 / MCP stdio adapter for WorldSandbox V3 (Zone A).

Exposes sandbox inspection, projections, command rehearsal/commit, writer brief,
feasibility checks, and chapter synchronization tools over standard MCP stdio.
"""

from __future__ import annotations

import argparse
import importlib
import io
import copy
import json
import sys
from typing import Any, BinaryIO, TextIO

from world_sandbox.api.sdk import WorldSandboxSDK

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {
    "name": "world-sandbox-v3",
    "version": "3.0.0",
}


def _reject_json_constant(token: str) -> Any:
    raise ValueError(f"Non-standard JSON constant '{token}' is not allowed")


def _opt_float(args: dict[str, Any], key: str, default: float) -> float:
    val = args.get(key)
    return float(default) if val is None else float(val)


def _opt_int(args: dict[str, Any], key: str, default: int) -> int:
    val = args.get(key)
    return int(default) if val is None else int(val)


def _read_exact_bytes(stream: Any, length: int) -> bytes:
    chunks: list[bytes] = []
    remaining = length
    while remaining > 0:
        chunk = stream.read(remaining)
        if not chunk:
            break
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def _read_exact_utf8_from_text(stream: Any, byte_length: int) -> str:
    chars: list[str] = []
    consumed = 0
    while consumed < byte_length:
        ch = stream.read(1)
        if not ch:
            break
        chars.append(ch)
        consumed += len(ch.encode("utf-8"))
    return "".join(chars)


_PARAM_DESCRIPTIONS: dict[str, str] = {
    "sandbox_id": "Target sandbox identifier (e.g. 'my_world').",
    "target_sandbox_id": "Destination sandbox ID when importing a portable bundle into a fresh sandbox.",
    "title": "Human-readable title.",
    "description": "Human-readable description.",
    "up_to_tx_seq": "Optional transaction sequence number for historical time-travel snapshot.",
    "t": "World-time coordinate (float) to evaluate or project at.",
    "t_from": "Start world-time coordinate (float) for timeline diff.",
    "t_to": "End world-time coordinate (float) for timeline diff.",
    "axis_mode": "Timeline axis mode: 'world_time', 'narrative_order', or 'proper_time'.",
    "axis": "Spacetime slice axis projection (e.g. 'xyt', 'xzt', 'xyw').",
    "branch_id": "Timeline branch identifier (defaults to 'main').",
    "to_branch_id": "Target timeline branch ID for cross-branch diff.",
    "revision_id": "Retcon revision identifier (e.g. 'rev_0', 'rev_1').",
    "to_revision_id": "Target revision ID for cross-revision diff.",
    "compare_revision_id": "Optional baseline revision ID to render ghost diff nodes against.",
    "observer_id": "Perspective observer entity ID, or 'omniscient' for author/god view.",
    "pov_observer_id": "Alias for observer_id specifying the POV character for anti-spoiler filtering.",
    "root_id": "Optional container entity ID to focus the scene hierarchy on.",
    "w_slice": "4D/higher-dimensional W-axis slice coordinate (float).",
    "generator_id": "Fractal/procedural generator ID to unfold.",
    "depth": "Unfolding recursion depth (integer >= 1).",
    "path": "Slash-delimited node path inside a fractal tree (e.g. '0/1').",
    "window_limit": "Maximum number of unfolded nodes to return.",
    "entity_id": "Target entity identifier.",
    "commands": "List of command envelopes [{'command_type': '...', 'payload': {...}}]. Call sandbox_describe_commands to inspect valid command_types and required payload fields.",
    "proposed_commands": "Candidate command envelopes [{'command_type': '...', 'payload': {...}}] to validate for feasibility.",
    "summary_commands": "Candidate command envelopes representing state changes proposed for a chapter.",
    "force_exempt": "If true, bypasses non-hard-invariant rule errors (hard_invariant rules cannot be exempted).",
    "exemption_proofs": "Optional list of structured exemption proof dicts for rule overrides.",
    "focus_entity_ids": "Entity IDs to prioritize via HippoPPR relevance ranking in the writing brief.",
    "chapter_id": "Manuscript chapter identifier (e.g. 'ch_01').",
    "target_container_id": "Optional location/container entity ID where the scene takes place.",
    "proposed_action": "Optional natural-language description of the proposed scene action.",
    "summary": "Brief summary text.",
    "order_key": "Numeric ordering key for sorting chapters or arcs.",
    "world_time": "World-time coordinate bound to this chapter.",
    "entity_ids": "List of entity IDs appearing in this chapter.",
    "event_ids": "List of event IDs occurring in this chapter.",
    "content": "Full chapter prose text (used for SourceSpan validation; stripped automatically during rule evaluation).",
    "plugin_id": "Identifier of the opt-in plugin to mount or unmount.",
    "config": "Optional plugin configuration dictionary.",
    "reason": "Human-readable audit reason for this operation.",
    "query": "Search query string (FTS5 keywords or provenance citation substring).",
    "limit": "Maximum number of results to return.",
    "order_id": "OrderStructure identifier to project.",
    "start": "Start coordinate of the order projection window.",
    "end": "End coordinate of the order projection window.",
    "samples": "Number of sample points to return in the order window.",
    "payload": "Portable sandbox JSON bundle returned by sandbox_export.",
    "label": "Human-readable checkpoint label.",
    "target": "Checkpoint ID (string) or transaction sequence number (integer) to roll back to.",
    "checkpoint_id": "Named checkpoint ID to roll back to.",
    "target_tx_seq": "Transaction sequence number to roll back to.",
    "confidence": "Optional extraction confidence score in [0.0, 1.0].",
    "metadata": "Optional free-form JSON metadata dict attached to this item.",
    "staging_id": "Unique staging batch identifier (auto-generated if omitted on creation).",
    "status": "Staging status filter: 'pending', 'approved', or 'rejected'.",
    "resolution_note": "Reviewer note recorded when approving or rejecting a staged batch.",
    "kind": "Canonical record kind (e.g. 'entity', 'event', 'claim', 'edge', 'chapter', 'narrative_arc', 'scene_transition').",
    "record_id": "Primary identifier of the target canonical record.",
    "vector": "Embedding vector as a list of floats (stored compactly as float16).",
    "query_vector": "Query embedding vector (list of floats) matching the stored vector dimension.",
    "model_id": "Embedding model identifier namespace (defaults to 'default').",
    "vector_model_id": "Embedding model namespace for optional brief vector search (defaults to 'default').",
    "vector_top_k": "Maximum number of semantic vector hits to attach to the writing brief.",
    "kinds": "Optional list of canonical record kinds to filter by.",
    "allowed_record_ids": "Optional whitelist of record IDs to restrict vector search to.",
    "top_k": "Maximum number of top-scoring vector hits to return.",
    "events": "Optional list of event dicts [{'event_id': '...'}]; omit to use active events from the sandbox snapshot.",
    "order_edges": "Optional list of causal/temporal order edges [{'source_id': '...', 'target_id': '...', 'relation': 'before|causes|after|overlaps|same_instant'}]; omit to extract from sandbox edges.",
    "query_pairs": "Optional list of [event_id_a, event_id_b] pairs to classify as before/after/overlaps/same_instant/incomparable.",
}

_PARAM_ENUMS: dict[str, list[str]] = {
    "axis_mode": ["world_time", "narrative_order", "proper_time"],
    "status": ["pending", "approved", "rejected"],
}

_COMMAND_ITEM_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "command_type": {
            "type": "string",
            "description": "Command name (e.g. 'add_entity', 'add_edge', 'add_event', 'add_claim', 'downgrade_to_plane', 'upsert_narrative_arc', 'add_scene_transition'). Call sandbox_describe_commands for full list.",
        },
        "payload": {
            "type": "object",
            "description": "Command-specific fields dictionary. Call sandbox_describe_commands(command_type=...) for exact required/optional keys.",
        },
    },
    "required": ["command_type", "payload"],
}


def _enrich_mcp_tool_schemas(tools: list[dict[str, Any]]) -> list[dict[str, Any]]:
    for tool in tools:
        props = (tool.get("inputSchema") or {}).get("properties") or {}
        for pname, pspec in props.items():
            if not isinstance(pspec, dict):
                continue
            if "description" not in pspec:
                pspec["description"] = _PARAM_DESCRIPTIONS.get(
                    pname, f"Parameter '{pname}' for {tool.get('name', 'tool')}."
                )
            if pname in _PARAM_ENUMS and "enum" not in pspec:
                pspec["enum"] = list(_PARAM_ENUMS[pname])
            if pname in ("commands", "proposed_commands", "summary_commands"):
                pspec["items"] = copy.deepcopy(_COMMAND_ITEM_SCHEMA)
            elif pname == "order_edges":
                pspec["items"] = {
                    "type": "object",
                    "properties": {
                        "source_id": {"type": "string", "description": "Origin event ID."},
                        "target_id": {"type": "string", "description": "Target event ID."},
                        "relation": {
                            "type": "string",
                            "description": "Ordering relation.",
                            "enum": ["before", "causes", "precedes", "triggers", "after", "overlaps", "same_instant"],
                        },
                    },
                    "required": ["source_id", "target_id"],
                }
    return tools


def _tool_definitions() -> list[dict[str, Any]]:
    tools = [
        {
            "name": "sandbox_list",
            "description": "List all registered sandboxes with fact counts and latest tx_seq.",
            "inputSchema": {"type": "object", "properties": {}},
        },
        {
            "name": "sandbox_create",
            "description": "Create a new empty sandbox.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "title": {"type": "string"},
                    "description": {"type": "string"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_snapshot",
            "description": "Retrieve normalized WorldSnapshot for a sandbox.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "up_to_tx_seq": {"type": "integer"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_view_scene",
            "description": "Project spatiotemporal containment scene view with EvaluationReceipt.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "t": {"type": "number"},
                    "axis_mode": {"type": "string"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                    "compare_revision_id": {"type": "string"},
                    "observer_id": {"type": "string"},
                    "root_id": {"type": "string"},
                    "w_slice": {"type": "number"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_view_diff",
            "description": "Project temporal diff transitions and trajectories between t_from and t_to.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "t_from": {"type": "number"},
                    "t_to": {"type": "number"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                    "to_branch_id": {"type": "string"},
                    "to_revision_id": {"type": "string"},
                    "observer_id": {"type": "string"},
                },
                "required": ["sandbox_id", "t_from", "t_to"],
            },
        },
        {
            "name": "sandbox_view_multiverse",
            "description": "Project branches, forks, merges, cross-branch bridges, and proper-time ribbons.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "observer_id": {"type": "string"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_view_slice",
            "description": "Project XYT trajectories, strata layers, or 4D W-axis cross-sections.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "axis": {"type": "string"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                    "observer_id": {"type": "string"},
                    "w_slice": {"type": "number"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_unfold_fractal",
            "description": "Unfold bounded coinductive fractal stream for a SymbolicCollection generator.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "generator_id": {"type": "string"},
                    "depth": {"type": "integer"},
                    "path": {"type": "string"},
                    "window_limit": {"type": "integer"},
                },
                "required": ["sandbox_id", "generator_id"],
            },
        },
        {
            "name": "sandbox_view_entity",
            "description": "Inspect 4-in-1 entity lens (anchor, capabilities, claims, stances, scars, provenance).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "entity_id": {"type": "string"},
                    "t": {"type": "number"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                    "observer_id": {"type": "string"},
                },
                "required": ["sandbox_id", "entity_id"],
            },
        },
        {
            "name": "sandbox_view_factions",
            "description": "Project distributed faction footprints and controlled spaces.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "t": {"type": "number"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                    "observer_id": {"type": "string"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_rehearse_commands",
            "description": "DRY-RUN ONLY: Rehearse commands in memory to check rule violations without saving to SQLite. Use before commit or stage. Call sandbox_describe_commands first if unsure of command_type/payload.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "commands": {"type": "array", "items": {"type": "object"}},
                    "t": {"type": "number"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                },
                "required": ["sandbox_id", "commands"],
            },
        },
        {
            "name": "sandbox_commit_commands",
            "description": "DIRECT WRITE: Atomically validate and commit verified commands to canonical facts. For uncertain/LLM-extracted facts needing review, use sandbox_stage_commands instead. Call sandbox_describe_commands for command_type/payload schemas.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "commands": {"type": "array", "items": {"type": "object"}},
                    "t": {"type": "number"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                    "force_exempt": {"type": "boolean"},
                    "exemption_proofs": {"type": "array", "items": {"type": "object"}},
                },
                "required": ["sandbox_id", "commands"],
            },
        },
        {
            "name": "sandbox_compile_writing_brief",
            "description": "WRITING CONTEXT: Compile a POV-safe, anti-spoiler writing brief (known facts, recent events, narrative arcs, scene transitions, redactions, optional vector_hits). Prefer this over raw search when preparing to write a scene.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "observer_id": {"type": "string"},
                    "pov_observer_id": {"type": "string"},
                    "t": {"type": "number"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                    "focus_entity_ids": {"type": "array", "items": {"type": "string"}},
                    "chapter_id": {"type": "string"},
                    "target_container_id": {"type": "string"},
                    "query_vector": {"type": "array", "items": {"type": "number"}},
                    "vector_model_id": {"type": "string"},
                    "vector_top_k": {"type": "integer"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_check_feasibility",
            "description": "Validate proposed scene actions or commands against active rules.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "proposed_commands": {"type": "array", "items": {"type": "object"}},
                    "observer_id": {"type": "string"},
                    "t": {"type": "number"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                    "target_container_id": {"type": "string"},
                    "proposed_action": {"type": "string"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_upsert_chapter",
            "description": "Create or update a manuscript chapter record bound to world state.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "chapter_id": {"type": "string"},
                    "title": {"type": "string"},
                    "summary": {"type": "string"},
                    "order_key": {"type": "number"},
                    "world_time": {"type": "number"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                    "entity_ids": {"type": "array", "items": {"type": "string"}},
                    "event_ids": {"type": "array", "items": {"type": "string"}},
                    "content": {"type": "string"},
                },
                "required": ["sandbox_id", "chapter_id"],
            },
        },
        {
            "name": "sandbox_list_chapters",
            "description": "List manuscript chapters for a sandbox.",
            "inputSchema": {
                "type": "object",
                "properties": {"sandbox_id": {"type": "string"}},
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_mount_plugin",
            "description": "Mount an opt-in plugin into a sandbox.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "plugin_id": {"type": "string"},
                    "config": {"type": "object"},
                },
                "required": ["sandbox_id", "plugin_id"],
            },
        },
        {
            "name": "sandbox_unmount_plugin",
            "description": "Unmount a plugin losslessly while preserving historical facts as opaque.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "plugin_id": {"type": "string"},
                    "reason": {"type": "string"},
                },
                "required": ["sandbox_id", "plugin_id"],
            },
        },
        {
            "name": "sandbox_plugin_projections",
            "description": "List Slot 4 query projections registered by active plugins in a sandbox.",
            "inputSchema": {
                "type": "object",
                "properties": {"sandbox_id": {"type": "string"}},
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_plugin_visual_metadata",
            "description": "Get Slot 6 visual metadata registered by active plugins in a sandbox.",
            "inputSchema": {
                "type": "object",
                "properties": {"sandbox_id": {"type": "string"}},
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_export",
            "description": "Export a portable single-file JSON payload for a sandbox.",
            "inputSchema": {
                "type": "object",
                "properties": {"sandbox_id": {"type": "string"}},
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_search",
            "description": "KEYWORD SEARCH: Run SQLite FTS5 keyword search across live entities, claims, events, and chapters. For semantic embedding search use sandbox_search_vectors; for POV writing context use sandbox_compile_writing_brief.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "query": {"type": "string"},
                    "limit": {"type": "integer"},
                },
                "required": ["sandbox_id", "query"],
            },
        },
        {
            "name": "sandbox_view_provenance",
            "description": "ENTITY LINEAGE: Inspect physical derivation vs custody/ownership provenance chain for a single entity_id. To search records by chapter/text citation, use sandbox_query_provenance instead.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "entity_id": {"type": "string"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                    "t": {"type": "number"},
                },
                "required": ["sandbox_id", "entity_id"],
            },
        },
        {
            "name": "sandbox_view_order",
            "description": "Project discrete or dense order structure window.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "order_id": {"type": "string"},
                    "start": {"type": "number"},
                    "end": {"type": "number"},
                    "samples": {"type": "integer"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_propose_chapter_delta",
            "description": "Rehearse and bundle chapter world-state deltas with chapter metadata.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "chapter_id": {"type": "string"},
                    "summary_commands": {"type": "array", "items": {"type": "object"}},
                    "t": {"type": "number"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                },
                "required": ["sandbox_id", "chapter_id", "summary_commands"],
            },
        },
        {
            "name": "sandbox_import",
            "description": "Import a portable single-file JSON payload into a sandbox.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "payload": {"type": "object"},
                    "sandbox_id": {"type": "string"},
                    "target_sandbox_id": {"type": "string"},
                },
                "required": ["payload"],
            },
        },
        {
            "name": "sandbox_create_checkpoint",
            "description": "Create a named checkpoint at the current sandbox tx_seq.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "label": {"type": "string"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_list_checkpoints",
            "description": "List saved checkpoints for a sandbox.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_rollback_to_snapshot",
            "description": "Rollback sandbox state to a checkpoint_id or target_tx_seq via append-only compensation.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "target": {"type": ["string", "integer"]},
                    "checkpoint_id": {"type": "string"},
                    "target_tx_seq": {"type": "integer"},
                    "reason": {"type": "string"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_list_plugins",
            "description": "List mounted and available opt-in plugins for a sandbox.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                },
            },
        },
        {
            "name": "sandbox_stage_commands",
            "description": "STAGED WRITE: Park uncertain or high-risk candidate commands in the staging queue for human/workflow review instead of committing directly. Follow up with sandbox_approve_staging or sandbox_reject_staging.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "commands": {"type": "array", "items": {"type": "object"}},
                    "reason": {"type": "string"},
                    "confidence": {"type": "number"},
                    "metadata": {"type": "object"},
                    "staging_id": {"type": "string"},
                },
                "required": ["sandbox_id", "commands"],
            },
        },
        {
            "name": "sandbox_list_staging",
            "description": "List staged command batches for a sandbox.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "status": {"type": "string"},
                    "limit": {"type": "integer"},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_approve_staging",
            "description": "Approve a pending staged batch and commit it atomically to canonical facts.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "staging_id": {"type": "string"},
                    "resolution_note": {"type": "string"},
                    "force_exempt": {"type": "boolean"},
                    "exemption_proofs": {"type": "array", "items": {"type": "object"}},
                },
                "required": ["sandbox_id", "staging_id"],
            },
        },
        {
            "name": "sandbox_reject_staging",
            "description": "Reject a pending staged batch without mutating canonical facts.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "staging_id": {"type": "string"},
                    "resolution_note": {"type": "string"},
                },
                "required": ["sandbox_id", "staging_id"],
            },
        },
        {
            "name": "sandbox_upsert_vector",
            "description": "Store a float16 embedding vector alongside a canonical fact.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "kind": {"type": "string"},
                    "record_id": {"type": "string"},
                    "vector": {"type": "array", "items": {"type": "number"}},
                    "model_id": {"type": "string"},
                },
                "required": ["sandbox_id", "kind", "record_id", "vector"],
            },
        },
        {
            "name": "sandbox_search_vectors",
            "description": "SEMANTIC VECTOR SEARCH: Run symbol-filtered float16 cosine similarity search over stored embeddings (excludes retired records). For keyword search use sandbox_search.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "query_vector": {"type": "array", "items": {"type": "number"}},
                    "model_id": {"type": "string"},
                    "kinds": {"type": "array", "items": {"type": "string"}},
                    "allowed_record_ids": {"type": "array", "items": {"type": "string"}},
                    "top_k": {"type": "integer"},
                },
                "required": ["sandbox_id", "query_vector"],
            },
        },
        {
            "name": "sandbox_query_provenance",
            "description": "CITATION SEARCH: Search canonical records by chapter ID or source provenance text. To inspect a single entity's physical lineage vs custody chain, use sandbox_view_provenance instead.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "query": {"type": "string"},
                    "kinds": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_retire_record",
            "description": "Append a tombstone to retire a canonical record without destructive deletion.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "kind": {"type": "string"},
                    "record_id": {"type": "string"},
                    "reason": {"type": "string"},
                    "branch_id": {"type": "string"},
                    "revision_id": {"type": "string"},
                    "force_exempt": {"type": "boolean"},
                },
                "required": ["sandbox_id", "kind", "record_id"],
            },
        },
        {
            "name": "sandbox_evaluate_partial_order",
            "description": "Evaluate causal/temporal partial order (before/after/overlaps/incomparable and cycle detection).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sandbox_id": {"type": "string"},
                    "events": {"type": "array", "items": {"type": "object"}},
                    "order_edges": {"type": "array", "items": {"type": "object"}},
                    "query_pairs": {"type": "array", "items": {"type": "array", "items": {"type": "string"}}},
                },
                "required": ["sandbox_id"],
            },
        },
        {
            "name": "sandbox_describe_commands",
            "description": "SCHEMA DISCOVERY: Inspect valid command_type names, required/optional payload fields, minimal JSON examples, and tool routing guidance before calling commit/rehearse/stage.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "command_type": {"type": "string", "description": "Optional specific command_type (e.g. 'add_entity', 'add_edge', 'downgrade_to_plane', 'add_scene_transition'). Omit to list all."},
                    "category": {"type": "string", "description": "Optional category filter.", "enum": ["entities", "relations", "events", "epistemics", "planes_and_history", "spacetime_and_laws", "narrative", "plugins_and_registries", "lifecycle", "records"]},
                },
            },
        },
    ]
    return _enrich_mcp_tool_schemas(tools)


class MCPServerAdapter:
    """JSON-RPC 2.0 / MCP stdio server adapter backed by WorldSandboxSDK."""

    def __init__(self, sdk: WorldSandboxSDK) -> None:
        self.sdk = sdk
        self._tools = _tool_definitions()

    def list_tools(self) -> list[dict[str, Any]]:
        return list(self._tools)

    def call_tool(self, name: str, arguments: dict[str, Any] | None = None) -> Any:
        args = dict(arguments or {})

        if name == "sandbox_list":
            return {"sandboxes": self.sdk.list_sandboxes()}
        if name == "sandbox_create":
            return self.sdk.create_sandbox(
                args["sandbox_id"],
                title=str(args.get("title") or args["sandbox_id"]),
                description=str(args.get("description") or ""),
            )
        if name == "sandbox_snapshot":
            return self.sdk.get_snapshot(
                args["sandbox_id"],
                up_to_tx_seq=args.get("up_to_tx_seq"),
            )
        if name == "sandbox_view_scene":
            return self.sdk.view_scene(
                args["sandbox_id"],
                t=args.get("t"),
                axis_mode=str(args.get("axis_mode") or "world_time"),
                branch_id=str(args.get("branch_id") or "main"),
                revision_id=args.get("revision_id"),
                compare_revision_id=args.get("compare_revision_id"),
                observer_id=str(args.get("observer_id") or "omniscient"),
                root_id=args.get("root_id"),
                w_slice=args.get("w_slice"),
            )
        if name == "sandbox_view_diff":
            return self.sdk.view_diff(
                args["sandbox_id"],
                t_from=float(args["t_from"]),
                t_to=float(args["t_to"]),
                branch_id=str(args.get("branch_id") or "main"),
                revision_id=args.get("revision_id"),
                to_branch_id=args.get("to_branch_id"),
                to_revision_id=args.get("to_revision_id"),
                observer_id=str(args.get("observer_id") or "omniscient"),
            )
        if name == "sandbox_view_multiverse":
            return self.sdk.view_multiverse(
                args["sandbox_id"],
                observer_id=str(args.get("observer_id") or "omniscient"),
            )
        if name == "sandbox_view_slice":
            return self.sdk.view_slice(
                args["sandbox_id"],
                axis=str(args.get("axis") or "xyt"),
                branch_id=str(args.get("branch_id") or "main"),
                revision_id=args.get("revision_id"),
                observer_id=str(args.get("observer_id") or "omniscient"),
                w_slice=_opt_float(args, "w_slice", 0.0),
            )
        if name == "sandbox_unfold_fractal":
            return self.sdk.unfold_fractal(
                args["sandbox_id"],
                generator_id=str(args["generator_id"]),
                depth=_opt_int(args, "depth", 2),
                path=str(args.get("path") or ""),
                window_limit=_opt_int(args, "window_limit", 32),
            )
        if name == "sandbox_view_entity":
            return self.sdk.view_entity(
                args["sandbox_id"],
                str(args["entity_id"]),
                t=args.get("t"),
                branch_id=str(args.get("branch_id") or "main"),
                revision_id=args.get("revision_id"),
                observer_id=str(args.get("observer_id") or "omniscient"),
            )
        if name == "sandbox_view_factions":
            return self.sdk.view_factions(
                args["sandbox_id"],
                t=args.get("t"),
                branch_id=str(args.get("branch_id") or "main"),
                revision_id=args.get("revision_id"),
                observer_id=str(args.get("observer_id") or "omniscient"),
            )
        if name == "sandbox_rehearse_commands":
            return self.sdk.rehearse(
                args["sandbox_id"],
                args["commands"],
                t=args.get("t"),
                branch_id=str(args.get("branch_id") or "main"),
                revision_id=args.get("revision_id"),
            )
        if name == "sandbox_commit_commands":
            return self.sdk.commit(
                args["sandbox_id"],
                args["commands"],
                t=args.get("t"),
                branch_id=str(args.get("branch_id") or "main"),
                revision_id=args.get("revision_id"),
                force_exempt=bool(args.get("force_exempt", False)),
                exemption_proofs=args.get("exemption_proofs"),
            )
        if name == "sandbox_compile_writing_brief":
            return self.sdk.compile_writing_brief(
                args["sandbox_id"],
                observer_id=args.get("observer_id"),
                pov_observer_id=args.get("pov_observer_id"),
                t=args.get("t"),
                branch_id=str(args.get("branch_id") or "main"),
                revision_id=args.get("revision_id"),
                focus_entity_ids=args.get("focus_entity_ids"),
                chapter_id=args.get("chapter_id"),
                target_container_id=args.get("target_container_id"),
                query_vector=args.get("query_vector"),
                vector_model_id=str(args.get("vector_model_id") or "default"),
                vector_top_k=_opt_int(args, "vector_top_k", 5),
            )
        if name == "sandbox_check_feasibility":
            return self.sdk.check_scene_feasibility(
                args["sandbox_id"],
                proposed_commands=args.get("proposed_commands"),
                observer_id=args.get("observer_id"),
                pov_observer_id=args.get("pov_observer_id"),
                t=args.get("t"),
                branch_id=str(args.get("branch_id") or "main"),
                revision_id=args.get("revision_id"),
                target_container_id=args.get("target_container_id"),
                proposed_action=args.get("proposed_action"),
            )
        if name == "sandbox_upsert_chapter":
            return self.sdk.upsert_chapter(
                args["sandbox_id"],
                str(args["chapter_id"]),
                title=str(args.get("title") or args["chapter_id"]),
                summary=str(args.get("summary") or ""),
                order_key=args.get("order_key"),
                world_time=args.get("world_time"),
                branch_id=str(args.get("branch_id") or "main"),
                revision_id=str(args.get("revision_id") or "rev_0"),
                entity_ids=args.get("entity_ids"),
                event_ids=args.get("event_ids"),
                content=str(args.get("content") or ""),
            )
        if name == "sandbox_list_chapters":
            return {"chapters": self.sdk.list_chapters(args["sandbox_id"])}
        if name == "sandbox_mount_plugin":
            return self.sdk.mount_plugin(
                args["sandbox_id"],
                str(args["plugin_id"]),
                config=args.get("config"),
            )
        if name == "sandbox_unmount_plugin":
            return self.sdk.unmount_plugin(
                args["sandbox_id"],
                str(args["plugin_id"]),
                reason=str(args.get("reason") or "unmounted"),
            )
        if name == "sandbox_plugin_projections":
            raw_projs = self.sdk.get_plugin_projections(args["sandbox_id"])
            projections_out: dict[str, Any] = {}
            for pname, entry in sorted(raw_projs.items()):
                if isinstance(entry, dict):
                    fn = entry.get("projection")
                    projections_out[pname] = {
                        "name": pname,
                        "plugin_id": entry.get("plugin_id"),
                        "callable_name": getattr(fn, "__name__", None) if callable(fn) else None,
                        "doc": (getattr(fn, "__doc__", None) or "").strip() if callable(fn) else "",
                    }
                else:
                    projections_out[pname] = {"name": pname}
            return {
                "sandbox_id": args["sandbox_id"],
                "projection_names": sorted(projections_out.keys()),
                "projections": projections_out,
            }
        if name == "sandbox_plugin_visual_metadata":
            return {
                "sandbox_id": args["sandbox_id"],
                "visual_metadata": self.sdk.get_plugin_visual_metadata(args["sandbox_id"]),
            }
        if name == "sandbox_export":
            return self.sdk.export_sandbox(args["sandbox_id"])
        if name == "sandbox_search":
            return {
                "results": self.sdk.search_text(
                    args["sandbox_id"],
                    str(args["query"]),
                    limit=_opt_int(args, "limit", 25),
                )
            }
        if name == "sandbox_view_provenance":
            return self.sdk.view_provenance(
                args["sandbox_id"],
                str(args["entity_id"]),
                branch_id=args.get("branch_id"),
                revision_id=args.get("revision_id"),
                t=args.get("t"),
            )
        if name == "sandbox_view_order":
            return self.sdk.view_order(
                args["sandbox_id"],
                order_id=args.get("order_id"),
                start=_opt_float(args, "start", 0.0),
                end=_opt_float(args, "end", 10.0),
                samples=_opt_int(args, "samples", 16),
                branch_id=args.get("branch_id"),
                revision_id=args.get("revision_id"),
            )
        if name == "sandbox_propose_chapter_delta":
            return self.sdk.propose_chapter_delta(
                args["sandbox_id"],
                chapter_id=str(args["chapter_id"]),
                summary_commands=args["summary_commands"],
                t=args.get("t"),
                branch_id=str(args.get("branch_id") or "main"),
                revision_id=args.get("revision_id"),
            )
        if name == "sandbox_import":
            return self.sdk.import_sandbox(
                args["payload"],
                sandbox_id=args.get("sandbox_id"),
                target_sandbox_id=args.get("target_sandbox_id"),
            )
        if name == "sandbox_create_checkpoint":
            return self.sdk.create_checkpoint(
                args["sandbox_id"],
                label=str(args.get("label") or ""),
            )
        if name == "sandbox_list_checkpoints":
            return {"checkpoints": self.sdk.list_checkpoints(args["sandbox_id"])}
        if name == "sandbox_rollback_to_snapshot":
            target = args.get("target")
            if target is None:
                target = args.get("checkpoint_id")
            if target is None:
                target = args.get("target_tx_seq")
            if target is None:
                raise ValueError(
                    "sandbox_rollback_to_snapshot requires 'target', 'checkpoint_id', or 'target_tx_seq'"
                )
            return self.sdk.rollback_to_snapshot(
                args["sandbox_id"],
                target,
                reason=str(args.get("reason") or "rollback"),
            )
        if name == "sandbox_list_plugins":
            return self.sdk.list_plugins(args.get("sandbox_id"))
        if name == "sandbox_stage_commands":
            return self.sdk.stage_commands(
                args["sandbox_id"],
                args["commands"],
                reason=str(args.get("reason") or ""),
                confidence=float(args["confidence"]) if args.get("confidence") is not None else None,
                metadata=args.get("metadata"),
                staging_id=args.get("staging_id"),
            )
        if name == "sandbox_list_staging":
            return {
                "staging_items": self.sdk.list_staging(
                    args["sandbox_id"],
                    status=args.get("status"),
                    limit=_opt_int(args, "limit", 100),
                )
            }
        if name == "sandbox_approve_staging":
            return self.sdk.approve_staging(
                args["sandbox_id"],
                str(args["staging_id"]),
                resolution_note=str(args.get("resolution_note") or "approved"),
                force_exempt=bool(args.get("force_exempt", False)),
                exemption_proofs=args.get("exemption_proofs"),
            )
        if name == "sandbox_reject_staging":
            ok = self.sdk.reject_staging(
                args["sandbox_id"],
                str(args["staging_id"]),
                resolution_note=str(args.get("resolution_note") or "rejected"),
            )
            return {"staging_id": str(args["staging_id"]), "rejected": bool(ok)}
        if name == "sandbox_upsert_vector":
            return self.sdk.upsert_vector(
                args["sandbox_id"],
                str(args["kind"]),
                str(args["record_id"]),
                args["vector"],
                model_id=str(args.get("model_id") or "default"),
            )
        if name == "sandbox_search_vectors":
            return {
                "hits": self.sdk.search_vectors(
                    args["sandbox_id"],
                    args["query_vector"],
                    model_id=str(args.get("model_id") or "default"),
                    kinds=args.get("kinds"),
                    allowed_record_ids=args.get("allowed_record_ids"),
                    top_k=_opt_int(args, "top_k", 10),
                )
            }
        if name == "sandbox_query_provenance":
            return {
                "records": self.sdk.query_provenance(
                    args["sandbox_id"],
                    query=args.get("query"),
                    kinds=args.get("kinds"),
                )
            }
        if name == "sandbox_retire_record":
            return self.sdk.retire_record(
                args["sandbox_id"],
                str(args["kind"]),
                str(args["record_id"]),
                reason=str(args.get("reason") or ""),
                branch_id=args.get("branch_id"),
                revision_id=args.get("revision_id"),
                force_exempt=bool(args.get("force_exempt", False)),
            )
        if name == "sandbox_evaluate_partial_order":
            return self.sdk.evaluate_partial_order(
                args["sandbox_id"],
                events=args.get("events"),
                order_edges=args.get("order_edges"),
                query_pairs=args.get("query_pairs"),
            )
        if name == "sandbox_describe_commands":
            from world_sandbox.api.command_catalog import describe_commands
            return describe_commands(
                command_type=args.get("command_type"),
                category=args.get("category"),
            )
        raise KeyError(f"Unknown MCP tool: {name}")

    def handle_message(self, message: dict[str, Any]) -> dict[str, Any] | None:
        """Process a single JSON-RPC 2.0 request and return a response dict (or None for notifications)."""
        req_id = message.get("id")
        method = str(message.get("method") or "")
        params = message.get("params") if isinstance(message.get("params"), dict) else {}

        # Notifications have no id and expect no reply
        if req_id is None and method.startswith("notifications/"):
            return None

        try:
            if method == "initialize":
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "protocolVersion": PROTOCOL_VERSION,
                        "capabilities": {"tools": {"listChanged": False}},
                        "serverInfo": SERVER_INFO,
                    },
                }

            if method == "ping":
                return {"jsonrpc": "2.0", "id": req_id, "result": {}}

            if method == "tools/list":
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {"tools": self.list_tools()},
                }

            if method == "tools/call":
                tool_name = str(params.get("name") or "")
                tool_args = params.get("arguments")
                if tool_args is not None and not isinstance(tool_args, dict):
                    raise ValueError("tools/call 'arguments' must be an object")
                try:
                    result_obj = self.call_tool(tool_name, tool_args)
                    return {
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "result": {
                            "content": [
                                {
                                    "type": "text",
                                    "text": json.dumps(result_obj, ensure_ascii=False, allow_nan=False),
                                }
                            ],
                            "structuredContent": result_obj,
                            "isError": False,
                        },
                    }
                except Exception as exc:
                    return {
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "result": {
                            "content": [{"type": "text", "text": f"Error: {exc}"}],
                            "isError": True,
                        },
                    }

            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {
                    "code": -32601,
                    "message": f"Method not found: {method}",
                },
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {
                    "code": -32602,
                    "message": str(exc),
                },
            }

    def serve_stdio(
        self,
        in_stream: TextIO | BinaryIO | None = None,
        out_stream: TextIO | BinaryIO | None = None,
    ) -> None:
        """Serve JSON-RPC 2.0 requests line-by-line (and Content-Length framed) over stdio."""
        raw_in = in_stream if in_stream is not None else sys.stdin
        raw_out = out_stream if out_stream is not None else sys.stdout

        in_buf = getattr(raw_in, "buffer", None)
        inp: Any = in_buf if in_buf is not None else raw_in
        in_is_binary = (in_buf is not None) or (not isinstance(inp, io.TextIOBase))

        out_buf = getattr(raw_out, "buffer", None)
        out: Any = out_buf if out_buf is not None else raw_out
        out_is_binary = (out_buf is not None) or (not isinstance(out, io.TextIOBase))

        def _write_reply(reply: dict[str, Any], framed: bool) -> None:
            encoded = json.dumps(
                reply,
                ensure_ascii=False,
                separators=(",", ":"),
                allow_nan=False,
            )
            if framed:
                payload_bytes = encoded.encode("utf-8")
                if out_is_binary:
                    header_bytes = f"Content-Length: {len(payload_bytes)}\r\n\r\n".encode("ascii")
                    out.write(header_bytes + payload_bytes)
                else:
                    out.write(f"Content-Length: {len(payload_bytes)}\r\n\r\n{encoded}")
            else:
                if out_is_binary:
                    out.write((encoded + "\n").encode("utf-8"))
                else:
                    out.write(encoded + "\n")
            out.flush()

        def _decode_line(raw_line: bytes | bytearray | str) -> str:
            if isinstance(raw_line, (bytes, bytearray)):
                return raw_line.decode("utf-8", errors="replace")
            return str(raw_line)

        while True:
            raw_line = inp.readline()
            if not raw_line:
                break
            line_str = _decode_line(raw_line).strip()
            if not line_str:
                continue

            framed = False
            if line_str.lower().startswith("content-length:"):
                framed = True
                raw_len = line_str.split(":", 1)[1].strip()
                try:
                    length = int(raw_len)
                    if length < 0:
                        raise ValueError("Content-Length must be non-negative")
                except ValueError as exc:
                    # Consume any remaining headers up to the blank line
                    while True:
                        hdr = inp.readline()
                        if not hdr or _decode_line(hdr).strip() == "":
                            break
                    _write_reply(
                        {
                            "jsonrpc": "2.0",
                            "id": None,
                            "error": {
                                "code": -32700,
                                "message": f"Invalid Content-Length header ({raw_len!r}): {exc}",
                            },
                        },
                        framed=True,
                    )
                    continue

                # Consume headers up to empty line
                while True:
                    hdr = inp.readline()
                    if not hdr:
                        return
                    if _decode_line(hdr).strip() == "":
                        break

                if in_is_binary:
                    body_bytes = _read_exact_bytes(inp, length)
                    if len(body_bytes) < length:
                        break
                    try:
                        text = body_bytes.decode("utf-8")
                    except UnicodeDecodeError as exc:
                        _write_reply(
                            {
                                "jsonrpc": "2.0",
                                "id": None,
                                "error": {"code": -32700, "message": f"UTF-8 decode error: {exc}"},
                            },
                            framed=True,
                        )
                        continue
                else:
                    text = _read_exact_utf8_from_text(inp, length)
                    if len(text.encode("utf-8")) < length:
                        break
            else:
                text = line_str

            try:
                msg = json.loads(text, parse_constant=_reject_json_constant)
            except RecursionError as exc:
                _write_reply(
                    {
                        "jsonrpc": "2.0",
                        "id": None,
                        "error": {
                            "code": -32600,
                            "message": f"Invalid Request: JSON nesting depth exceeded ({exc})",
                        },
                    },
                    framed=framed,
                )
                continue
            except (json.JSONDecodeError, ValueError) as exc:
                _write_reply(
                    {
                        "jsonrpc": "2.0",
                        "id": None,
                        "error": {"code": -32700, "message": f"Parse error: {exc}"},
                    },
                    framed=framed,
                )
                continue

            if not isinstance(msg, dict):
                _write_reply(
                    {
                        "jsonrpc": "2.0",
                        "id": None,
                        "error": {
                            "code": -32600,
                            "message": "Invalid Request: JSON-RPC message must be an object",
                        },
                    },
                    framed=framed,
                )
                continue
            try:
                reply = self.handle_message(msg)
            except RecursionError as exc:
                reply = {
                    "jsonrpc": "2.0",
                    "id": msg.get("id"),
                    "error": {
                        "code": -32600,
                        "message": f"Invalid Request: recursion depth exceeded ({exc})",
                    },
                }
            if reply is not None:
                _write_reply(reply, framed=framed)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="WorldSandbox V3 MCP stdio server")
    parser.add_argument("--db", default=":memory:", help="SQLite DB path or :memory:")
    parser.add_argument(
        "--bootstrap",
        default=None,
        help="Optional generic module:callable hook invoked with WorldSandboxSDK on startup",
    )
    args = parser.parse_args(argv)

    sdk = WorldSandboxSDK(db_path=args.db)
    if args.bootstrap:
        mod_name, fn_name = args.bootstrap.split(":", 1)
        mod = importlib.import_module(mod_name.strip())
        fn = getattr(mod, fn_name.strip())
        fn(sdk)

    adapter = MCPServerAdapter(sdk)
    try:
        adapter.serve_stdio()
    finally:
        sdk.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
