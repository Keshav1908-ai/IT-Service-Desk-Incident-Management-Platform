"""Ticket domain service: creation, lifecycle operations, comments, attachments and serialization."""
from __future__ import annotations

import mimetypes
import os
import re
import uuid
from datetime import datetime
from pathlib import Path

from fastapi import UploadFile
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.enums import (
    PRIORITY_LABELS,
    STATUS_LABELS,
    AutomationTrigger,
    EscalationTarget,
    NotificationType as NT,
    Priority,
    RoleName,
    TicketStatus as S,
)
from app.core.exceptions import (
    ConflictError,
    InvalidTransitionError,
    NotFoundError,
    PermissionDeniedError,
    ValidationFailedError,
)
from app.core.permissions import P
from app.database.types import utcnow
from app.models import (
    AutomationRule,
    Category,
    Department,
    EscalationEvent,
    Subcategory,
    SupportTeam,
    TeamMember,
    Ticket,
    TicketActivity,
    TicketAttachment,
    TicketComment,
    TicketSequence,
    User,
)
from app.services import (
    access,
    assignment_service,
    audit_service,
    escalation_service,
    lifecycle,
    notification_service as ns,
    priority_service,
    recurring_incident_service,
    settings_service,
    sla_service,
)
from app.services.priority_service import PRIORITY_ORDER

TERMINAL = {S.RESOLVED.value, S.CLOSED.value}


# --------------------------------------------------------------------------------------
# Lookup helpers
# --------------------------------------------------------------------------------------
def get_ticket(db: Session, ticket_id: int) -> Ticket:
    ticket = db.get(Ticket, ticket_id)
    if ticket is None:
        raise NotFoundError("Ticket not found")
    return ticket


def get_visible_ticket(db: Session, user: User, ticket_id: int) -> Ticket:
    ticket = get_ticket(db, ticket_id)
    if not access.can_view(db, user, ticket):
        # Do not reveal existence of tickets the user cannot see.
        raise NotFoundError("Ticket not found")
    return ticket


def _require_action(db: Session, user: User, ticket: Ticket, action: str, now: datetime) -> None:
    if action not in access.available_actions(db, user, ticket, now):
        if not access.can_view(db, user, ticket):
            raise NotFoundError("Ticket not found")
        raise PermissionDeniedError(f"You are not allowed to perform '{action.replace('_', ' ')}' on this ticket in its current state")


def next_ticket_number(db: Session, year: int) -> str:
    seq = db.execute(select(TicketSequence).where(TicketSequence.year == year).with_for_update()).scalar_one_or_none()
    if seq is None:
        seq = TicketSequence(year=year, last_value=0)
        db.add(seq)
        db.flush()
    seq.last_value += 1
    return f"INC-{year}-{seq.last_value:04d}"


def _mark_first_response(ticket: Ticket, actor: User | None, now: datetime) -> None:
    if ticket.first_response_at is None and actor is not None and actor.id != ticket.requester_id:
        ticket.first_response_at = now


def _validate_category(db: Session, category_id: int, subcategory_id: int | None) -> Category:
    category = db.get(Category, category_id)
    if category is None or not category.is_active:
        raise ValidationFailedError("Selected category is not available", details=[{"field": "category_id", "message": "Invalid category"}])
    if subcategory_id is not None:
        sub = db.get(Subcategory, subcategory_id)
        if sub is None or sub.category_id != category.id:
            raise ValidationFailedError("Subcategory does not belong to the selected category",
                                        details=[{"field": "subcategory_id", "message": "Invalid subcategory"}])
    return category


def _notify_status(db: Session, ticket: Ticket, actor: User | None, title: str, message: str, ntype: str = NT.STATUS_CHANGED.value) -> None:
    ns.notify(db, [ticket.requester_id, ticket.assigned_engineer_id], title, message, ntype, ticket,
              exclude=[actor.id if actor else None])


# --------------------------------------------------------------------------------------
# Creation
# --------------------------------------------------------------------------------------
def _rule_matches(rule: AutomationRule, ticket: Ticket) -> bool:
    cond = rule.conditions or {}
    if cond.get("priorities") and ticket.priority not in cond["priorities"]:
        return False
    if cond.get("category_ids") and ticket.category_id not in cond["category_ids"]:
        return False
    return True


def run_creation_automation(db: Session, ticket: Ticket, now: datetime) -> dict:
    rules = db.scalars(select(AutomationRule).where(
        AutomationRule.is_active.is_(True), AutomationRule.trigger_type == AutomationTrigger.TICKET_CREATED.value)
        .order_by(AutomationRule.id)).all()
    for rule in rules:
        if not _rule_matches(rule, ticket) or not (rule.actions or {}).get("auto_assign"):
            continue
        team = assignment_service.team_for_ticket(db, ticket)
        if team is not None:
            ticket.assigned_team_id = team.id
        engineer, why = assignment_service.select_engineer(db, ticket, team)
        if engineer is not None:
            perform_assignment(db, None, ticket, engineer, team, reason=f"Auto-assigned by rule '{rule.name}'",
                               now=now, meta={"automation_rule_id": rule.id, **why})
            return {"assigned": True, "rule": rule.name, **why}
        audit_service.record_activity(db, ticket, None, "auto_assign_failed", new=why.get("reason"),
                                      meta={"automation_rule_id": rule.id, **why}, is_internal=True)
        ns.notify(db, ns.team_lead_ids(db, ticket), f"Unassigned ticket · {ticket.ticket_number}",
                  f"No available engineer for '{ticket.title}'. The ticket is waiting in the unassigned queue.",
                  NT.TICKET_CREATED.value, ticket)
        return {"assigned": False, **why}
    return {"assigned": False, "reason": "no_rule"}


