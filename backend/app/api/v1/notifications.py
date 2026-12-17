import asyncio
import logging

from fastapi import APIRouter, Depends, Query, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session

from app.api.deps import Pagination, get_current_user, user_from_token
from app.core.exceptions import AppError, NotFoundError
from app.database.connection import SessionLocal, get_db
from app.models import User
from app.schemas.admin import NotificationOut
from app.services import access, notification_service as ns
from app.services.realtime import manager

router = APIRouter(prefix="/notifications", tags=["Notifications"])
ws_router = APIRouter(tags=["Realtime"])
logger = logging.getLogger("app.ws")


@router.get("", summary="Notification history with unread count")
def list_notifications(unread_only: bool = False, pg: Pagination = Depends(), user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    items, total, unread = ns.list_for_user(db, user.id, pg.page, pg.page_size, unread_only)
    return {"items": [NotificationOut.model_validate(n) for n in items], "total": total, "unread": unread,
            "page": pg.page, "page_size": pg.page_size, "pages": max(1, -(-total // pg.page_size))}


@router.get("/unread-count")
def unread_count(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    _, _, unread = ns.list_for_user(db, user.id, 1, 1, True)
    return {"unread": unread}


@router.put("/read-all")
def read_all(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    count = ns.mark_all_read(db, user.id)
    db.commit()
    return {"updated": count}


@router.put("/{notification_id}/read", response_model=NotificationOut)
def read_one(notification_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    n = ns.mark_read(db, user.id, notification_id)
    if n is None:
        raise NotFoundError("Notification not found")
    db.commit()
    return n


@ws_router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: str = Query(...)):
    """Realtime channel. Authenticate with ?token=<access token>. Server pushes
    {"type": "notification"} and {"type": "ticket_updated"} events; clients may send "ping"."""
    db = SessionLocal()
    try:
        user = user_from_token(db, token)
        user_id, staff = user.id, access.is_staff(user)
    except AppError:
        await websocket.close(code=4401)
        return
    finally:
        db.close()
    await manager.connect(user_id, websocket, staff)
    try:
        await websocket.send_json({"type": "connected"})
        while True:
            try:
                msg = await asyncio.wait_for(websocket.receive_text(), timeout=45)
                if msg == "ping":
                    await websocket.send_json({"type": "pong"})
            except asyncio.TimeoutError:
                await websocket.send_json({"type": "heartbeat"})
    except WebSocketDisconnect:
        pass
    except Exception:  # noqa: BLE001
        logger.debug("websocket closed")
    finally:
        manager.disconnect(user_id, websocket)
