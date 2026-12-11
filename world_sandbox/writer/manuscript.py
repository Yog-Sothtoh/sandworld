"""Bidirectional manuscript chapter manager linked to OrderStructure, entities, and world_time.

Zone A writer module managing chapter creation, bidirectional entity/event/timeline
binding, OrderStructure synchronization, and dirty-state tracking.
"""

from __future__ import annotations

import copy
from typing import Any

from world_sandbox.kernel.temporal import OrderStructure

CHAPTER_SYNC_STATES: tuple[str, ...] = ("CLEAN", "DIRTY", "PENDING_STATE_SYNC")


class ManuscriptManager:
    """Manages chapters and bidirectional bindings to entities, events, and OrderStructure."""

    def __init__(self, *, order_id: str = "narrative_order") -> None:
        self.order_id = str(order_id or "narrative_order")
        self._chapters: dict[str, dict[str, Any]] = {}
        self._order_kind: str = "discrete"
        self._dense_rule: dict[str, Any] = {}

    def load_from_snapshot(self, snapshot: dict[str, Any]) -> None:
        """Hydrate chapters and narrative OrderStructure from a WorldSnapshot."""
        self._chapters.clear()
        for ch in snapshot.get("chapters") or []:
            if isinstance(ch, dict) and ch.get("chapter_id"):
                cid = str(ch["chapter_id"])
                self._chapters[cid] = copy.deepcopy(ch)
        for order in snapshot.get("order_structures") or []:
            if isinstance(order, dict) and str(order.get("order_id") or "") == self.order_id:
                self._order_kind = str(order.get("kind") or "discrete")
                self._dense_rule = copy.deepcopy(dict(order.get("dense_rule") or {}))
                for item in order.get("items") or []:
                    if not isinstance(item, dict):
                        continue
                    cid = item.get("chapter_id")
                    if cid and str(cid) in self._chapters:
                        if self._chapters[str(cid)].get("order_key") is None and item.get("order_key") is not None:
                            self._chapters[str(cid)]["order_key"] = float(item["order_key"])

    def upsert_chapter(
        self,
        chapter_id: str,
        *,
        title: str = "",
        content: str = "",
        world_time: float | None = None,
        order_key: float | None = None,
        entity_ids: list[str] | None = None,
        event_ids: list[str] | None = None,
        branch_id: str = "main",
        revision_id: str = "rev_0",
        sync_status: str = "DIRTY",
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Create or update a chapter record and mark it for state synchronization."""
        cid = str(chapter_id).strip()
        if not cid:
            raise ValueError("chapter_id must be non-empty")
        if sync_status not in CHAPTER_SYNC_STATES:
            raise ValueError(f"Invalid sync_status '{sync_status}'; expected one of {CHAPTER_SYNC_STATES}")

        existing = self._chapters.get(cid)
        if order_key is None:
            if existing is not None and existing.get("order_key") is not None:
                eff_order_key = float(existing["order_key"])
            else:
                eff_order_key = float(len(self._chapters) + 1)
        else:
            eff_order_key = float(order_key)

        record: dict[str, Any] = {
            "chapter_id": cid,
            "title": str(title or (existing.get("title") if existing else cid)),
            "content": str(content),
            "world_time": float(world_time) if world_time is not None else (existing.get("world_time") if existing else None),
            "order_key": eff_order_key,
            "order_id": self.order_id,
            "entity_ids": sorted({str(x) for x in (entity_ids if entity_ids is not None else (existing.get("entity_ids") if existing else []))}),
            "event_ids": sorted({str(x) for x in (event_ids if event_ids is not None else (existing.get("event_ids") if existing else []))}),
            "branch_id": str(branch_id or "main"),
            "revision_id": str(revision_id or "rev_0"),
            "sync_status": sync_status,
            "last_synced_tx_seq": existing.get("last_synced_tx_seq") if existing else None,
            "metadata": copy.deepcopy(dict(metadata if metadata is not None else (existing.get("metadata") if existing else {}))),
        }
        self._chapters[cid] = record
        return copy.deepcopy(record)

    create_chapter = upsert_chapter

    def get_chapter(self, chapter_id: str) -> dict[str, Any] | None:
        found = self._chapters.get(str(chapter_id))
        return copy.deepcopy(found) if found is not None else None

    def list_chapters(self, *, branch_id: str | None = None) -> list[dict[str, Any]]:
        items = [
            copy.deepcopy(ch)
            for ch in self._chapters.values()
            if branch_id is None or str(ch.get("branch_id", "main")) == branch_id
        ]
        items.sort(
            key=lambda c: (
                float(c["order_key"]) if c.get("order_key") is not None else float("inf"),
                str(c.get("chapter_id") or ""),
            )
        )
        return items

    def bind_entities(self, chapter_id: str, entity_ids: list[str]) -> dict[str, Any]:
        ch = self._chapters.get(str(chapter_id))
        if ch is None:
            raise KeyError(f"Chapter '{chapter_id}' not found")
        merged = sorted(set(ch.get("entity_ids") or []) | {str(e) for e in entity_ids})
        ch["entity_ids"] = merged
        ch["sync_status"] = "PENDING_STATE_SYNC"
        return copy.deepcopy(ch)

    def bind_events(self, chapter_id: str, event_ids: list[str]) -> dict[str, Any]:
        ch = self._chapters.get(str(chapter_id))
        if ch is None:
            raise KeyError(f"Chapter '{chapter_id}' not found")
        merged = sorted(set(ch.get("event_ids") or []) | {str(e) for e in event_ids})
        ch["event_ids"] = merged
        ch["sync_status"] = "PENDING_STATE_SYNC"
        return copy.deepcopy(ch)

    def chapters_for_entity(self, entity_id: str) -> list[dict[str, Any]]:
        eid = str(entity_id)
        return [
            copy.deepcopy(ch)
            for ch in self.list_chapters()
            if eid in (ch.get("entity_ids") or [])
        ]

    def chapters_for_event(self, event_id: str) -> list[dict[str, Any]]:
        evid = str(event_id)
        return [
            copy.deepcopy(ch)
            for ch in self.list_chapters()
            if evid in (ch.get("event_ids") or [])
        ]

    def mark_dirty(
        self,
        chapter_id: str,
        *,
        status: str = "DIRTY",
        reason: str = "",
    ) -> dict[str, Any]:
        if status not in ("DIRTY", "PENDING_STATE_SYNC"):
            raise ValueError(f"Dirty status must be 'DIRTY' or 'PENDING_STATE_SYNC', got '{status}'")
        ch = self._chapters.get(str(chapter_id))
        if ch is None:
            raise KeyError(f"Chapter '{chapter_id}' not found")
        ch["sync_status"] = status
        if reason:
            ch.setdefault("metadata", {})["dirty_reason"] = reason
        return copy.deepcopy(ch)

    def mark_synced(
        self,
        chapter_id: str,
        *,
        tx_seq: int | None = None,
    ) -> dict[str, Any]:
        ch = self._chapters.get(str(chapter_id))
        if ch is None:
            raise KeyError(f"Chapter '{chapter_id}' not found")
        ch["sync_status"] = "CLEAN"
        if tx_seq is not None:
            ch["last_synced_tx_seq"] = int(tx_seq)
        meta = ch.get("metadata")
        if isinstance(meta, dict):
            meta.pop("dirty_reason", None)
        return copy.deepcopy(ch)

    def dirty_chapters(self) -> list[dict[str, Any]]:
        return [
            copy.deepcopy(ch)
            for ch in self.list_chapters()
            if str(ch.get("sync_status") or "CLEAN") != "CLEAN"
        ]

    def build_order_structure(self, *, order_id: str | None = None) -> OrderStructure:
        """Build a canonical Layer 0 OrderStructure synced bidirectionally with chapters."""
        oid = str(order_id or self.order_id)
        items: list[dict[str, Any]] = []
        for idx, ch in enumerate(self.list_chapters()):
            ok = float(ch["order_key"]) if ch.get("order_key") is not None else float(idx + 1)
            items.append(
                {
                    "id": f"unit:{ch['chapter_id']}",
                    "order_key": ok,
                    "label": str(ch.get("title") or ch["chapter_id"]),
                    "world_time": ch.get("world_time"),
                    "chapter_id": ch["chapter_id"],
                }
            )
        return OrderStructure(
            order_id=oid,
            kind=self._order_kind,
            items=items,
            dense_rule=copy.deepcopy(self._dense_rule),
        )

    def to_commands(
        self,
        chapter_id: str,
        *,
        sync_order_structure: bool = True,
    ) -> list[dict[str, Any]]:
        """Compile chapter upsert + OrderStructure sync into CommandBus commands."""
        ch = self.get_chapter(chapter_id)
        if ch is None:
            raise KeyError(f"Chapter '{chapter_id}' not found")
        cmds: list[dict[str, Any]] = [
            {"command_type": "upsert_chapter", "payload": ch},
        ]
        if sync_order_structure:
            order = self.build_order_structure()
            cmds.append({"command_type": "set_order_structure", "payload": order.to_dict()})
        return cmds

    def sync_with_tracker(self, tracker: Any) -> dict[str, Any]:
        """Synchronize dirty/clean chapter states with an agent_hooks SyncStateTracker."""
        for ch in self.list_chapters():
            cid = ch["chapter_id"]
            st = str(ch.get("sync_status") or "CLEAN")
            if st == "CLEAN":
                tracker.mark_clean(cid, tx_seq=ch.get("last_synced_tx_seq"))
            else:
                tracker.mark_dirty(cid, status=st, reason=str((ch.get("metadata") or {}).get("dirty_reason") or ""))
        return tracker.to_dict()