def create_ticket(db: Session, actor: User, data, now: datetime | None = None, run_automation: bool = True) -> Ticket:
    now = now or utcnow()
    category = _validate_category(db, data.category_id, data.subcategory_id)
    requester = actor
    if data.requester_id and data.requester_id != actor.id:
        if not access.is_staff(actor):
            raise PermissionDeniedError("Only support staff can log tickets on behalf of other users")
        requester = db.get(User, data.requester_id)
        if requester is None or not requester.is_active:
            raise ValidationFailedError("Requester not found or inactive")
    if data.affected_department_id is not None and db.get(Department, data.affected_department_id) is None:
        raise ValidationFailedError("Affected department not found")

    calculated = priority_service.calculate_priority(data.impact, data.urgency).value
    ticket = Ticket(
        ticket_number=next_ticket_number(db, now.year),
        title=data.title, description=data.description, requester_id=requester.id,
        category_id=category.id, subcategory_id=data.subcategory_id,
        affected_department_id=data.affected_department_id or requester.department_id,
        affected_service=(data.affected_service or "").strip() or None,
        contact_method=data.contact_method.value if hasattr(data.contact_method, "value") else data.contact_method,
        contact_details=data.contact_details or requester.email,
        impact=data.impact.value if hasattr(data.impact, "value") else data.impact,
        urgency=data.urgency.value if hasattr(data.urgency, "value") else data.urgency,
        calculated_priority=calculated, priority=calculated, status=S.OPEN.value,
        assigned_team_id=category.default_team_id, created_at=now, updated_at=now,
    )
    db.add(ticket)
    db.flush()
    sla_service.apply_sla(db, ticket, start=now)
    audit_service.record_activity(
        db, ticket, actor.id, "created", new=ticket.ticket_number,
        meta={"priority": calculated, "impact": ticket.impact, "urgency": ticket.urgency, "category": category.name,
              "on_behalf_of": requester.full_name if requester.id != actor.id else None,
              "sla_policy": ticket.sla_policy.name if ticket.sla_policy else None},
    )
    ns.notify(db, [requester.id], f"Ticket received · {ticket.ticket_number}",
              f"We've logged '{ticket.title}' with priority {calculated} ({PRIORITY_LABELS[Priority(calculated)]}).",
              NT.TICKET_CREATED.value, ticket)

    result = run_creation_automation(db, ticket, now) if run_automation else {"assigned": False}
    if not result.get("assigned") and result.get("reason") == "no_rule":
        ns.notify(db, ns.team_lead_ids(db, ticket), f"New ticket · {ticket.ticket_number}",
                  f"{requester.full_name} reported '{ticket.title}' ({calculated}).", NT.TICKET_CREATED.value, ticket,
                  exclude=[actor.id])
    if calculated == Priority.P1.value:
        ns.notify(db, ns.users_with_role(db, RoleName.MANAGER.value), f"Critical incident · {ticket.ticket_number}",
                  f"P1 incident reported: {ticket.title}", NT.TICKET_CREATED.value, ticket, exclude=[actor.id])
    recurring_incident_service.detect_for_ticket(db, ticket, now)
    ns.ticket_touched(db, ticket)
    db.commit()
    return ticket


# --------------------------------------------------------------------------------------
# Assignment
# --------------------------------------------------------------------------------------
def perform_assignment(db: Session, actor: User | None, ticket: Ticket, engineer: User, team: SupportTeam | None,
                       reason: str | None, now: datetime, meta: dict | None = None) -> None:
    if ticket.status in TERMINAL:
        raise InvalidTransitionError("Resolved or closed tickets cannot be assigned")
    if not engineer.is_active:
        raise ValidationFailedError("Cannot assign tickets to a deactivated user")
    if not engineer.has(P.TICKETS_WORK):
        raise ValidationFailedError("Tickets can only be assigned to support staff")
    previous = ticket.assigned_engineer
    if previous is not None and previous.id == engineer.id and (team is None or ticket.assigned_team_id == team.id):
        raise ConflictError(f"Ticket is already assigned to {engineer.full_name}")
    actor_id = actor.id if actor else None

    if team is None:
        member_teams = set(db.scalars(select(TeamMember.team_id).where(TeamMember.user_id == engineer.id)))
        if ticket.assigned_team_id not in member_teams and member_teams:
            ticket.assigned_team_id = sorted(member_teams)[0]
    else:
        ticket.assigned_team_id = team.id
    ticket.assigned_engineer_id = engineer.id
    ticket.assigned_engineer = engineer
    engineer.last_assigned_at = now
    ticket.updated_at = now

    if ticket.status in (S.OPEN.value, S.ACKNOWLEDGED.value, S.REOPENED.value, S.ESCALATED.value):
        lifecycle.set_status(db, ticket, S.ASSIGNED, actor_id, now, meta={"reason": "assignment"})
    action = "reassigned" if previous else "assigned"
    audit_service.record_activity(
        db, ticket, actor_id, action, old=previous.full_name if previous else None, new=engineer.full_name,
        meta={"reason": reason, "automatic": actor is None, "engineer_id": engineer.id, **(meta or {})},
    )
    ns.notify(db, [engineer.id], f"Assigned to you · {ticket.ticket_number}",
              f"{ticket.priority} · {ticket.title}" + (f" — {reason}" if reason else ""),
              NT.TICKET_ASSIGNED.value, ticket, exclude=[actor_id])
    if previous:
        ns.notify(db, [previous.id], f"Reassigned · {ticket.ticket_number}",
                  f"'{ticket.title}' was reassigned to {engineer.full_name}.", NT.TICKET_REASSIGNED.value, ticket,
                  exclude=[actor_id])
    ns.notify(db, [ticket.requester_id], f"Engineer assigned · {ticket.ticket_number}",
              f"{engineer.full_name} is now handling your request.", NT.TICKET_ASSIGNED.value, ticket, exclude=[actor_id])
    ns.ticket_touched(db, ticket)


