"""Shared API dependencies: authentication, authorization, pagination and date ranges."""
import time
from collections import defaultdict, deque
from datetime import date, datetime, time as dtime, timedelta, timezone
from threading import Lock

from fastapi import Depends, Query, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.exceptions import AuthenticationError, PermissionDeniedError, RateLimitError, ValidationFailedError
from app.core.security import TokenError, decode_token
from app.database.connection import get_db
from app.database.types import utcnow
from app.models import User

bearer = HTTPBearer(auto_error=False, description="JWT access token from /api/v1/auth/login")


def user_from_token(db: Session, token: str) -> User:
    try:
        payload = decode_token(token, "access")
    except TokenError as exc:
        if exc.expired:
            raise AuthenticationError("Access token has expired", code="token_expired") from exc
        raise AuthenticationError("Invalid access token", code="invalid_token") from exc
    user = db.get(User, int(payload["sub"]))
    if user is None or not user.is_active:
        raise AuthenticationError("Account is not active", code="account_inactive")
    return user


def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)
) -> User:
    if creds is None or not creds.credentials:
        raise AuthenticationError("Not authenticated", code="not_authenticated")
    return user_from_token(db, creds.credentials)


def require(*permissions: str, any_of: bool = False):
    """Dependency factory enforcing permissions on the backend."""

    def checker(user: User = Depends(get_current_user)) -> User:
        perms = user.permission_names
        ok = any(p in perms for p in permissions) if any_of else all(p in perms for p in permissions)
        if not ok:
            raise PermissionDeniedError("You do not have permission to perform this action")
        return user

    return checker


class Pagination:
    def __init__(self, page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=200)):
        self.page = page
        self.page_size = page_size


def csv_param(value: str | None) -> list[str] | None:
    if not value:
        return None
    return [v.strip() for v in value.split(",") if v.strip()]


def csv_int_param(value: str | None) -> list[int] | None:
    items = csv_param(value)
    if not items:
        return None
    try:
        return [int(v) for v in items]
    except ValueError as exc:
        raise ValidationFailedError("Expected a comma-separated list of integers") from exc


class DateRange:
    """?range=7d|30d|90d|custom&start=YYYY-MM-DD&end=YYYY-MM-DD"""

    def __init__(self, range: str = Query("30d", pattern="^(7d|30d|90d|365d|custom)$"),
                 start: date | None = None, end: date | None = None):
        now = utcnow()
        if range == "custom":
            if not start or not end:
                raise ValidationFailedError("Custom ranges require start and end dates")
            if end < start:
                raise ValidationFailedError("End date must be after start date")
            if (end - start).days > 731:
                raise ValidationFailedError("Date range cannot exceed two years")
            self.start = datetime.combine(start, dtime.min, tzinfo=timezone.utc)
            self.end = datetime.combine(end, dtime.max, tzinfo=timezone.utc).replace(microsecond=0)
        else:
            days = int(range[:-1])
            self.end = now
            self.start = datetime.combine((now - timedelta(days=days - 1)).date(), dtime.min, tzinfo=timezone.utc)
        self.range = range


class RateLimiter:
    """Simple in-memory sliding-window limiter (suitable for single-process local deployment)."""

    def __init__(self) -> None:
        self.hits: dict[str, deque] = defaultdict(deque)
        self.lock = Lock()

    def check(self, key: str, limit: int, window: int) -> None:
        now = time.monotonic()
        with self.lock:
            q = self.hits[key]
            while q and now - q[0] > window:
                q.popleft()
            if len(q) >= limit:
                retry = int(window - (now - q[0])) + 1
                raise RateLimitError(f"Too many attempts. Try again in {retry} seconds.", details={"retry_after": retry})
            q.append(now)

    def reset(self) -> None:
        with self.lock:
            self.hits.clear()


login_limiter = RateLimiter()


def rate_limit_login(request: Request) -> None:
    s = get_settings()
    ip = request.client.host if request.client else "unknown"
    login_limiter.check(f"login:{ip}", s.LOGIN_RATE_LIMIT_ATTEMPTS, s.LOGIN_RATE_LIMIT_WINDOW_SECONDS)
