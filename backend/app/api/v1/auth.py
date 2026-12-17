from fastapi import APIRouter, Body, Depends, Request, Response
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, rate_limit_login
from app.core.config import get_settings
from app.core.exceptions import AuthenticationError
from app.database.connection import get_db
from app.models import User
from app.schemas.common import Message
from app.schemas.user import LoginRequest, MeOut, PasswordChange, ProfileUpdate, RefreshRequest, TokenResponse
from app.services import audit_service, user_service

router = APIRouter(prefix="/auth", tags=["Authentication"])
COOKIE = "relay_refresh"
COOKIE_PATH = "/api/v1/auth"


def _me(db: Session, user: User) -> dict:
    return {**user_service.serialize(db, user), "permissions": sorted(user.permission_names)}


def _set_cookie(response: Response, token: str) -> None:
    s = get_settings()
    response.set_cookie(COOKIE, token, httponly=True, samesite="lax", secure=s.REFRESH_COOKIE_SECURE,
                        max_age=s.REFRESH_TOKEN_EXPIRE_DAYS * 86400, path=COOKIE_PATH)


def _token_response(db: Session, user: User, access: str) -> dict:
    return {"access_token": access, "token_type": "bearer",
            "expires_in": get_settings().ACCESS_TOKEN_EXPIRE_MINUTES * 60, "user": _me(db, user)}


@router.post("/login", response_model=TokenResponse, dependencies=[Depends(rate_limit_login)],
             summary="Sign in with email and password")
def login(body: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    user = user_service.authenticate(db, body.email, body.password)
    access, refresh = user_service.issue_tokens(db, user, request.headers.get("user-agent"))
    _set_cookie(response, refresh)
    return _token_response(db, user, access)


@router.post("/refresh", response_model=TokenResponse, summary="Rotate the refresh token and issue a new access token")
def refresh(request: Request, response: Response, body: RefreshRequest | None = Body(default=None),
            db: Session = Depends(get_db)):
    token = (body.refresh_token if body else None) or request.cookies.get(COOKIE)
    if not token:
        raise AuthenticationError("No active session", code="no_session")
    user, access, new_refresh = user_service.rotate_refresh(db, token, request.headers.get("user-agent"))
    _set_cookie(response, new_refresh)
    return _token_response(db, user, access)


@router.post("/logout", response_model=Message, summary="Revoke the current refresh token")
def logout(request: Request, response: Response, body: RefreshRequest | None = Body(default=None),
           db: Session = Depends(get_db)):
    token = (body.refresh_token if body else None) or request.cookies.get(COOKIE)
    user = None
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        try:
            from app.api.deps import user_from_token
            user = user_from_token(db, auth[7:])
        except AuthenticationError:
            user = None
    user_service.revoke_refresh(db, token, user)
    response.delete_cookie(COOKIE, path=COOKIE_PATH)
    return {"message": "Signed out"}


@router.get("/me", response_model=MeOut, summary="Current user profile and permissions")
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _me(db, user)


@router.put("/me", response_model=MeOut, summary="Update own profile")
def update_me(body: ProfileUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    changes = body.model_dump(exclude_unset=True)
    old = {k: getattr(user, k) for k in changes}
    for k, v in changes.items():
        setattr(user, k, v)
    if changes:
        audit_service.record_audit(db, user.id, "user.profile_updated", "user", user.id, old=old, new=changes)
    db.commit()
    return _me(db, user)


@router.post("/change-password", response_model=Message, summary="Change own password (revokes other sessions)")
def change_password(body: PasswordChange, response: Response, user: User = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    user_service.change_password(db, user, body.current_password, body.new_password)
    response.delete_cookie(COOKIE, path=COOKIE_PATH)
    return {"message": "Password updated. Please sign in again."}
