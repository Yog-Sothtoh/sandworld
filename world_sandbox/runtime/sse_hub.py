"""Thread-safe Server-Sent Events (SSE) pub/sub hub for WorldSandbox V3 runtime.

Zone A pure infrastructure adapter: zero domain vocabulary, zero external dependencies.
Supports per-sandbox channels plus wildcard '*' subscribers and bounded event replay.
"""

from __future__ import annotations

import copy
import json
import queue
import threading
import uuid
from collections import deque
from datetime import datetime, timezone
from typing import Any, Iterator

from world_sandbox.kernel.ports import EventBroadcasterPort


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def format_sse_event(event: dict[str, Any]) -> str:
    """Serialize an event dictionary into wire-format SSE text."""
    seq = event.get("seq")
    raw_event_type = str(event.get("event") or "message")
    event_type = raw_event_type.replace("\r", "").replace("\n", "") or "message"
    payload = json.dumps(event, ensure_ascii=False, separators=(",", ":"))
    lines: list[str] = []
    if seq is not None:
        seq_str = str(seq).replace("\r", "").replace("\n", "")
        if seq_str:
            lines.append(f"id: {seq_str}")
    lines.append(f"event: {event_type}")
    for line in payload.splitlines() or ["{}"]:
        lines.append(f"data: {line}")
    return "\n".join(lines) + "\n\n"


class SSESubscription:
    """Handle for an active SSE channel subscription."""

    def __init__(
        self,
        hub: SSEHub,
        sub_id: str,
        sandbox_id: str,
        event_queue: queue.Queue[dict[str, Any] | None],
    ) -> None:
        self._hub = hub
        self.sub_id = sub_id
        self.sandbox_id = sandbox_id
        self.queue = event_queue
        self._closed = False

    @property
    def closed(self) -> bool:
        return self._closed

    def get(self, timeout: float | None = None) -> dict[str, Any] | None:
        """Read the next event dict, returning None on timeout or closure."""
        if self._closed and self.queue.empty():
            return None
        try:
            item = self.queue.get(timeout=timeout)
        except queue.Empty:
            return None
        if item is None:
            self._closed = True
            return None
        return item

    def iter_events(
        self,
        *,
        heartbeat_seconds: float = 15.0,
        max_events: int | None = None,
    ) -> Iterator[dict[str, Any]]:
        """Yield event dicts, emitting synthetic heartbeat dicts on idle timeout."""
        emitted = 0
        while not self._closed:
            if max_events is not None and emitted >= max_events:
                break
            try:
                item = self.queue.get(timeout=heartbeat_seconds)
            except queue.Empty:
                if self._closed:
                    break
                hb = {
                    "seq": None,
                    "event": "heartbeat",
                    "sandbox_id": self.sandbox_id,
                    "timestamp": _utc_now_iso(),
                    "data": {"status": "alive"},
                }
                emitted += 1
                yield hb
                continue
            if item is None:
                self._closed = True
                break
            emitted += 1
            yield item

    def iter_sse(
        self,
        *,
        heartbeat_seconds: float = 15.0,
        max_events: int | None = None,
    ) -> Iterator[str]:
        """Yield wire-format SSE event strings."""
        for ev in self.iter_events(
            heartbeat_seconds=heartbeat_seconds,
            max_events=max_events,
        ):
            yield format_sse_event(ev)

    def close(self) -> None:
        if not self._closed:
            self._closed = True
            self._hub.unsubscribe(self.sub_id)

    def __enter__(self) -> SSESubscription:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()


