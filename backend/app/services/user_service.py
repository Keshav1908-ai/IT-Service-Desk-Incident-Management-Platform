"""Authentication and user management."""
from datetime import datetime

from sqlalchemy import case, delete, func, or_, select, update
from sqlalchemy.orm import Session

from app.core.enums import ACTIVE_STATUSES, RoleName, TicketStatus as S
from app.core.exceptions import (
    AuthenticationError,
    ConflictError,
    NotFoundError,
    ValidationFailedError,
)
from app.core.security import (
    TokenError,
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    verify_password,
)
from app.database.types import utcnow
from app.models import (
    Category,
    Department,
    EngineerSkill,
    RefreshToken,
    Role,
    SupportTeam,
    TeamMember,
    Ticket,
    User,
)
from app.services import audit_service, lifecycle

_DUMMY_HASH = hash_password("timing-attack-mitigation")


# ---------------------------------------------------------------------------- auth
def authenticate(db: Session, email: str, password: str) -> User:
    user = db.scalar(select(User).where(func.lower(User.email) == email.lower().strip()))
    if user is None:
        verify_password(password, _DUMMY_HASH)  # equalise timing
        audit_service.record_audit(db, None, "auth.login_failed", "user", None, meta={"email": email})
        db.commit()
        raise AuthenticationError("Invalid email or password", code="invalid_credentials")
    if not verify_password(password, user.password_hash):
        audit_service.record_audit(db, user.id, "auth.login_failed", "user", user.id, meta={"email": email})
        db.commit()
        raise AuthenticationError("Invalid email or password", code="invalid_credentials")
    if not user.is_active:
        raise AuthenticationError("This account has been deactivated. Contact your administrator.", code="account_inactive")
    user.last_login_at = utcnow()
    audit_service.record_audit(db, user.id, "auth.login", "user", user.id)
    return user


def issue_tokens(db: Session, user: User, user_agent: str | None = None) -> tuple[str, str]:
    access = create_access_token(user.id, user.role_name)
    refresh, jti, exp = create_refresh_token(user.id)
    db.add(RefreshToken(jti=jti, user_id=user.id, expires_at=exp, user_agent=(user_agent or "")[:500]))
    db.commit()
    return access, refresh


def rotate_refresh(db: Session, token: str, user_agent: str | None = None) -> tuple[User, str, str]:
    try:
        payload = decode_token(token, "refresh")
    except TokenError as exc:
        raise AuthenticationError("Session expired. Please sign in again.", code="session_expired") from exc
    record = db.scalar(select(RefreshToken).where(RefreshToken.jti == payload.get("jti")))
    now = utcnow()
    if record is None or record.revoked_at is not None or record.expires_at < now:
        raise AuthenticationError("Session expired. Please sign in again.", code="session_expired")
    user = db.get(User, record.user_id)
    if user is None or not user.is_active:
        raise AuthenticationError("Account is not active", code="account_inactive")
    record.revoked_at = now
    access, refresh = issue_tokens(db, user, user_agent)
    return user, access, refresh


def revoke_refresh(db: Session, token: str | None, user: User | None = None) -> None:
    if token:
        try:
            payload = decode_token(token, "refresh")
            db.execute(update(RefreshToken).where(RefreshToken.jti == payload.get("jti"), RefreshToken.revoked_at.is_(None))
                       .values(revoked_at=utcnow()))
        except TokenError:
            pass
    if user is not None:
        audit_service.record_audit(db, user.id, "auth.logout", "user", user.id)
    db.commit()


def change_password(db: Session, user: User, current: str, new: str) -> None:
    if not verify_password(current, user.password_hash):
        raise ValidationFailedError("Current password is incorrect", details=[{"field": "current_password", "message": "Incorrect password"}])
    if current == new:
        raise ValidationFailedError("New password must differ from the current password")
    user.password_hash = hash_password(new)
    db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
               .values(revoked_at=utcnow()))
    audit_service.record_audit(db, user.id, "user.password_changed", "user", user.id)
    db.commit()


