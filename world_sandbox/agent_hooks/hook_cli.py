"""Antigravity four-hook CLI strictly conforming to the camelCase JSON hook contract (Zone A).

Supported hook events:
- `SessionStart`: restores active sandbox cursor & surfaces any dirty/pending chapters.
- `PreInvocation`: injects concise anti-spoiler / feasibility reminder context.
- `PostToolUse`: marks edited manuscript/chapter files `PENDING_STATE_SYNC`, or marks
  chapters `CLEAN` upon confirmed WorldSandbox commit tools.
- `Stop`: blocks stopping when chapters remain `DIRTY` / `PENDING_STATE_SYNC`, EXCEPT
  when `continuationActive` is true (strict infinite-loop guard!).
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from world_sandbox.agent_hooks.sync_state import SyncStateTracker

_MANUSCRIPT_WRITE_TOOLS = frozenset(
    {
        "write_file",
        "edit_file",
        "write_to_file",
        "replace_file_content",
        "multi_replace_file_content",
        "upsert_chapter",
        "sandbox_upsert_chapter",
        "propose_chapter_delta",
        "sandbox_propose_chapter_delta",
    }
)
_SANDBOX_COMMIT_TOOLS = frozenset(
    {
        "commit_commands",
        "sandbox_commit_commands",
        "sandbox_commit",
        "world_sandbox_commit",
        "commit",
    }
)
_MANUSCRIPT_SUFFIXES = frozenset({".md", ".txt", ".markdown"})


def _extract_file_path(payload: dict[str, Any]) -> str | None:
    for container in (
        payload,
        payload.get("toolInput") if isinstance(payload.get("toolInput"), dict) else {},
        payload.get("tool_input") if isinstance(payload.get("tool_input"), dict) else {},
    ):
        for key in ("filePath", "file_path", "path", "Path", "TargetFile"):
            val = container.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
    return None


def _extract_chapter_id(payload: dict[str, Any], file_path: str | None) -> str | None:
    for container in (
        payload,
        payload.get("toolInput") if isinstance(payload.get("toolInput"), dict) else {},
        payload.get("tool_input") if isinstance(payload.get("tool_input"), dict) else {},
    ):
        for key in ("chapterId", "chapter_id"):
            val = container.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
    if file_path:
        p = Path(file_path)
        if p.suffix.lower() in _MANUSCRIPT_SUFFIXES or "chapter" in file_path.lower() or "manuscript" in file_path.lower():
            return p.stem
    return None


def _normalize_tool_name(tool_name: str) -> str:
    low = tool_name.strip().lower()
    for sep in (":", "/", "."):
        if sep in low:
            low = low.rsplit(sep, 1)[-1]
    if "__" in low:
        low = low.rsplit("__", 1)[-1]
    return low


def _collect_output_dicts(obj: Any, out: list[dict[str, Any]], *, depth: int = 0) -> None:
    if depth > 4 or obj is None:
        return
    if isinstance(obj, str):
        stripped = obj.strip()
        if stripped.startswith("{") and stripped.endswith("}"):
            try:
                parsed = json.loads(stripped)
            except Exception:
                return
            if isinstance(parsed, dict):
                _collect_output_dicts(parsed, out, depth=depth + 1)
        return
    if isinstance(obj, dict):
        out.append(obj)
        sc = obj.get("structuredContent") or obj.get("structured_content")
        if sc is not None:
            _collect_output_dicts(sc, out, depth=depth + 1)
        res = obj.get("result")
        if res is not None:
            _collect_output_dicts(res, out, depth=depth + 1)
        content = obj.get("content")
        if isinstance(content, list):
            for item in content:
                if isinstance(item, dict):
                    txt = item.get("text")
                    if isinstance(txt, str):
                        _collect_output_dicts(txt, out, depth=depth + 1)
                    elif isinstance(item.get("json"), dict):
                        _collect_output_dicts(item["json"], out, depth=depth + 1)


def _extract_tool_output_dicts(payload: dict[str, Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for key in ("toolOutput", "tool_output"):
        if key in payload:
            _collect_output_dicts(payload.get(key), out)
    return out


def _is_commit_tool(tool_name: str, payload: dict[str, Any]) -> bool:
    low = _normalize_tool_name(tool_name)
    if (
        low in _SANDBOX_COMMIT_TOOLS
        or low.endswith("_commit")
        or low.endswith("_commit_commands")
    ):
        return True
    for d in _extract_tool_output_dicts(payload):
        if d.get("committed") is True:
            return True
    return False


def _is_manuscript_write_tool(tool_name: str) -> bool:
    low = _normalize_tool_name(tool_name)
    return low in _MANUSCRIPT_WRITE_TOOLS


def _extract_tx_seq(payload: dict[str, Any]) -> int | None:
    containers: list[dict[str, Any]] = [payload, *_extract_tool_output_dicts(payload)]
    for container in containers:
        for key in ("latestTxSeq", "latest_tx_seq", "txSeq", "tx_seq"):
            val = container.get(key)
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                return int(val)
    return None


def _resolve_state_path(payload: dict[str, Any], state_path: str | Path | None) -> Path | None:
    if state_path is not None:
        return Path(state_path)
    raw = payload.get("statePath") or payload.get("state_path")
    if isinstance(raw, str) and raw.strip():
        return Path(raw.strip())
    return None


def handle_hook_event(
    event_type: str,
    payload: dict[str, Any] | None = None,
    *,
    state_path: str | Path | None = None,
) -> dict[str, Any]:
    """Process one Antigravity hook lifecycle event and return camelCase JSON response."""
    data = dict(payload or {})
    resolved_path = _resolve_state_path(data, state_path)
    tracker = SyncStateTracker(resolved_path)

    ev_norm = str(event_type or "").strip()
    sandbox_hint = data.get("sandboxId") or data.get("sandbox_id")
    if sandbox_hint:
        tracker.set_active_sandbox(str(sandbox_hint))

    if ev_norm == "SessionStart":
        dirty = tracker.dirty_chapters()
        if dirty:
            names = ", ".join(f"{c['chapter_id']}({c['status']})" for c in dirty)
            ctx_msg = (
                f"WorldSandbox SessionStart: activeSandbox={tracker.active_sandbox_id or 'unset'}, "
                f"lastSyncedTxSeq={tracker.last_synced_tx_seq}. "
                f"Pending chapters requiring state reconciliation: {names}."
            )
        else:
            ctx_msg = (
                f"WorldSandbox SessionStart: activeSandbox={tracker.active_sandbox_id or 'unset'}, "
                f"lastSyncedTxSeq={tracker.last_synced_tx_seq}. All tracked chapters are CLEAN."
            )
        return {
            "continue": True,
            "hookEventName": "SessionStart",
            "additionalContext": ctx_msg,
            "systemMessage": ctx_msg,
            "pendingChapters": dirty,
            "syncState": tracker.to_dict(),
        }

    if ev_norm in ("PreInvocation", "PreToolUse"):
        dirty = tracker.dirty_chapters()
        reminders = [
            "WorldSandbox Consistency Protocol: call sandbox_compile_writing_brief for the active POV & timestamp t "
            "before drafting prose, respect all RedactionMask/received_at/modal/apophatic guards, "
            "and rehearse mutations via sandbox_check_feasibility before sandbox_commit_commands."
        ]
        if dirty:
            names = ", ".join(c["chapter_id"] for c in dirty)
            reminders.append(
                f"Warning: {len(dirty)} chapter(s) currently pending WorldSandbox state sync: {names}."
            )
        ctx_msg = " ".join(reminders)
        return {
            "continue": True,
            "hookEventName": ev_norm,
            "additionalContext": ctx_msg,
            "pendingChapters": dirty,
            "syncState": tracker.to_dict(),
        }

    if ev_norm == "PostToolUse":
        tool_name = str(data.get("toolName") or data.get("tool_name") or "").strip()
        file_path = _extract_file_path(data)
        chapter_id = _extract_chapter_id(data, file_path)
        tx_seq = _extract_tx_seq(data)

        action_note = "No manuscript or ledger sync change detected."
        if _is_commit_tool(tool_name, data):
            if chapter_id and chapter_id in tracker.chapters:
                tracker.mark_clean(chapter_id, tx_seq=tx_seq)
                action_note = (
                    f"Marked chapter '{chapter_id}' CLEAN after WorldSandbox commit "
                    f"(txSeq={tracker.last_synced_tx_seq})."
                )
            else:
                tracker.mark_all_clean(tx_seq=tx_seq)
                action_note = (
                    f"Marked all tracked chapters CLEAN after WorldSandbox commit "
                    f"(txSeq={tracker.last_synced_tx_seq})."
                )
        elif _is_manuscript_write_tool(tool_name) or chapter_id is not None:
            if chapter_id:
                tracker.mark_pending_sync(
                    chapter_id,
                    file_path=file_path,
                    reason=f"Modified via tool '{tool_name or 'editor'}'; sync world delta.",
                )
                action_note = (
                    f"Marked chapter '{chapter_id}' as PENDING_STATE_SYNC following '{tool_name}'. "
                    "Rehearse and commit chapter world-state deltas before stopping."
                )

        dirty = tracker.dirty_chapters()
        return {
            "continue": True,
            "hookEventName": "PostToolUse",
            "additionalContext": action_note,
            "dirtyCount": len(dirty),
            "pendingChapters": dirty,
            "syncState": tracker.to_dict(),
        }

    if ev_norm == "Stop":
        # CRITICAL infinite-loop guard: if continuationActive is already true, ALWAYS allow stop!
        continuation_active = bool(
            data.get("continuationActive")
            or data.get("continuation_active")
            or data.get("stopHookActive")
            or data.get("stop_hook_active")
        )
        dirty = tracker.dirty_chapters()

        if continuation_active:
            return {
                "continue": True,
                "decision": "allow",
                "hookEventName": "Stop",
                "continuationActive": True,
                "systemMessage": (
                    "Allowing stop because continuationActive is true (infinite-loop guard active)."
                ),
                "pendingChapters": dirty,
                "syncState": tracker.to_dict(),
            }

        if dirty:
            names = ", ".join(f"{c['chapter_id']}({c['status']})" for c in dirty)
            reason = (
                f"Pending WorldSandbox state sync for {len(dirty)} chapter(s): {names}. "
                "Run sandbox_propose_chapter_delta / sandbox_check_feasibility and sandbox_commit_commands before stopping."
            )
            return {
                "continue": False,
                "decision": "block",
                "hookEventName": "Stop",
                "continuationActive": False,
                "reason": reason,
                "additionalContext": reason,
                "pendingChapters": dirty,
                "syncState": tracker.to_dict(),
            }

        return {
            "continue": True,
            "decision": "allow",
            "hookEventName": "Stop",
            "continuationActive": False,
            "systemMessage": "All manuscript chapters are CLEAN and synced with WorldSandbox.",
            "pendingChapters": [],
            "syncState": tracker.to_dict(),
        }

    return {
        "continue": True,
        "hookEventName": ev_norm or "Unknown",
        "systemMessage": f"Unsupported hook event '{ev_norm}'; continuing cleanly.",
        "syncState": tracker.to_dict(),
    }


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint reading Antigravity hook JSON payload from --payload or stdin."""
    parser = argparse.ArgumentParser(
        prog="world-sandbox-hook",
        description="WorldSandbox V3 Antigravity consistency hook CLI.",
    )
    parser.add_argument(
        "--event",
        required=True,
        choices=["SessionStart", "PreInvocation", "PostToolUse", "Stop"],
        help="Hook lifecycle event name.",
    )
    parser.add_argument(
        "--state-path",
        default=".world_sandbox_sync_state.json",
        help="Path to the persistent JSON sync state file.",
    )
    parser.add_argument(
        "--payload",
        default=None,
        help="Optional inline JSON payload string (otherwise read from stdin if piped).",
    )
    args = parser.parse_args(argv)

    raw_payload: dict[str, Any] = {}
    if args.payload is not None:
        raw_payload = json.loads(args.payload)
    elif not sys.stdin.isatty():
        stdin_text = sys.stdin.read().strip()
        if stdin_text:
            raw_payload = json.loads(stdin_text)

    result = handle_hook_event(
        args.event,
        raw_payload if isinstance(raw_payload, dict) else {},
        state_path=args.state_path,
    )
    sys.stdout.write(json.dumps(result, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
