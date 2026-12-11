"""WorldSandbox V3 Antigravity native four-hook consistency package (Zone A)."""

from world_sandbox.agent_hooks.hook_cli import handle_hook_event, main
from world_sandbox.agent_hooks.sync_state import SYNC_STATUSES, SyncStateTracker
from world_sandbox.agent_hooks.templates import (
    build_hooks_json,
    build_mcp_config,
    build_writing_skill_markdown,
    export_hook_templates,
)

__all__ = [
    "SYNC_STATUSES",
    "SyncStateTracker",
    "build_hooks_json",
    "build_mcp_config",
    "build_writing_skill_markdown",
    "export_hook_templates",
    "handle_hook_event",
    "main",
]