# ---------------------------------------------------------------------------- users
def serialize(db: Session, user: User, counts: dict | None = None) -> dict:
    if counts is None:
        counts = ticket_counts(db, [user.id]).get(user.id, {})
    teams = db.scalars(select(SupportTeam).join(TeamMember, TeamMember.team_id == SupportTeam.id)
                       .where(TeamMember.user_id == user.id)).unique().all()
    skills = list(db.scalars(select(EngineerSkill.category_id).where(EngineerSkill.user_id == user.id)))
    return {
        "id": user.id, "full_name": user.full_name, "email": user.email, "job_title": user.job_title,
        "phone": user.phone, "department": user.department, "role": user.role, "is_active": user.is_active,
        "is_available": user.is_available, "last_login_at": user.last_login_at, "created_at": user.created_at,
        "assigned_ticket_count": counts.get("assigned", 0), "active_ticket_count": counts.get("active", 0),
        "teams": teams, "skill_category_ids": skills,
    }


def ticket_counts(db: Session, user_ids: list[int]) -> dict[int, dict]:
    if not user_ids:
        return {}
    active = [s.value for s in ACTIVE_STATUSES]
    rows = db.execute(
        select(Ticket.assigned_engineer_id, func.count(Ticket.id),
               func.sum(case((Ticket.status.in_(active), 1), else_=0)))
        .where(Ticket.assigned_engineer_id.in_(user_ids)).group_by(Ticket.assigned_engineer_id)
    ).all()
    return {uid: {"assigned": total, "active": int(act or 0)} for uid, total, act in rows}


SORTS = {"full_name": User.full_name, "email": User.email, "created_at": User.created_at, "last_login_at": User.last_login_at}


def list_users(db: Session, q: str | None, role: str | None, department_id: int | None, is_active: bool | None,
               team_id: int | None, sort: str, page: int, page_size: int) -> tuple[list[dict], int]:
    query = select(User).join(Role)
    if q:
        term = f"%{q.strip()}%"
        query = query.where(or_(User.full_name.ilike(term), User.email.ilike(term), User.job_title.ilike(term)))
    if role:
        query = query.where(Role.name.in_(role.split(",")))
    if department_id:
        query = query.where(User.department_id == department_id)
    if is_active is not None:
        query = query.where(User.is_active.is_(is_active))
    if team_id:
        query = query.where(User.id.in_(select(TeamMember.user_id).where(TeamMember.team_id == team_id)))
    total = db.scalar(select(func.count()).select_from(query.with_only_columns(User.id).subquery())) or 0
    col = SORTS.get(sort.lstrip("-"), User.full_name)
    users = db.scalars(query.order_by(col.desc() if sort.startswith("-") else col.asc(), User.id)
                       .offset((page - 1) * page_size).limit(page_size)).unique().all()
    counts = ticket_counts(db, [u.id for u in users])
    return [serialize(db, u, counts.get(u.id, {})) for u in users], total


def _role(db: Session, name: str) -> Role:
    role = db.scalar(select(Role).where(Role.name == name))
    if role is None:
        raise ValidationFailedError(f"Unknown role '{name}'")
    return role


def _set_teams(db: Session, user: User, team_ids: list[int]) -> None:
    valid = set(db.scalars(select(SupportTeam.id).where(SupportTeam.id.in_(team_ids)))) if team_ids else set()
    if set(team_ids) - valid:
        raise ValidationFailedError("One or more support teams do not exist")
    db.execute(delete(TeamMember).where(TeamMember.user_id == user.id))
    for tid in sorted(valid):
        db.add(TeamMember(team_id=tid, user_id=user.id))


def _set_skills(db: Session, user: User, category_ids: list[int]) -> None:
    valid = set(db.scalars(select(Category.id).where(Category.id.in_(category_ids)))) if category_ids else set()
    db.execute(delete(EngineerSkill).where(EngineerSkill.user_id == user.id))
    for cid in sorted(valid):
        db.add(EngineerSkill(user_id=user.id, category_id=cid))