def assign(db: Session, actor: User, ticket: Ticket, engineer_id: int | None, team_id: int | None, reason: str | None) -> Ticket:
    now = utcnow()
    actions = access.available_actions(db, actor, ticket, now)
    target_id = engineer_id or actor.id
    if target_id == actor.id and "self_assign" in actions:
        pass
    elif "assign" not in actions:
        if not access.can_view(db, actor, ticket):
            raise NotFoundError("Ticket not found")
        raise PermissionDeniedError("You are not allowed to assign this ticket")
    engineer = db.get(User, target_id)
    if engineer is None:
        raise ValidationFailedError("Engineer not found")
    team = None
    if team_id is not None:
        team = db.get(SupportTeam, team_id)
        if team is None:
            raise ValidationFailedError("Support team not found")
    perform_assignment(db, actor, ticket, engineer, team, reason, now)
    db.commit()
    return ticket


def reject_assignment(db: Session, actor: User, ticket: Ticket, reason: str) -> Ticket:
    now = utcnow()
    _require_action(db, actor, ticket, "reject_assignment", now)
    ticket.assigned_engineer_id = None
    ticket.assigned_engineer = None
    lifecycle.set_status(db, ticket, S.OPEN, actor.id, now, meta={"reason": reason})
    audit_service.record_activity(db, ticket, actor.id, "assignment_rejected", old=actor.full_name, meta={"reason": reason})
    ns.notify(db, ns.team_lead_ids(db, ticket), f"Assignment declined · {ticket.ticket_number}",
              f"{actor.full_name} declined '{ticket.title}': {reason}", NT.TICKET_REASSIGNED.value, ticket, exclude=[actor.id])
    ns.ticket_touched(db, ticket)
    db.commit()
    return ticket


# --------------------------------------------------------------------------------------
# Lifecycle operations
# --------------------------------------------------------------------------------------
def acknowledge(db: Session, actor: User, ticket: Ticket) -> Ticket:
    now = utcnow()
    _require_action(db, actor, ticket, "acknowledge", now)
    ticket.acknowledged_at = now
    _mark_first_response(ticket, actor, now)
    if ticket.status in (S.OPEN.value, S.REOPENED.value):
        lifecycle.set_status(db, ticket, S.ACKNOWLEDGED, actor.id, now)
    audit_service.record_activity(db, ticket, actor.id, "acknowledged", new=actor.full_name)
    _notify_status(db, ticket, actor, f"Acknowledged · {ticket.ticket_number}",
                   f"{actor.full_name} acknowledged your request '{ticket.title}'.")
    ns.ticket_touched(db, ticket)
    db.commit()
    return ticket


def start_progress(db: Session, actor: User, ticket: Ticket, note: str | None = None) -> Ticket:
    now = utcnow()
    _require_action(db, actor, ticket, "start", now)
    if ticket.assigned_engineer_id is None:
        if not actor.has(P.TICKETS_SELF_ASSIGN):
            raise ValidationFailedError("Assign the ticket to an engineer before starting work")
        perform_assignment(db, actor, ticket, actor, None, "Self-assigned when starting work", now)
    was_pending = sla_service.is_pending(ticket.status)
    ticket.pending_reason = None
    if ticket.acknowledged_at is None:
        ticket.acknowledged_at = now
    _mark_first_response(ticket, actor, now)
    lifecycle.set_status(db, ticket, S.IN_PROGRESS, actor.id, now, meta={"note": note} if note else None)
    _notify_status(db, ticket, actor, f"In progress · {ticket.ticket_number}",
                   "Work has resumed on your request." if was_pending else f"{actor.full_name} started investigating '{ticket.title}'.")
    ns.ticket_touched(db, ticket)
    db.commit()
    return ticket


