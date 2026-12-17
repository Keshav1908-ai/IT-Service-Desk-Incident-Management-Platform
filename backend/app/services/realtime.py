"""WebSocket connection manager. Messages are published after a DB commit succeeds."""
import asyncio
import json
import logging
from collections import defaultdict

from fastapi import WebSocket
from sqlalchemy import event
from sqlalchemy.orm import Session

logger = logging.getLogger("app.realtime")


class ConnectionManager:
    def __init__(self) -> None:
        self.connections: dict[int, set[WebSocket]] = defaultdict(set)
        self.staff_users: set[int] = set()
        self.loop: asyncio.AbstractEventLoop | None = None

    async def connect(self, user_id: int, ws: WebSocket, is_staff: bool) -> None:
        await ws.accept()
        self.connections[user_id].add(ws)
        if is_staff:
            self.staff_users.add(user_id)

    def disconnect(self, user_id: int, ws: WebSocket) -> None:
        conns = self.connections.get(user_id)
        if conns:
            conns.discard(ws)
            if not conns:
                self.connections.pop(user_id, None)
                self.staff_users.discard(user_id)

    async def _send(self, user_id: int, message: dict) -> None:
        payload = json.dumps(message, default=str)
        for ws in list(self.connections.get(user_id, ())):
            try:
                await ws.send_text(payload)
            except Exception:  # connection dropped
                self.disconnect(user_id, ws)

    def publish(self, user_id: int, message: dict) -> None:
        """Thread-safe publish to a single user."""
        if self.loop is None or user_id not in self.connections:
            return
        try:
            asyncio.run_coroutine_threadsafe(self._send(user_id, message), self.loop)
        except RuntimeError:
            logger.debug("Event loop unavailable for realtime publish")

    def publish_ticket_update(self, ticket_id: int, user_ids: set[int]) -> None:
        targets = set(user_ids) | self.staff_users
        for uid in targets:
            self.publish(uid, {"type": "ticket_updated", "ticket_id": ticket_id})


manager = ConnectionManager()


def queue_message(db: Session, kind: str, **payload) -> None:
    db.info.setdefault("realtime_outbox", []).append((kind, payload))


@event.listens_for(Session, "after_commit")
def _flush_outbox(session: Session) -> None:
    outbox = session.info.pop("realtime_outbox", None)
    if not outbox:
        return
    for kind, payload in outbox:
        if kind == "notification":
            manager.publish(payload["user_id"], {"type": "notification", "notification": payload["notification"]})
        elif kind == "ticket":
            manager.publish_ticket_update(payload["ticket_id"], payload.get("user_ids", set()))


@event.listens_for(Session, "after_rollback")
def _clear_outbox(session: Session) -> None:
    session.info.pop("realtime_outbox", None)
