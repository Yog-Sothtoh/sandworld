"""Persistent JSON sync-state tracker for WorldSandbox chapter consistency hooks (Zone A).

Tracks active sandbox ID, last synchronized ledger `tx_seq`, and per-chapter sync state
(`CLEAN`, `DIRTY`, `PENDING_STATE_SYNC`) cleanly in UTF-8 JSON without BOM.
"""

from __future__ import annotations

import copy
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SYNC_STATUSES: tuple[str, ...] = ("CLEAN", "DIRTY", "PENDING_STATE_SYNC")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class SyncStateTracker:
    """Persists chapter dirty/pending sync flags and world ledger cursor as JSON."""

    def __init__(self, state_path: str | Path | None = None) -> None:
        self.state_path: Path | None = Path(state_path).resolve() if state_path is not None else None
        self.active_sandbox_id: str | None = None
        self.last_synced_tx_seq: int = 0
        self.chapters: dict[str, dict[str, Any]] = {}
        self.updated_at: str = _utc_now_iso()
        if self.state_path is not None and self.state_path.is_file():
            self.load()

    def load(self) -> dict[str, Any]:
        """Reload tracker state from `state_path` if present."""
        if self.state_path is None or not self.state_path.is_file():
            return self.to_dict()
        raw = json.loads(self.state_path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return self.to_dict()
        self.active_sandbox_id = (
            str(raw["active_sandbox_id"]) if raw.get("active_sandbox_id") is not None else None
        )
        self.last_synced_tx_seq = int(raw.get("last_synced_tx_seq") or 0)
        self.updated_at = str(raw.get("updated_at") or _utc_now_iso())
        raw_ch = raw.get("chapters") or {}
        self.chapters = {}
        if isinstance(raw_ch, dict):
            for cid, entry in raw_ch.items():
                if isinstance(entry, dict):
                    st = str(entry.get("status") or "CLEAN")
                    if st not in SYNC_STATUSES:
                        st = "DIRTY"
                    self.chapters[str(cid)] = {
                        "chapter_id": str(cid),
                        "status": st,
                        "file_path": entry.get("file_path"),
                        "reason": str(entry.get("reason") or ""),
                        "synced_tx_seq": entry.get("synced_tx_seq"),
                        "updated_at": str(entry.get("updated_at") or self.updated_at),
                    }
        return self.to_dict()

    def save(self) -> dict[str, Any]:
        """Persist tracker state to `state_path` in UTF-8 without BOM."""
        self.updated_at = _utc_now_iso()
        data = self.to_dict()
        if self.state_path is not None:
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            self.state_path.write_text(
                json.dumps(data, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
        return data

    def set_active_sandbox(
        self,
        sandbox_id: str | None,
        *,
        tx_seq: int | None = None,
    ) -> dict[str, Any]:
        self.active_sandbox_id = str(sandbox_id) if sandbox_id else None
        if tx_seq is not None:
            self.last_synced_tx_seq = max(self.last_synced_tx_seq, int(tx_seq))
        return self.save()

    def mark_dirty(
        self,
        chapter_id: str,
        *,
        status: str = "DIRTY",
        file_path: str | None = None,
        reason: str = "",
    ) -> dict[str, Any]:
        if status not in ("DIRTY", "PENDING_STATE_SYNC"):
            raise ValueError(f"Dirty status must be 'DIRTY' or 'PENDING_STATE_SYNC', got '{status}'")
        cid = str(chapter_id).strip()
        if not cid:
            raise ValueError("chapter_id must be non-empty")
        prev = self.chapters.get(cid) or {}
        entry = {
            "chapter_id": cid,
            "status": status,
            "file_path": str(file_path) if file_path is not None else prev.get("file_path"),
            "reason": str(reason or prev.get("reason") or ""),
            "synced_tx_seq": prev.get("synced_tx_seq"),
            "updated_at": _utc_now_iso(),
        }
        self.chapters[cid] = entry
        self.save()
        return copy.deepcopy(entry)

    def mark_pending_sync(
        self,
        chapter_id: str,
        *,
        file_path: str | None = None,
        reason: str = "",
    ) -> dict[str, Any]:
        return self.mark_dirty(
            chapter_id,
            status="PENDING_STATE_SYNC",
            file_path=file_path,
            reason=reason or "Chapter modified; awaiting WorldSandbox state commit.",
        )

    def mark_clean(
        self,
        chapter_id: str,
        *,
        tx_seq: int | None = None,
    ) -> dict[str, Any]:
        cid = str(chapter_id).strip()
        if not cid:
            raise ValueError("chapter_id must be non-empty")
        if tx_seq is not None:
            self.last_synced_tx_seq = max(self.last_synced_tx_seq, int(tx_seq))
        prev = self.chapters.get(cid) or {}
        entry = {
            "chapter_id": cid,
            "status": "CLEAN",
            "file_path": prev.get("file_path"),
            "reason": "",
            "synced_tx_seq": int(tx_seq) if tx_seq is not None else self.last_synced_tx_seq,
            "updated_at": _utc_now_iso(),
        }
        self.chapters[cid] = entry
        self.save()
        return copy.deepcopy(entry)

    def mark_all_clean(self, *, tx_seq: int | None = None) -> dict[str, Any]:
        if tx_seq is not None:
            self.last_synced_tx_seq = max(self.last_synced_tx_seq, int(tx_seq))
        now = _utc_now_iso()
        for cid, entry in self.chapters.items():
            entry["status"] = "CLEAN"
            entry["reason"] = ""
            entry["synced_tx_seq"] = self.last_synced_tx_seq
            entry["updated_at"] = now
        return self.save()

    def dirty_chapters(self) -> list[dict[str, Any]]:
        out = [
            copy.deepcopy(entry)
            for entry in self.chapters.values()
            if entry.get("status") in ("DIRTY", "PENDING_STATE_SYNC")
        ]
        out.sort(key=lambda item: str(item.get("chapter_id") or ""))
        return out

    def has_pending_sync(self) -> bool:
        return len(self.dirty_chapters()) > 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "active_sandbox_id": self.active_sandbox_id,
            "last_synced_tx_seq": self.last_synced_tx_seq,
            "updated_at": self.updated_at,
            "chapters": copy.deepcopy(self.chapters),
        }
