"""One-click export templates for Antigravity hooks, local MCP server, and writing skill (Zone A)."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any


def build_hooks_json(*, python_executable: str | None = None, state_path: str = ".world_sandbox_sync_state.json") -> dict[str, Any]:
    """Build Antigravity `.agents/hooks.json` configuration using camelCase contract."""
    py = python_executable or sys.executable or "python"

    def _entry(event_name: str) -> list[dict[str, Any]]:
        return [
            {
                "type": "command",
                "command": py,
                "args": [
                    "-m",
                    "world_sandbox.agent_hooks.hook_cli",
                    "--event",
                    event_name,
                    "--state-path",
                    state_path,
                ],
                "timeoutMs": 5000,
            }
        ]

    return {
        "schemaVersion": "1.0.0",
        "hooks": {
            "SessionStart": _entry("SessionStart"),
            "PreInvocation": _entry("PreInvocation"),
            "PostToolUse": _entry("PostToolUse"),
            "Stop": _entry("Stop"),
        },
    }


def build_mcp_config(*, db_path: str = "sandbox.db", python_executable: str | None = None) -> dict[str, Any]:
    """Build local stdio MCP server configuration for WorldSandbox V3."""
    py = python_executable or sys.executable or "python"
    return {
        "mcpServers": {
            "world-sandbox": {
                "command": py,
                "args": [
                    "-m",
                    "world_sandbox.api.mcp_adapter",
                    "--db",
                    str(db_path),
                ],
                "env": {
                    "PYTHONUTF8": "1",
                },
            }
        }
    }


def build_writing_skill_markdown(*, db_path: str = "sandbox.db") -> str:
    """Build domain-neutral Agent Writing Skill workflow document."""
    return f"""---
name: world-sandbox-writer
description: Consistent long-form prose drafting synchronized with WorldSandbox V3 state ledger.
---

# WorldSandbox V3 Consistency Writing Workflow

Database Ledger: `{db_path}`

## 1. Pre-Flight Brief Compilation
Before drafting any scene or chapter:
1. Call `sandbox_compile_writing_brief` with the exact `observer_id` (POV), target world time `t`, active `branch_id`, and `revision_id`.
2. Strictly obey every boundary emitted in the brief:
   - **Temporal & Latency Guards**: Never leak facts with `valid_from > t` or claims whose `received_at_by_observer` has not yet arrived.
   - **RedactionMask Guards**: Never mention, describe, or allow perception of redacted targets by non-exempt observers.
   - **Epistemic Stance (`suspend`)**: Preserve active epistemic suspension without forcing belief or denial.
   - **Modal Preservation**: Never collapse `potential` or `superposed` states into `actual` without an explicit `ObservationReadEvent`.
   - **Dual-Truth & Braided History**: Preserve `paraconsistent_both` and `braided_layers` facts without flattening them into one exclusive branch.
   - **Apophatic Handles**: Never assert positive literal attributes on `apophatic_only` handles.
   - **Residual Scars**: Surface `ResidualScar` ghost memories strictly for the scarred observer only.

## 2. Scene Feasibility Dry-Run
Before writing irreversible plot mutations:
1. Assemble candidate state/location/event commands and invoke `sandbox_check_feasibility`.
2. Inspect every `RuleDiagnostic`, `RuleProposal`, and graded `EvaluationReceipt`.
3. Resolve blocking errors or supply an explicit audited `exemption_proof` when justified.

## 3. Post-Flight Ledger Reconciliation
After drafting or editing a chapter file:
1. Run `sandbox_propose_chapter_delta` to bundle world-state updates with bidirectional chapter metadata (`world_time`, `entity_ids`, `event_ids`).
2. Commit through the single write gateway (`sandbox_commit_commands`) so the append-only SQLite ledger, graph index, and 3D viewport stay synchronized and all pending chapters transition back to `CLEAN`.
"""


def export_hook_templates(
    output_dir: str | Path,
    *,
    db_path: str = "sandbox.db",
    python_executable: str | None = None,
    state_path: str = ".world_sandbox_sync_state.json",
) -> dict[str, str]:
    """Export `.agents/hooks.json`, `mcp_config.json`, and `writing_skill.md` in UTF-8 (no BOM)."""
    base = Path(output_dir).resolve()
    agents_dir = base / ".agents"
    agents_dir.mkdir(parents=True, exist_ok=True)

    hooks_path = agents_dir / "hooks.json"
    mcp_path = base / "mcp_config.json"
    skill_path = base / "writing_skill.md"

    hooks_payload = build_hooks_json(
        python_executable=python_executable,
        state_path=state_path,
    )
    mcp_payload = build_mcp_config(
        db_path=db_path,
        python_executable=python_executable,
    )
    skill_md = build_writing_skill_markdown(db_path=db_path)

    hooks_path.write_text(
        json.dumps(hooks_payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    mcp_path.write_text(
        json.dumps(mcp_payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    skill_path.write_text(skill_md, encoding="utf-8")

    return {
        "hooks_json": str(hooks_path),
        "mcp_config": str(mcp_path),
        "writing_skill": str(skill_path),
    }


__all__ = [
    "build_hooks_json",
    "build_mcp_config",
    "build_writing_skill_markdown",
    "export_hook_templates",
]