def set_pending(db: Session, actor: User, ticket: Ticket, status: S, reason: str) -> Ticket:
    now = utcnow()
    if status not in (S.PENDING_REQUESTER, S.PENDING_EXTERNAL):
        raise ValidationFailedError("Invalid pending status")
    if not reason or len(reason.strip()) < 3:
        raise ValidationFailedError("A reason is required when placing a ticket on hold",
                                    details=[{"field": "reason", "message": "Reason is required"}])
    if not (access.can_work(actor, ticket) and lifecycle.can_transition(ticket.status, status.value)):
        _require_action(db, actor, ticket, "pend", now)
    _mark_first_response(ticket, actor, now)
    ticket.pending_reason = reason.strip()
    lifecycle.set_status(db, ticket, status, actor.id, now, meta={"reason": reason})
    if status == S.PENDING_REQUESTER:
        ns.notify(db, [ticket.requester_id], f"Action needed · {ticket.ticket_number}",
                  f"Your input is needed on '{ticket.title}': {reason}", NT.STATUS_CHANGED.value, ticket, exclude=[actor.id])
    ns.ticket_touched(db, ticket)
    db.commit()
    return ticket


def escalate(db: Session, actor: User, ticket: Ticket, reason: str) -> Ticket:
    now = utcnow()
    _require_action(db, actor, ticket, "escalate", now)
    escalation_service.escalate(db, ticket, reason, actor.id, now, notify_target=EscalationTarget.TEAM_LEAD.value)
    db.commit()
    return ticket


