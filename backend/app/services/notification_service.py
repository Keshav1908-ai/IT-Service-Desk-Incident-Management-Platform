"""In-app notification creation and delivery (persisted + pushed over WebSocket after commit)."""
from collections.abc import Iterable

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.enums import RoleName
from app.models import Notification, Role, SupportTeam, Ticket, User
from app.services.realtime import queue_message


def serialize(n: Notification) -> dict:
    return {
        "id": n.id, "title": n.title, "message": n.message, "notification_type": n.notification_type,
        "related_ticket_id": n.related_ticket_id, "is_read": n.is_read,
        "created_at": n.created_at.isoformat() if n.created_at else None,
    }


def notify(
    db: Session,
    user_ids: Iterable[int | None],
    title: str,
    message: str,
    notification_type: str,
    ticket: Ticket | None = None,
    exclude: Iterable[int | None] = (),
) -> list[Notification]:
    excluded = {e for e in exclude if e is not None}
    recipients = {u for u in user_ids if u is not None and u not in excluded}
    if not recipients:
        return []
    active = set(db.scalars(select(User.id).where(User.id.in_(recipients), User.is_active.is_(True))))
    created = []
    for uid in sorted(active):
        n = Notification(
            user_id=uid, title=title[:200], message=message[:1000], notification_type=notification_type,
            related_ticket_id=ticket.id if ticket else None,
        )
        db.add(n)
        created.append(n)
    db.flush()
    for n in created:
        queue_message(db, "notification", user_id=n.user_id, notification=serialize(n))
    return created


def users_with_role(db: Session, role: str) -> list[int]:
    return list(db.scalars(select(User.id).join(Role).where(Role.name == role, User.is_active.is_(True))))


def team_lead_ids(db: Session, ticket: Ticket) -> list[int]:
    """Team lead of the ticket's team; falls back to all managers when there is no lead."""
    if ticket.assigned_team_id:
        team = db.get(SupportTeam, ticket.assigned_team_id)
        if team and team.team_lead_id:
            return [team.team_lead_id]
    return users_with_role(db, RoleName.MANAGER.value)


def ticket_touched(db: Session, ticket: Ticket) -> None:
    """Queue a realtime 'ticket_updated' event for involved users (and connected staff)."""
    users = {ticket.requester_id}
    if ticket.assigned_engineer_id:
        users.add(ticket.assigned_engineer_id)
    queue_message(db, "ticket", ticket_id=ticket.id, user_ids=users)


def list_for_user(db: Session, user_id: int, page: int, page_size: int, unread_only: bool = False):
    q = select(Notification).where(Notification.user_id == user_id)
    if unread_only:
        q = q.where(Notification.is_read.is_(False))
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    items = db.scalars(q.order_by(Notification.created_at.desc(), Notification.id.desc())
                       .offset((page - 1) * page_size).limit(page_size)).all()
    unread = db.scalar(select(func.count(Notification.id)).where(
        Notification.user_id == user_id, Notification.is_read.is_(False))) or 0
    return items, total, unread


def mark_read(db: Session, user_id: int, notification_id: int) -> Notification | None:
    n = db.get(Notification, notification_id)
    if n is None or n.user_id != user_id:
        return None
    n.is_read = True
    return n


def mark_all_read(db: Session, user_id: int) -> int:
    result = db.execute(
        update(Notification).where(Notification.user_id == user_id, Notification.is_read.is_(False)).values(is_read=True)
    )
    return result.rowcount or 0
