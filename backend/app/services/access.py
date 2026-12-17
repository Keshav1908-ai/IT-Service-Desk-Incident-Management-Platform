"""Ticket-level authorization: visibility scope and context-sensitive available actions."""
from datetime import datetime, timedelta

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.core.enums import TicketStatus as S
from app.core.permissions import P
from app.models import TeamMember, Ticket, User
from app.services import settings_service
from app.services.lifecycle import can_transition

TERMINAL = {S.RESOLVED.value, S.CLOSED.value}


def team_ids(db: Session, user: User) -> set[int]:
    cache = db.info.setdefault("team_ids_cache", {})
    if user.id not in cache:
        cache[user.id] = set(db.scalars(select(TeamMember.team_id).where(TeamMember.user_id == user.id)))
    return cache[user.id]


def scope_clause(db: Session, user: User):
    """SQL filter restricting tickets to those the user may see (None = unrestricted)."""
    if user.has(P.TICKETS_VIEW_ALL):
        return None
    conds = [Ticket.requester_id == user.id]
    if user.has(P.TICKETS_VIEW_TEAM):
        conds.append(Ticket.assigned_engineer_id == user.id)
        teams = team_ids(db, user)
        if teams:
            conds.append(Ticket.assigned_team_id.in_(teams))
        conds.append(and_(Ticket.assigned_engineer_id.is_(None), Ticket.assigned_team_id.is_(None)))
    return or_(*conds)


def can_view(db: Session, user: User, ticket: Ticket) -> bool:
    if user.has(P.TICKETS_VIEW_ALL) or ticket.requester_id == user.id:
        return True
    if user.has(P.TICKETS_VIEW_TEAM):
        if ticket.assigned_engineer_id == user.id:
            return True
        if ticket.assigned_team_id is not None and ticket.assigned_team_id in team_ids(db, user):
            return True
        if ticket.assigned_team_id is None and ticket.assigned_engineer_id is None:
            return True
    return False


def is_staff(user: User) -> bool:
    return user.has(P.TICKETS_VIEW_TEAM) or user.has(P.TICKETS_VIEW_ALL)


def can_work(user: User, ticket: Ticket) -> bool:
    """May perform investigation work (status changes, resolve) on the ticket."""
    return user.has(P.TICKETS_WORK) and (user.has(P.TICKETS_VIEW_ALL) or ticket.assigned_engineer_id == user.id)


def within_reopen_window(db: Session, ticket: Ticket, now: datetime) -> bool:
    if ticket.resolved_at is None:
        return True
    days = int(settings_service.get(db, "reopen_window_days"))
    return now <= ticket.resolved_at + timedelta(days=days)


def available_actions(db: Session, user: User, ticket: Ticket, now: datetime) -> list[str]:
    status = ticket.status
    active = status not in TERMINAL
    is_requester = ticket.requester_id == user.id
    work = can_work(user, ticket)
    actions: list[str] = []

    if active and work and ticket.acknowledged_at is None:
        actions.append("acknowledge")
    if active and user.has(P.TICKETS_ASSIGN):
        actions.append("assign")
    if active and user.has(P.TICKETS_SELF_ASSIGN) and ticket.assigned_engineer_id != user.id and (
        user.has(P.TICKETS_VIEW_ALL) or ticket.assigned_engineer_id is None
    ):
        actions.append("self_assign")
    if ticket.assigned_engineer_id == user.id and status == S.ASSIGNED.value:
        actions.append("reject_assignment")
    if work and can_transition(status, S.IN_PROGRESS.value) and status != S.IN_PROGRESS.value:
        actions.append("start")
    if work and can_transition(status, S.PENDING_REQUESTER.value) and status not in (
        S.PENDING_REQUESTER.value, S.PENDING_EXTERNAL.value
    ):
        actions.append("pend")
    if active and user.has(P.TICKETS_ESCALATE) and status != S.ESCALATED.value and can_view(db, user, ticket):
        actions.append("escalate")
    if work and can_transition(status, S.RESOLVED.value):
        actions.append("resolve")
    if status == S.RESOLVED.value and (is_requester or user.has(P.TICKETS_CLOSE)):
        actions.append("close")
    if status in TERMINAL and (is_requester or work) and within_reopen_window(db, ticket, now):
        actions.append("reopen")
    if status in TERMINAL and is_requester and ticket.satisfaction_rating is None:
        actions.append("rate")
    if active and user.has(P.TICKETS_OVERRIDE_PRIORITY) and (
        user.has(P.TICKETS_VIEW_ALL) or ticket.assigned_engineer_id == user.id
    ):
        actions.append("override_priority")
    if active and (user.has(P.TICKETS_EDIT) or (is_requester and status == S.OPEN.value)):
        actions.append("edit")
    if user.has(P.TICKETS_DELETE):
        actions.append("delete")
    if status != S.CLOSED.value:
        actions.append("comment")
        if user.has(P.COMMENTS_INTERNAL):
            actions.append("internal_note")
    return actions


_ACTION_FOR_STATUS = {
    S.ACKNOWLEDGED.value: "acknowledge",
    S.ASSIGNED.value: ("assign", "self_assign"),
    S.IN_PROGRESS.value: "start",
    S.PENDING_REQUESTER.value: "pend",
    S.PENDING_EXTERNAL.value: "pend",
    S.ESCALATED.value: "escalate",
    S.RESOLVED.value: "resolve",
    S.CLOSED.value: "close",
    S.REOPENED.value: "reopen",
}


def allowed_transitions(ticket: Ticket, actions: list[str]) -> list[str]:
    """Statuses this user can move the ticket into (used by the Kanban board)."""
    result = []
    for target, action in _ACTION_FOR_STATUS.items():
        if target == ticket.status or not can_transition(ticket.status, target):
            continue
        needed = action if isinstance(action, tuple) else (action,)
        if any(a in actions for a in needed):
            result.append(target)
    return result
