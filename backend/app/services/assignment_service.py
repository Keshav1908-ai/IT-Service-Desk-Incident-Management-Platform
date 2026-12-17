"""Rule-based automatic assignment engine with configurable load balancing."""
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.enums import ACTIVE_STATUSES, RoleName
from app.models import Category, EngineerSkill, Role, SupportTeam, TeamMember, Ticket, User
from app.services import settings_service

_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def active_loads(db: Session, user_ids: list[int] | None = None) -> dict[int, int]:
    q = (
        select(Ticket.assigned_engineer_id, func.count(Ticket.id))
        .where(Ticket.assigned_engineer_id.is_not(None), Ticket.status.in_([s.value for s in ACTIVE_STATUSES]))
        .group_by(Ticket.assigned_engineer_id)
    )
    if user_ids is not None:
        q = q.where(Ticket.assigned_engineer_id.in_(user_ids))
    return {uid: count for uid, count in db.execute(q)}


def team_for_ticket(db: Session, ticket: Ticket) -> SupportTeam | None:
    if ticket.assigned_team_id:
        return db.get(SupportTeam, ticket.assigned_team_id)
    category = db.get(Category, ticket.category_id)
    if category and category.default_team_id:
        return db.get(SupportTeam, category.default_team_id)
    return None


def candidate_engineers(db: Session, team: SupportTeam | None) -> list[User]:
    q = select(User).join(Role).where(
        Role.name == RoleName.ENGINEER.value, User.is_active.is_(True), User.is_available.is_(True)
    )
    if team is not None:
        q = q.join(TeamMember, TeamMember.user_id == User.id).where(TeamMember.team_id == team.id)
    return list(db.scalars(q).unique())


def select_engineer(db: Session, ticket: Ticket, team: SupportTeam | None) -> tuple[User | None, dict]:
    """Pick the best engineer. Returns (engineer or None, explanation)."""
    settings = settings_service.get_all(db)
    strategy = settings["assignment_strategy"]
    cap = int(settings["max_active_tickets_per_engineer"])
    candidates = candidate_engineers(db, team)
    if not candidates:
        return None, {"reason": "no_active_engineers", "team": team.name if team else None}
    loads = active_loads(db, [c.id for c in candidates])
    eligible = [c for c in candidates if loads.get(c.id, 0) < cap]
    if not eligible:
        return None, {"reason": "all_engineers_at_capacity", "capacity": cap}
    skilled = set(db.scalars(select(EngineerSkill.user_id).where(
        EngineerSkill.category_id == ticket.category_id, EngineerSkill.user_id.in_([c.id for c in eligible]))))

    if strategy == "round_robin":
        def key(u: User):
            return (0 if u.id in skilled else 1, u.last_assigned_at or _EPOCH, u.id)
    else:  # least_loaded
        def key(u: User):
            return (0 if u.id in skilled else 1, loads.get(u.id, 0), u.last_assigned_at or _EPOCH, u.id)

    chosen = sorted(eligible, key=key)[0]
    return chosen, {
        "strategy": strategy, "skill_match": chosen.id in skilled,
        "active_load": loads.get(chosen.id, 0), "team": team.name if team else None,
    }
