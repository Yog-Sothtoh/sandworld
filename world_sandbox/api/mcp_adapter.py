"""Local JSON-RPC 2.0 / MCP stdio adapter for WorldSandbox V3 (Zone A).

Exposes sandbox inspection, projections, command rehearsal/commit, writer brief,
feasibility checks, and chapter synchronization tools over standard MCP stdio.
"""

from __future__ import annotations

import argparse
import importlib
import io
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


def _tool_definitions() -> list[dict[str, Any]]:
    return [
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
            "description": "Dry-run commands against active laws without mutating SQLite.",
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
            "description": "Rehearse and atomically commit commands into the append-only SQLite ledger.",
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
            "description": "Compile an anti-spoiler POV writing brief with redaction, scar, and law guards.",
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
            "description": "Run FTS5 full-text search across claims, events, entities, and chapters.",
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
            "description": "Inspect physical lineage vs custody provenance for an entity.",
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
    ]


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