def create_user(db: Session, actor: User, data) -> User:
    if db.scalar(select(User.id).where(func.lower(User.email) == data.email.lower())):
        raise ConflictError("A user with this email already exists", details=[{"field": "email", "message": "Email already in use"}])
    if data.department_id and db.get(Department, data.department_id) is None:
        raise ValidationFailedError("Department not found")
    user = User(full_name=data.full_name.strip(), email=data.email.lower(), password_hash=hash_password(data.password),
                role_id=_role(db, data.role.value).id, department_id=data.department_id, job_title=data.job_title,
                phone=data.phone, is_active=data.is_active)
    db.add(user)
    db.flush()
    _set_teams(db, user, data.team_ids)
    _set_skills(db, user, data.skill_category_ids)
    audit_service.record_audit(db, actor.id, "user.created", "user", user.id,
                               new={"email": user.email, "role": data.role.value, "full_name": user.full_name})
    db.commit()
    db.refresh(user)
    return user


def _release_tickets(db: Session, user: User, actor: User) -> int:
    now = utcnow()
    tickets = db.scalars(select(Ticket).where(Ticket.assigned_engineer_id == user.id,
                                              Ticket.status.in_([s.value for s in ACTIVE_STATUSES]))).unique().all()
    for t in tickets:
        t.assigned_engineer_id = None
        if t.status == S.ASSIGNED.value:
            lifecycle.set_status(db, t, S.OPEN, actor.id, now, meta={"reason": "Engineer deactivated"})
        audit_service.record_activity(db, t, actor.id, "unassigned", old=user.full_name,
                                      meta={"reason": "Engineer account deactivated"})
    return len(tickets)


def update_user(db: Session, actor: User, user: User, data) -> User:
    changes = data.model_dump(exclude_unset=True)
    old, new = {}, {}
    if "email" in changes and changes["email"] and changes["email"].lower() != user.email:
        if db.scalar(select(User.id).where(func.lower(User.email) == changes["email"].lower(), User.id != user.id)):
            raise ConflictError("A user with this email already exists")
        old["email"], new["email"] = user.email, changes["email"].lower()
        user.email = changes["email"].lower()
    if changes.get("role") and changes["role"].value != user.role_name:
        if user.id == actor.id:
            raise ValidationFailedError("You cannot change your own role")
        old["role"], new["role"] = user.role_name, changes["role"].value
        user.role = _role(db, changes["role"].value)
        user.role_id = user.role.id
    if "is_active" in changes and changes["is_active"] is not None and changes["is_active"] != user.is_active:
        if user.id == actor.id and not changes["is_active"]:
            raise ValidationFailedError("You cannot deactivate your own account")
        old["is_active"], new["is_active"] = user.is_active, changes["is_active"]
        user.is_active = changes["is_active"]
        if not user.is_active:
            new["released_tickets"] = _release_tickets(db, user, actor)
            revoke_all_sessions(db, user)
    for field in ("full_name", "job_title", "phone", "department_id", "is_available"):
        if field in changes and getattr(user, field) != changes[field]:
            if field == "department_id" and changes[field] and db.get(Department, changes[field]) is None:
                raise ValidationFailedError("Department not found")
            old[field], new[field] = getattr(user, field), changes[field]
            setattr(user, field, changes[field])
    if changes.get("password"):
        user.password_hash = hash_password(changes["password"])
        new["password"] = "reset"
        revoke_all_sessions(db, user)
    if changes.get("team_ids") is not None:
        _set_teams(db, user, changes["team_ids"])
        new["team_ids"] = changes["team_ids"]
    if changes.get("skill_category_ids") is not None:
        _set_skills(db, user, changes["skill_category_ids"])
        new["skill_category_ids"] = changes["skill_category_ids"]
    if new:
        audit_service.record_audit(db, actor.id, "user.updated", "user", user.id, old=old or None, new=new)
    db.commit()
    db.refresh(user)
    return user


def revoke_all_sessions(db: Session, user: User) -> None:
    db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
               .values(revoked_at=utcnow()))


def get_user(db: Session, user_id: int) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise NotFoundError("User not found")
    return user


def staff_directory(db: Session) -> list[User]:
    return list(db.scalars(select(User).join(Role).where(
        Role.name.in_([RoleName.ENGINEER.value, RoleName.MANAGER.value, RoleName.ADMIN.value]),
        User.is_active.is_(True)).order_by(User.full_name)).unique())


def touch_last_seen(user: User, when: datetime) -> None:  # pragma: no cover - reserved
    user.last_login_at = when
