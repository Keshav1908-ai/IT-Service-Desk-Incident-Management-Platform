from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import Pagination, get_current_user, require
from app.core.permissions import P
from app.database.connection import get_db
from app.models import User
from app.schemas.common import Page, UserBrief, make_page
from app.schemas.user import UserCreate, UserOut, UserUpdate
from app.services import access, user_service

router = APIRouter(prefix="/users", tags=["Users"])


@router.get("", response_model=Page[UserOut], summary="List users (search, filter, sort, paginate)")
def list_users(
    q: str | None = None,
    role: str | None = Query(None, description="Comma-separated role names"),
    department_id: int | None = None,
    team_id: int | None = None,
    is_active: bool | None = None,
    sort: str = Query("full_name", description="full_name | email | created_at | last_login_at; prefix '-' for desc"),
    pg: Pagination = Depends(),
    _: User = Depends(require(P.USERS_VIEW, P.USERS_MANAGE, any_of=True)),
    db: Session = Depends(get_db),
):
    items, total = user_service.list_users(db, q, role, department_id, is_active, team_id, sort, pg.page, pg.page_size)
    return make_page(items, total, pg.page, pg.page_size)


@router.get("/staff", response_model=list[UserBrief], summary="Active support staff (assignment picker)")
def staff(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not access.is_staff(user):
        return []
    return user_service.staff_directory(db)


@router.get("/directory", response_model=list[UserBrief], summary="Active users (for logging tickets on behalf of)")
def directory(q: str | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not access.is_staff(user):
        return []
    items, _ = user_service.list_users(db, q, None, None, True, None, "full_name", 1, 50)
    return [{**i, "role_name": i["role"].name} for i in items]


@router.post("", response_model=UserOut, status_code=201, summary="Create a user")
def create_user(body: UserCreate, actor: User = Depends(require(P.USERS_MANAGE)), db: Session = Depends(get_db)):
    user = user_service.create_user(db, actor, body)
    return user_service.serialize(db, user)


@router.get("/{user_id}", response_model=UserOut, summary="Get a user")
def get_user(user_id: int, _: User = Depends(require(P.USERS_VIEW, P.USERS_MANAGE, any_of=True)), db: Session = Depends(get_db)):
    return user_service.serialize(db, user_service.get_user(db, user_id))


@router.put("/{user_id}", response_model=UserOut, summary="Update a user (role, status, teams, skills, password reset)")
def update_user(user_id: int, body: UserUpdate, actor: User = Depends(require(P.USERS_MANAGE)), db: Session = Depends(get_db)):
    user = user_service.update_user(db, actor, user_service.get_user(db, user_id), body)
    return user_service.serialize(db, user)


@router.delete("/{user_id}", response_model=UserOut, summary="Deactivate a user (soft delete; history is preserved)")
def deactivate_user(user_id: int, actor: User = Depends(require(P.USERS_MANAGE)), db: Session = Depends(get_db)):
    user = user_service.update_user(db, actor, user_service.get_user(db, user_id), UserUpdate(is_active=False))
    return user_service.serialize(db, user)