def resolve(db: Session, actor: User, ticket: Ticket, notes: str, code: str | None = None) -> Ticket:
    now = utcnow()
    _require_action(db, actor, ticket, "resolve", now)
    if not notes or len(notes.strip()) < 10:
        raise ValidationFailedError("Resolution notes are required (min. 10 characters)",
                                    details=[{"field": "resolution_notes", "message": "Resolution notes are required"}])
    _mark_first_response(ticket, actor, now)
    if ticket.acknowledged_at is None:
        ticket.acknowledged_at = now
    lifecycle.set_status(db, ticket, S.RESOLVED, actor.id, now)
    ticket.resolved_at = now
    ticket.resolution_notes = notes.strip()
    ticket.resolution_code = code
    ticket.pending_reason = None
    ctx = sla_service.SLAContext(db)
    cal = ctx.calendar_for(ticket)
    business_minutes = int(sla_service.business_seconds_between(ticket.sla_started_at or ticket.created_at, now, cal)
                           - (ticket.sla_paused_seconds or 0)) // 60
    sla = sla_service.evaluate(ticket, now, ctx)
    audit_service.record_activity(
        db, ticket, actor.id, "resolved", new=code or "resolved",
        meta={"resolution_minutes": int((now - ticket.created_at).total_seconds() // 60),
              "business_minutes": max(0, business_minutes), "sla_status": sla["status"]},
    )
    ns.notify(db, [ticket.requester_id], f"Resolved · {ticket.ticket_number}",
              f"'{ticket.title}' has been resolved. Reopen it if the problem persists.", NT.RESOLVED.value, ticket,
              exclude=[actor.id])
    ns.ticket_touched(db, ticket)
    db.commit()
    return ticket


def close(db: Session, actor: User, ticket: Ticket) -> Ticket:
    now = utcnow()
    _require_action(db, actor, ticket, "close", now)
    lifecycle.set_status(db, ticket, S.CLOSED, actor.id, now)
    ticket.closed_at = now
    audit_service.record_activity(db, ticket, actor.id, "closed")
    ns.notify(db, [ticket.assigned_engineer_id, ticket.requester_id], f"Closed · {ticket.ticket_number}",
              f"'{ticket.title}' has been closed.", NT.STATUS_CHANGED.value, ticket, exclude=[actor.id])
    ns.ticket_touched(db, ticket)
    db.commit()
    return ticket


def reopen(db: Session, actor: User, ticket: Ticket, reason: str) -> Ticket:
    now = utcnow()
    if ticket.status in TERMINAL and not access.within_reopen_window(db, ticket, now) and access.can_view(db, actor, ticket):
        raise InvalidTransitionError("The reopen window for this ticket has expired. Please create a new ticket.")
    _require_action(db, actor, ticket, "reopen", now)
    old_notes = ticket.resolution_notes
    lifecycle.set_status(db, ticket, S.REOPENED, actor.id, now, meta={"reason": reason})
    ticket.reopen_count = (ticket.reopen_count or 0) + 1
    ticket.resolved_at = None
    ticket.closed_at = None
    ticket.resolution_notes = None
    ticket.resolution_code = None
    ticket.satisfaction_rating = None
    ticket.satisfaction_comment = None
    policy = settings_service.get(db, "reopen_sla_policy")
    if policy == "restart":
        ticket.sla_cycle = (ticket.sla_cycle or 1) + 1
        ticket.sla_paused_seconds = 0
        ticket.sla_paused_at = None
        sla_service.apply_sla(db, ticket, start=now)
    audit_service.record_activity(db, ticket, actor.id, "reopened", old=old_notes, new=reason,
                                  meta={"reason": reason, "reopen_count": ticket.reopen_count, "sla_policy": policy})
    recipients = [ticket.assigned_engineer_id, ticket.requester_id, *ns.team_lead_ids(db, ticket)]
    ns.notify(db, recipients, f"Reopened · {ticket.ticket_number}", f"'{ticket.title}' was reopened: {reason}",
              NT.REOPENED.value, ticket, exclude=[actor.id])
    escalation_service.check_reopen_rules(db, ticket, now)
    ns.ticket_touched(db, ticket)
    db.commit()
    return ticket


def change_status(db: Session, actor: User, ticket: Ticket, req) -> Ticket:
    """Generic status endpoint dispatcher. Every path is validated by the transition ruleset."""
    target = S(req.status)
    if target == S.ACKNOWLEDGED:
        return acknowledge(db, actor, ticket)
    if target == S.ASSIGNED:
        return assign(db, actor, ticket, req.engineer_id, None, req.reason)
    if target == S.IN_PROGRESS:
        return start_progress(db, actor, ticket, req.reason)
    if target in (S.PENDING_REQUESTER, S.PENDING_EXTERNAL):
        return set_pending(db, actor, ticket, target, req.reason or "")
    if target == S.ESCALATED:
        if not req.reason:
            raise ValidationFailedError("An escalation reason is required")
        return escalate(db, actor, ticket, req.reason)
    if target == S.RESOLVED:
        return resolve(db, actor, ticket, req.resolution_notes or "")
    if target == S.CLOSED:
        return close(db, actor, ticket)
    if target == S.REOPENED:
        if not req.reason:
            raise ValidationFailedError("A reason is required to reopen a ticket")
        return reopen(db, actor, ticket, req.reason)
    raise InvalidTransitionError(f"Tickets cannot be moved to '{STATUS_LABELS[target]}' directly")


def override_priority(db: Session, actor: User, ticket: Ticket, priority: str, reason: str, commit: bool = True) -> Ticket:
    now = utcnow()
    _require_action(db, actor, ticket, "override_priority", now)
    if ticket.priority == priority:
        raise ConflictError(f"Ticket already has priority {priority}")
    old = ticket.priority
    ticket.priority = priority
    ticket.priority_overridden = priority != ticket.calculated_priority
    ticket.updated_at = now
    sla_service.apply_sla(db, ticket)
    audit_service.record_activity(
        db, ticket, actor.id, "priority_changed", old=old, new=priority,
        meta={"reason": reason, "override": True, "calculated_priority": ticket.calculated_priority,
              "new_resolution_deadline": ticket.resolution_deadline.isoformat() if ticket.resolution_deadline else None},
    )
    if PRIORITY_ORDER[priority] < PRIORITY_ORDER[old]:
        ns.notify(db, [ticket.assigned_engineer_id, *ns.team_lead_ids(db, ticket)],
                  f"Priority raised to {priority} · {ticket.ticket_number}", f"{ticket.title} — {reason}",
                  NT.STATUS_CHANGED.value, ticket, exclude=[actor.id])
    ns.ticket_touched(db, ticket)
    if commit:
        db.commit()
    return ticket


def update_ticket(db: Session, actor: User, ticket: Ticket, data) -> Ticket:
    now = utcnow()
    _require_action(db, actor, ticket, "edit", now)
    changes = data.model_dump(exclude_unset=True)
    if "category_id" in changes or "subcategory_id" in changes:
        _validate_category(db, changes.get("category_id", ticket.category_id),
                           changes.get("subcategory_id", ticket.subcategory_id if "category_id" not in changes else None))
    diff = {}
    for field, value in changes.items():
        value = value.value if hasattr(value, "value") else value
        if field == "category_id" and value is None:
            continue
        if getattr(ticket, field) != value:
            diff[field] = {"old": getattr(ticket, field), "new": value}
            setattr(ticket, field, value)
    if not diff:
        return ticket
    if "category_id" in diff and "subcategory_id" not in diff:
        ticket.subcategory_id = None
    if "impact" in diff or "urgency" in diff:
        calc = priority_service.calculate_priority(ticket.impact, ticket.urgency).value
        old_priority = ticket.priority
        ticket.calculated_priority = calc
        if not ticket.priority_overridden and calc != old_priority:
            ticket.priority = calc
            sla_service.apply_sla(db, ticket)
            audit_service.record_activity(db, ticket, actor.id, "priority_changed", old=old_priority, new=calc,
                                          meta={"reason": "Impact/urgency updated", "override": False})
    ticket.updated_at = now
    audit_service.record_activity(db, ticket, actor.id, "updated", new=", ".join(diff.keys()),
                                  meta={k: {"old": str(v["old"]), "new": str(v["new"])} for k, v in diff.items() if k != "description"})
    ns.ticket_touched(db, ticket)
    db.commit()
    return ticket


def rate(db: Session, actor: User, ticket: Ticket, rating: int, comment: str | None) -> Ticket:
    now = utcnow()
    _require_action(db, actor, ticket, "rate", now)
    ticket.satisfaction_rating = rating
    ticket.satisfaction_comment = comment
    audit_service.record_activity(db, ticket, actor.id, "rated", new=str(rating), meta={"comment": comment})
    ns.notify(db, [ticket.assigned_engineer_id], f"Feedback received · {ticket.ticket_number}",
              f"{actor.full_name} rated the support experience {rating}/5.", NT.SYSTEM.value, ticket, exclude=[actor.id])
    db.commit()
    return ticket


def delete_ticket(db: Session, actor: User, ticket: Ticket) -> None:
    if not actor.has(P.TICKETS_DELETE):
        raise PermissionDeniedError("You are not allowed to delete tickets")
    audit_service.record_audit(db, actor.id, "ticket.deleted", "ticket", ticket.ticket_number,
                               old={"title": ticket.title, "status": ticket.status, "priority": ticket.priority})
    paths = [a.file_path for a in db.scalars(select(TicketAttachment).where(TicketAttachment.ticket_id == ticket.id))]
    db.delete(ticket)
    db.commit()
    for p in paths:
        try:
            os.remove(_abs_upload(p))
        except OSError:
            pass


def bulk_assign(db: Session, actor: User, ticket_ids: list[int], engineer_id: int, reason: str | None) -> dict:
    if not actor.has(P.TICKETS_BULK_UPDATE):
        raise PermissionDeniedError("Bulk updates require additional permissions")
    engineer = db.get(User, engineer_id)
    if engineer is None:
        raise ValidationFailedError("Engineer not found")
    now = utcnow()
    updated, failed = [], []
    for tid in dict.fromkeys(ticket_ids):
        try:
            with db.begin_nested():
                ticket = get_visible_ticket(db, actor, tid)
                _require_action(db, actor, ticket, "assign", now)
                perform_assignment(db, actor, ticket, engineer, None, reason or "Bulk assignment", now, meta={"bulk": True})
            updated.append(tid)
        except Exception as exc:  # noqa: BLE001 - report per-item failure
            failed.append({"id": tid, "error": getattr(exc, "message", "Update failed")})
    db.commit()
    return {"updated": updated, "failed": failed}


def bulk_priority(db: Session, actor: User, ticket_ids: list[int], priority: str, reason: str) -> dict:
    if not actor.has(P.TICKETS_BULK_UPDATE):
        raise PermissionDeniedError("Bulk updates require additional permissions")
    updated, failed = [], []
    for tid in dict.fromkeys(ticket_ids):
        try:
            with db.begin_nested():
                ticket = get_visible_ticket(db, actor, tid)
                override_priority(db, actor, ticket, priority, reason, commit=False)
            updated.append(tid)
        except Exception as exc:  # noqa: BLE001
            failed.append({"id": tid, "error": getattr(exc, "message", "Update failed")})
    db.commit()
    return {"updated": updated, "failed": failed}


# --------------------------------------------------------------------------------------
# Comments & attachments
# --------------------------------------------------------------------------------------
def list_comments(db: Session, user: User, ticket: Ticket) -> list[TicketComment]:
    q = select(TicketComment).where(TicketComment.ticket_id == ticket.id)
    if not user.has(P.COMMENTS_INTERNAL):
        q = q.where(TicketComment.is_internal.is_(False))
    return list(db.scalars(q.order_by(TicketComment.created_at, TicketComment.id)).unique())


def serialize_comment(comment: TicketComment, user: User) -> dict:
    can_internal = user.has(P.COMMENTS_INTERNAL)
    return {
        "id": comment.id, "ticket_id": comment.ticket_id, "content": comment.content,
        "is_internal": comment.is_internal, "created_at": comment.created_at, "author": comment.author,
        "author_is_staff": access.is_staff(comment.author),
        "attachments": [a for a in comment.attachments if can_internal or not a.is_internal],
    }


def add_comment(db: Session, actor: User, ticket: Ticket, content: str, is_internal: bool) -> TicketComment:
    now = utcnow()
    actions = access.available_actions(db, actor, ticket, now)
    if "comment" not in actions:
        raise PermissionDeniedError("Comments are disabled on closed tickets")
    if is_internal and "internal_note" not in actions:
        raise PermissionDeniedError("You are not allowed to add internal notes")
    comment = TicketComment(ticket_id=ticket.id, author_id=actor.id, content=content, is_internal=is_internal, created_at=now)
    db.add(comment)
    db.flush()
    ticket.updated_at = now
    is_requester = actor.id == ticket.requester_id
    if not is_internal:
        _mark_first_response(ticket, actor, now)
    audit_service.record_activity(db, ticket, actor.id, "internal_note" if is_internal else "comment",
                                  meta={"comment_id": comment.id}, is_internal=is_internal, audit=True)
    preview = content if len(content) <= 140 else content[:137] + "..."
    if is_internal:
        recipients = [ticket.assigned_engineer_id, *ns.team_lead_ids(db, ticket)]
        ns.notify(db, recipients, f"Internal note · {ticket.ticket_number}", f"{actor.full_name}: {preview}",
                  NT.COMMENT.value, ticket, exclude=[actor.id])
    elif is_requester:
        ns.notify(db, [ticket.assigned_engineer_id] if ticket.assigned_engineer_id else ns.team_lead_ids(db, ticket),
                  f"Requester replied · {ticket.ticket_number}", f"{actor.full_name}: {preview}", NT.COMMENT.value, ticket,
                  exclude=[actor.id])
        if ticket.status == S.PENDING_REQUESTER.value:
            ticket.pending_reason = None
            lifecycle.set_status(db, ticket, S.IN_PROGRESS, actor.id, now, meta={"reason": "Requester replied"})
    else:
        ns.notify(db, [ticket.requester_id, ticket.assigned_engineer_id], f"New reply · {ticket.ticket_number}",
                  f"{actor.full_name}: {preview}", NT.COMMENT.value, ticket, exclude=[actor.id])
    ns.ticket_touched(db, ticket)
    db.commit()
    return comment


_SAFE_NAME = re.compile(r"[^A-Za-z0-9._ -]+")


def _abs_upload(rel: str) -> Path:
    return Path(get_settings().UPLOAD_DIR) / rel


async def save_attachment(db: Session, actor: User, ticket: Ticket, upload: UploadFile, is_internal: bool,
                          comment_id: int | None) -> TicketAttachment:
    settings = get_settings()
    now = utcnow()
    actions = access.available_actions(db, actor, ticket, now)
    if "comment" not in actions:
        raise PermissionDeniedError("Attachments are disabled on closed tickets")
    if is_internal and "internal_note" not in actions:
        raise PermissionDeniedError("You are not allowed to add internal attachments")
    if comment_id is not None:
        comment = db.get(TicketComment, comment_id)
        if comment is None or comment.ticket_id != ticket.id or comment.author_id != actor.id:
            raise ValidationFailedError("Invalid comment reference")
    original = os.path.basename(upload.filename or "file")
    clean = _SAFE_NAME.sub("_", original).strip(" .") or "file"
    ext = Path(clean).suffix.lower()
    if ext not in settings.ALLOWED_UPLOAD_EXTENSIONS:
        raise ValidationFailedError(f"File type '{ext or 'unknown'}' is not allowed",
                                    details={"allowed": settings.ALLOWED_UPLOAD_EXTENSIONS})
    max_bytes = settings.MAX_UPLOAD_MB * 1024 * 1024
    rel = f"{ticket.id}/{uuid.uuid4().hex}{ext}"
    dest = _abs_upload(rel)
    dest.parent.mkdir(parents=True, exist_ok=True)
    size = 0
    try:
        with open(dest, "wb") as fh:
            while chunk := await upload.read(1024 * 256):
                size += len(chunk)
                if size > max_bytes:
                    raise ValidationFailedError(f"File exceeds the {settings.MAX_UPLOAD_MB} MB limit")
                fh.write(chunk)
    except Exception:
        dest.unlink(missing_ok=True)
        raise
    if size == 0:
        dest.unlink(missing_ok=True)
        raise ValidationFailedError("Empty files cannot be uploaded")
    attachment = TicketAttachment(
        ticket_id=ticket.id, comment_id=comment_id, uploaded_by=actor.id, file_name=clean[:255], file_path=rel,
        file_type=mimetypes.guess_type(clean)[0] or "application/octet-stream", file_size=size,
        is_internal=is_internal, created_at=now,
    )
    db.add(attachment)
    db.flush()
    ticket.updated_at = now
    audit_service.record_activity(db, ticket, actor.id, "attachment_added", new=clean,
                                  meta={"size": size, "attachment_id": attachment.id}, is_internal=is_internal)
    ns.ticket_touched(db, ticket)
    db.commit()
    return attachment


def list_attachments(db: Session, user: User, ticket: Ticket) -> list[TicketAttachment]:
    q = select(TicketAttachment).where(TicketAttachment.ticket_id == ticket.id)
    if not user.has(P.COMMENTS_INTERNAL):
        q = q.where(TicketAttachment.is_internal.is_(False))
    return list(db.scalars(q.order_by(TicketAttachment.created_at)).unique())


def get_attachment_for_download(db: Session, user: User, attachment_id: int) -> tuple[TicketAttachment, Path]:
    att = db.get(TicketAttachment, attachment_id)
    if att is None:
        raise NotFoundError("Attachment not found")
    ticket = get_visible_ticket(db, user, att.ticket_id)
    if att.is_internal and not user.has(P.COMMENTS_INTERNAL):
        raise NotFoundError("Attachment not found")
    path = _abs_upload(att.file_path).resolve()
    root = Path(get_settings().UPLOAD_DIR).resolve()
    if root not in path.parents or not path.exists():
        raise NotFoundError("File is no longer available")
    _ = ticket
    return att, path


def list_activity(db: Session, user: User, ticket: Ticket) -> list[TicketActivity]:
    q = select(TicketActivity).where(TicketActivity.ticket_id == ticket.id)
    if not user.has(P.COMMENTS_INTERNAL):
        q = q.where(TicketActivity.is_internal.is_(False))
    return list(db.scalars(q.order_by(TicketActivity.created_at, TicketActivity.id)).unique())


def list_escalations(db: Session, ticket: Ticket) -> list[EscalationEvent]:
    return list(db.scalars(select(EscalationEvent).where(EscalationEvent.ticket_id == ticket.id)
                           .order_by(EscalationEvent.created_at)).unique())


# --------------------------------------------------------------------------------------
# Listing & serialization
# --------------------------------------------------------------------------------------
SORT_FIELDS = {
    "updated_at": Ticket.updated_at,
    "created_at": Ticket.created_at,
    "resolution_deadline": Ticket.resolution_deadline,
    "priority": Ticket.priority,
    "ticket_number": Ticket.id,
    "status": Ticket.status,
    "title": Ticket.title,
}


def build_list_query(db: Session, user: User, f: dict):
    q = select(Ticket)
    scope = access.scope_clause(db, user)
    if scope is not None:
        q = q.where(scope)
    if f.get("q"):
        term = f"%{f['q'].strip()}%"
        q = q.where(or_(Ticket.ticket_number.ilike(term), Ticket.title.ilike(term), Ticket.affected_service.ilike(term)))
    if f.get("status"):
        q = q.where(Ticket.status.in_(f["status"]))
    if f.get("priority"):
        q = q.where(Ticket.priority.in_(f["priority"]))
    if f.get("category_id"):
        q = q.where(Ticket.category_id.in_(f["category_id"]))
    if f.get("department_id"):
        q = q.where(Ticket.affected_department_id.in_(f["department_id"]))
    if f.get("team_id"):
        q = q.where(Ticket.assigned_team_id.in_(f["team_id"]))
    assignee = f.get("assignee")
    if assignee == "me":
        q = q.where(Ticket.assigned_engineer_id == user.id)
    elif assignee == "unassigned":
        q = q.where(Ticket.assigned_engineer_id.is_(None))
    elif assignee:
        ids = [int(x) for x in str(assignee).split(",") if x.strip().isdigit()]
        if ids:
            q = q.where(Ticket.assigned_engineer_id.in_(ids))
    if f.get("requester") == "me":
        q = q.where(Ticket.requester_id == user.id)
    elif f.get("requester_id"):
        q = q.where(Ticket.requester_id == f["requester_id"])
    if f.get("created_from"):
        q = q.where(Ticket.created_at >= f["created_from"])
    if f.get("created_to"):
        q = q.where(Ticket.created_at <= f["created_to"])
    if f.get("escalated"):
        q = q.where(Ticket.escalation_level > 0, Ticket.status.not_in(list(TERMINAL)))
    if f.get("active_only"):
        q = q.where(Ticket.status.not_in(list(TERMINAL)))
    if f.get("breached"):
        q = q.where(Ticket.status.not_in(list(TERMINAL)), Ticket.resolution_deadline < utcnow())
    if f.get("recurring"):
        from app.models import RecurringIncidentTicket
        q = q.where(Ticket.id.in_(select(RecurringIncidentTicket.ticket_id)))
    return q


def list_tickets(db: Session, user: User, filters: dict, page: int, page_size: int, sort: str) -> tuple[list[Ticket], int]:
    q = build_list_query(db, user, filters)
    total = db.scalar(select(func.count()).select_from(q.with_only_columns(Ticket.id).subquery())) or 0
    desc = sort.startswith("-")
    col = SORT_FIELDS.get(sort.lstrip("-"), Ticket.updated_at)
    order = col.desc() if desc else col.asc()
    if sort.lstrip("-") == "resolution_deadline":
        order = (Ticket.resolution_deadline.is_(None), order)  # nulls last
    else:
        order = (order,)
    items = db.scalars(q.order_by(*order, Ticket.id.desc()).offset((page - 1) * page_size).limit(page_size)).unique().all()
    return list(items), total


def serialize_many(db: Session, user: User, tickets: list[Ticket], now: datetime | None = None, detail: bool = False) -> list[dict]:
    now = now or utcnow()
    ctx = sla_service.SLAContext(db)
    ids = [t.id for t in tickets]
    comment_q = select(TicketComment.ticket_id, func.count(TicketComment.id)).where(TicketComment.ticket_id.in_(ids))
    if not user.has(P.COMMENTS_INTERNAL):
        comment_q = comment_q.where(TicketComment.is_internal.is_(False))
    comment_counts = dict(db.execute(comment_q.group_by(TicketComment.ticket_id)).all()) if ids else {}
    recurring = recurring_incident_service.info_for_tickets(db, ids)
    out = []
    for t in tickets:
        actions = access.available_actions(db, user, t, now)
        data = {
            **{c: getattr(t, c) for c in (
                "id", "ticket_number", "title", "status", "priority", "calculated_priority", "priority_overridden",
                "impact", "urgency", "affected_service", "escalation_level", "reopen_count", "created_at",
                "updated_at", "response_deadline", "resolution_deadline", "resolved_at")},
            "category": t.category, "requester": t.requester, "assigned_engineer": t.assigned_engineer,
            "assigned_team": t.assigned_team, "affected_department": t.affected_department,
            "sla": sla_service.evaluate(t, now, ctx), "recurring": recurring.get(t.id),
            "comment_count": comment_counts.get(t.id, 0),
            "allowed_transitions": access.allowed_transitions(t, actions),
        }
        if detail:
            att_q = select(func.count(TicketAttachment.id)).where(TicketAttachment.ticket_id == t.id)
            if not user.has(P.COMMENTS_INTERNAL):
                att_q = att_q.where(TicketAttachment.is_internal.is_(False))
            data.update({c: getattr(t, c) for c in (
                "description", "subcategory", "contact_method", "contact_details", "pending_reason", "resolution_notes",
                "resolution_code", "satisfaction_rating", "satisfaction_comment", "acknowledged_at",
                "first_response_at", "closed_at", "sla_started_at", "sla_cycle")})
            data["attachment_count"] = db.scalar(att_q) or 0
            data["available_actions"] = actions
        out.append(data)
    return out
