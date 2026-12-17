"""Custom column types and the application clock."""
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timezone

from sqlalchemy import DateTime
from sqlalchemy.types import TypeDecorator

_clock_override: ContextVar[datetime | None] = ContextVar("clock_override", default=None)


class UTCDateTime(TypeDecorator):
    """Stores naive UTC datetimes; always returns timezone-aware UTC datetimes."""

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        if value.tzinfo is not None:
            value = value.astimezone(timezone.utc).replace(tzinfo=None)
        return value

    def process_result_value(self, value, dialect):
        if value is None:
            return None
        return value.replace(tzinfo=timezone.utc)


def utcnow() -> datetime:
    """Current UTC time (second precision). Can be frozen with ``frozen_time`` for
    simulations (seed data generation) and tests."""
    override = _clock_override.get()
    if override is not None:
        return override
    return datetime.now(timezone.utc).replace(microsecond=0)


@contextmanager
def frozen_time(when: datetime):
    token = _clock_override.set(when.replace(microsecond=0))
    try:
        yield
    finally:
        _clock_override.reset(token)