class SSEHub(EventBroadcasterPort):
    """Thread-safe pub/sub broker for real-time WorldSandbox V3 delta events."""

    SUPPORTED_EVENTS: tuple[str, ...] = (
        "commit",
        "sandbox_created",
        "plugin_changed",
        "heartbeat",
        "resync_required",
    )

    def __init__(self, *, max_queue_size: int = 256, history_limit: int = 512) -> None:
        self._lock = threading.RLock()
        self._max_queue_size = max(1, int(max_queue_size))
        self._history: deque[dict[str, Any]] = deque(maxlen=max(1, int(history_limit)))
        self._seq = 0
        self._channels: dict[str, dict[str, queue.Queue[dict[str, Any] | None]]] = {}
        self._sub_index: dict[str, str] = {}

    def subscribe(
        self,
        sandbox_id: str = "*",
        *,
        last_event_seq: int | None = None,
    ) -> SSESubscription:
        """Register a subscriber queue for a sandbox_id or wildcard '*'."""
        channel = str(sandbox_id or "*")
        sub_id = uuid.uuid4().hex
        q: queue.Queue[dict[str, Any] | None] = queue.Queue(maxsize=self._max_queue_size)
        with self._lock:
            self._channels.setdefault(channel, {})[sub_id] = q
            self._sub_index[sub_id] = channel
            if last_event_seq is not None:
                req_seq = int(last_event_seq)
                matching_past = [
                    past
                    for past in self._history
                    if past["seq"] > req_seq
                    and (channel == "*" or past["sandbox_id"] == channel or past["sandbox_id"] == "*")
                ]
                oldest_seq = int(self._history[0]["seq"]) if self._history else None
                history_overflow = (
                    oldest_seq is not None and req_seq < oldest_seq - 1
                ) or (not self._history and self._seq > req_seq)
                queue_overflow = len(matching_past) > self._max_queue_size
                if history_overflow or queue_overflow:
                    dropped_from_history = (
                        max(0, (oldest_seq - 1) - req_seq)
                        if history_overflow and oldest_seq is not None
                        else (max(0, self._seq - req_seq) if history_overflow else 0)
                    )
                    keep_count = max(0, self._max_queue_size - 1)
                    dropped_from_queue = max(0, len(matching_past) - keep_count)
                    resync_event: dict[str, Any] = {
                        "seq": None,
                        "event": "resync_required",
                        "sandbox_id": channel,
                        "timestamp": _utc_now_iso(),
                        "data": {
                            "reason": "replay_overflow",
                            "last_event_seq": req_seq,
                            "oldest_available_seq": oldest_seq,
                            "latest_seq": self._seq,
                            "dropped_count": dropped_from_history + dropped_from_queue,
                        },
                    }
                    self._enqueue_nonblocking(q, copy.deepcopy(resync_event))
                    if keep_count > 0:
                        for past in matching_past[-keep_count:]:
                            self._enqueue_nonblocking(q, copy.deepcopy(past))
                else:
                    for past in matching_past:
                        self._enqueue_nonblocking(q, copy.deepcopy(past))
        return SSESubscription(self, sub_id, channel, q)

    def unsubscribe(self, subscription: str | SSESubscription) -> bool:
        """Remove a subscriber by subscription handle or sub_id."""
        sub_id = subscription.sub_id if isinstance(subscription, SSESubscription) else str(subscription)
        with self._lock:
            channel = self._sub_index.pop(sub_id, None)
            if channel is None:
                return False
            bucket = self._channels.get(channel)
            if bucket is not None:
                q = bucket.pop(sub_id, None)
                if q is not None:
                    self._enqueue_nonblocking(q, None)
                if not bucket:
                    self._channels.pop(channel, None)
            return True

    def publish(
        self,
        sandbox_id: str,
        event_type: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Broadcast a structured JSON event to matching sandbox and '*' subscribers."""
        target = str(sandbox_id or "*")
        etype = str(event_type or "commit")
        data = copy.deepcopy(payload) if payload is not None else {}

        with self._lock:
            self._seq += 1
            event: dict[str, Any] = {
                "seq": self._seq,
                "event": etype,
                "sandbox_id": target,
                "timestamp": _utc_now_iso(),
                "data": data,
            }
            self._history.append(event)

            deliver_queues: list[queue.Queue[dict[str, Any] | None]] = []
            seen_ids: set[str] = set()
            if target == "*":
                for bucket in self._channels.values():
                    for sid, q in bucket.items():
                        if sid not in seen_ids:
                            seen_ids.add(sid)
                            deliver_queues.append(q)
            else:
                for channel in (target, "*"):
                    bucket = self._channels.get(channel)
                    if not bucket:
                        continue
                    for sid, q in bucket.items():
                        if sid not in seen_ids:
                            seen_ids.add(sid)
                            deliver_queues.append(q)

            for q in deliver_queues:
                self._enqueue_nonblocking(q, copy.deepcopy(event))

            return copy.deepcopy(event)

    def broadcast(
        self,
        sandbox_id: str,
        event_type: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Alias for publish() matching EventBroadcasterPort."""
        return self.publish(sandbox_id, event_type, payload)

    def heartbeat(self, sandbox_id: str = "*") -> dict[str, Any]:
        """Publish an explicit heartbeat event."""
        return self.publish(sandbox_id, "heartbeat", {"status": "alive"})

    def recent_events(
        self,
        *,
        sandbox_id: str | None = None,
        since_seq: int = 0,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        """Return recent events from the in-memory ring buffer."""
        with self._lock:
            out: list[dict[str, Any]] = []
            for ev in self._history:
                if ev["seq"] <= since_seq:
                    continue
                if sandbox_id is not None and sandbox_id != "*":
                    if ev["sandbox_id"] not in (sandbox_id, "*"):
                        continue
                out.append(copy.deepcopy(ev))
            if limit > 0 and len(out) > limit:
                return out[-limit:]
            return out

    def subscriber_count(self, sandbox_id: str | None = None) -> int:
        """Count active subscribers (total or on a specific channel)."""
        with self._lock:
            if sandbox_id is None:
                return len(self._sub_index)
            return len(self._channels.get(sandbox_id, {}))

    def close_all(self) -> None:
        """Signal closure to every active subscriber and clear all channels."""
        with self._lock:
            for bucket in self._channels.values():
                for q in bucket.values():
                    self._enqueue_nonblocking(q, None)
            self._channels.clear()
            self._sub_index.clear()

    @staticmethod
    def format_sse(event: dict[str, Any]) -> str:
        return format_sse_event(event)

    @staticmethod
    def _enqueue_nonblocking(
        q: queue.Queue[dict[str, Any] | None],
        item: dict[str, Any] | None,
    ) -> None:
        try:
            q.put_nowait(item)
        except queue.Full:
            try:
                q.get_nowait()
            except queue.Empty:
                pass
            try:
                q.put_nowait(item)
            except queue.Full:
                pass
