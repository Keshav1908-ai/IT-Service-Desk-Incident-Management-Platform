"""Support teams, categories and lookup data."""
from fastapi import APIRouter, Depends
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require
from app.core.enums import ACTIVE_STATUSES, PRIORITY_LABELS, STATUS_LABELS, ContactMethod, Level
from app.core.exceptions import ConflictError, NotFoundError, ValidationFailedError
from app.core.permissions import P
from app.database.connection import get_db
from app.models import Category, Department, Subcategory, SupportTeam, TeamMember, Ticket, User
from app.schemas.admin import CategoryCreate, CategoryOut, CategoryUpdate, TeamCreate, TeamOut, TeamUpdate
from app.schemas.common import DepartmentOut
from app.services import audit_service, settings_service

router = APIRouter(tags=["Teams & Categories"])


# ---- lookups -------------------------------------------------------------------------------
@router.get("/lookups", summary="Reference data for forms and filters")
def lookups(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    cats = db.scalars(select(Category).where(Category.is_active.is_(True)).order_by(Category.name)).unique().all()
    return {
        "categories": [{"id": c.id, "name": c.name, "color": c.color, "icon": c.icon, "description": c.description,
                        "subcategories": [{"id": s.id, "name": s.name} for s in c.subcategories if s.is_active]} for c in cats],
        "departments": [DepartmentOut.model_validate(d) for d in db.scalars(select(Department).order_by(Department.name))],
        "teams": [{"id": t.id, "name": t.name} for t in db.scalars(select(SupportTeam).where(SupportTeam.is_active.is_(True))
                                                                  .order_by(SupportTeam.name)).unique()],
        "statuses": [{"value": s.value, "label": l} for s, l in STATUS_LABELS.items()],
        "priorities": [{"value": p.value, "label": l} for p, l in PRIORITY_LABELS.items()],
        "levels": [lv.value for lv in Level],
        "contact_methods": [c.value for c in ContactMethod],
        "organization_name": settings_service.get(db, "organization_name"),
        "demo_mode": settings_service.get(db, "demo_mode"),
    }


@router.get("/departments", response_model=list[DepartmentOut], tags=["Teams & Categories"])
def departments(_: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return db.scalars(select(Department).order_by(Department.name)).all()


# ---- teams ---------------------------------------------------------------------------------
def _team_out(db: Session, team: SupportTeam) -> dict:
    active = db.scalar(select(func.count(Ticket.id)).where(Ticket.assigned_team_id == team.id,
                                                          Ticket.status.in_([s.value for s in ACTIVE_STATUSES]))) or 0
    cats = db.scalars(select(Category.name).where(Category.default_team_id == team.id)).all()
    return {"id": team.id, "name": team.name, "description": team.description, "is_active": team.is_active,
            "team_lead": team.team_lead, "members": team.members, "active_ticket_count": active, "category_names": list(cats)}


def _validate_staff(db: Session, ids: list[int]) -> None:
    for uid in ids:
        u = db.get(User, uid)
        if u is None or not u.is_active or not u.has(P.TICKETS_WORK):
            raise ValidationFailedError("Team members and leads must be active support staff")


def _set_members(db: Session, team: SupportTeam, member_ids: list[int]) -> None:
    _validate_staff(db, member_ids)
    db.execute(delete(TeamMember).where(TeamMember.team_id == team.id))
    for uid in sorted(set(member_ids)):
        db.add(TeamMember(team_id=team.id, user_id=uid))


@router.get("/teams", response_model=list[TeamOut])
def list_teams(_: User = Depends(require(P.TEAMS_MANAGE, P.TICKETS_VIEW_TEAM, any_of=True)), db: Session = Depends(get_db)):
    return [_team_out(db, t) for t in db.scalars(select(SupportTeam).order_by(SupportTeam.name)).unique()]


@router.post("/teams", response_model=TeamOut, status_code=201)
def create_team(body: TeamCreate, actor: User = Depends(require(P.TEAMS_MANAGE)), db: Session = Depends(get_db)):
    if db.scalar(select(SupportTeam.id).where(SupportTeam.name == body.name)):
        raise ConflictError("A team with this name already exists")
    if body.team_lead_id:
        _validate_staff(db, [body.team_lead_id])
    team = SupportTeam(name=body.name, description=body.description, team_lead_id=body.team_lead_id, is_active=body.is_active)
    db.add(team)
    db.flush()
    _set_members(db, team, body.member_ids)
    audit_service.record_audit(db, actor.id, "team.created", "support_team", team.id, new=body.model_dump())
    db.commit()
    db.refresh(team)
    return _team_out(db, team)


@router.put("/teams/{team_id}", response_model=TeamOut)
def update_team(team_id: int, body: TeamUpdate, actor: User = Depends(require(P.TEAMS_MANAGE)), db: Session = Depends(get_db)):
    team = db.get(SupportTeam, team_id)
    if team is None:
        raise NotFoundError("Team not found")
    changes = body.model_dump(exclude_unset=True)
    if "team_lead_id" in changes and changes["team_lead_id"]:
        _validate_staff(db, [changes["team_lead_id"]])
    old = {k: getattr(team, k) for k in changes if k != "member_ids"}
    for k, v in changes.items():
        if k != "member_ids":
            setattr(team, k, v)
    if changes.get("member_ids") is not None:
        old["member_ids"] = [m.id for m in team.members]
        _set_members(db, team, changes["member_ids"])
    audit_service.record_audit(db, actor.id, "team.updated", "support_team", team.id, old=old, new=changes)
    db.commit()
    db.refresh(team)
    return _team_out(db, team)


# ---- categories ------------------------------------------------------------------------------
def _category_out(db: Session, c: Category) -> dict:
    count = db.scalar(select(func.count(Ticket.id)).where(Ticket.category_id == c.id)) or 0
    return {"id": c.id, "name": c.name, "description": c.description, "icon": c.icon, "color": c.color,
            "is_active": c.is_active, "default_team": db.get(SupportTeam, c.default_team_id) if c.default_team_id else None,
            "subcategories": c.subcategories, "ticket_count": count}


def _sync_subcategories(c: Category, names: list[str]) -> None:
    wanted = {n.strip(): None for n in names if n.strip()}
    for sub in c.subcategories:
        sub.is_active = sub.name in wanted
        wanted.pop(sub.name, None)
    for name in wanted:
        c.subcategories.append(Subcategory(name=name[:100]))


@router.get("/categories", response_model=list[CategoryOut])
def list_categories(_: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return [_category_out(db, c) for c in db.scalars(select(Category).order_by(Category.name)).unique()]


@router.post("/categories", response_model=CategoryOut, status_code=201)
def create_category(body: CategoryCreate, actor: User = Depends(require(P.CATEGORIES_MANAGE)), db: Session = Depends(get_db)):
    if db.scalar(select(Category.id).where(Category.name == body.name)):
        raise ConflictError("A category with this name already exists")
    if body.default_team_id and db.get(SupportTeam, body.default_team_id) is None:
        raise ValidationFailedError("Default team not found")
    c = Category(**body.model_dump(exclude={"subcategories"}))
    _sync_subcategories(c, body.subcategories)
    db.add(c)
    db.flush()
    audit_service.record_audit(db, actor.id, "category.created", "category", c.id, new=body.model_dump())
    db.commit()
    db.refresh(c)
    return _category_out(db, c)


@router.put("/categories/{category_id}", response_model=CategoryOut)
def update_category(category_id: int, body: CategoryUpdate, actor: User = Depends(require(P.CATEGORIES_MANAGE)),
                    db: Session = Depends(get_db)):
    c = db.get(Category, category_id)
    if c is None:
        raise NotFoundError("Category not found")
    changes = body.model_dump(exclude_unset=True)
    if changes.get("name") and db.scalar(select(Category.id).where(Category.name == changes["name"], Category.id != c.id)):
        raise ConflictError("A category with this name already exists")
    if changes.get("default_team_id") and db.get(SupportTeam, changes["default_team_id"]) is None:
        raise ValidationFailedError("Default team not found")
    old = {k: getattr(c, k) for k in changes if k != "subcategories"}
    for k, v in changes.items():
        if k != "subcategories":
            setattr(c, k, v)
    if changes.get("subcategories") is not None:
        old["subcategories"] = [s.name for s in c.subcategories if s.is_active]
        _sync_subcategories(c, changes["subcategories"])
    audit_service.record_audit(db, actor.id, "category.updated", "category", c.id, old=old, new=changes)
    db.commit()
    db.refresh(c)
    return _category_out(db, c)
