"""Runtime system settings stored in the ``system_settings`` table (with defaults)."""
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ValidationFailedError
from app.models import SystemSetting

DEFAULT_SETTINGS: dict[str, dict[str, Any]] = {
    "organization_name": {"value": "Relay Demo Corp", "description": "Organisation name shown in the UI", "type": "str"},
    "demo_mode": {"value": True, "description": "Show the demonstration-data banner", "type": "bool"},
    "sla_approaching_pct": {"value": 75, "description": "SLA consumed (%) at which a ticket is 'Approaching deadline'", "type": "int", "min": 1, "max": 99},
    "sla_at_risk_pct": {"value": 90, "description": "SLA consumed (%) at which a ticket is 'At risk'", "type": "int", "min": 1, "max": 99},
    "sla_pause_statuses": {"value": ["pending_requester", "pending_external"], "description": "Statuses that pause the resolution SLA clock", "type": "list"},
    "reopen_window_days": {"value": 14, "description": "Days after resolution during which a ticket may be reopened", "type": "int", "min": 0, "max": 365},
    "reopen_sla_policy": {"value": "restart", "description": "On reopen: 'restart' a new SLA cycle or 'continue' the original deadline", "type": "choice", "choices": ["restart", "continue"]},
    "assignment_strategy": {"value": "least_loaded", "description": "Automatic assignment load-balancing strategy", "type": "choice", "choices": ["least_loaded", "round_robin"]},
    "max_active_tickets_per_engineer": {"value": 12, "description": "Engineers at or above this active load are skipped by auto-assignment", "type": "int", "min": 1, "max": 500},
    "recurring_window_days": {"value": 30, "description": "Time window (days) used for recurring incident detection", "type": "int", "min": 1, "max": 365},
    "recurring_similarity_threshold": {"value": 0.45, "description": "Similarity score (0-1) above which tickets are considered related", "type": "float", "min": 0.1, "max": 1.0},
    "recurring_min_occurrences": {"value": 3, "description": "Minimum related tickets to flag a recurring incident", "type": "int", "min": 2, "max": 50},
}


def get_all(db: Session) -> dict[str, Any]:
    values = {k: v["value"] for k, v in DEFAULT_SETTINGS.items()}
    for row in db.scalars(select(SystemSetting)):
        if row.key in values:
            values[row.key] = row.value
    return values


def get(db: Session, key: str) -> Any:
    row = db.get(SystemSetting, key)
    if row is not None:
        return row.value
    return DEFAULT_SETTINGS[key]["value"]


def _coerce(key: str, value: Any) -> Any:
    spec = DEFAULT_SETTINGS.get(key)
    if spec is None:
        raise ValidationFailedError(f"Unknown setting '{key}'")
    t = spec["type"]
    try:
        if t == "int":
            value = int(value)
        elif t == "float":
            value = float(value)
        elif t == "bool":
            value = bool(value)
        elif t == "str":
            value = str(value).strip()[:200]
        elif t == "list":
            if not isinstance(value, list):
                raise ValueError
        elif t == "choice":
            if value not in spec["choices"]:
                raise ValueError
    except (TypeError, ValueError):
        raise ValidationFailedError(f"Invalid value for setting '{key}'")
    if "min" in spec and value < spec["min"]:
        raise ValidationFailedError(f"'{key}' must be >= {spec['min']}")
    if "max" in spec and value > spec["max"]:
        raise ValidationFailedError(f"'{key}' must be <= {spec['max']}")
    return value


def update_many(db: Session, updates: dict[str, Any]) -> dict[str, tuple[Any, Any]]:
    """Validates and stores updates. Returns {key: (old, new)} for changed keys (caller commits)."""
    current = get_all(db)
    changed: dict[str, tuple[Any, Any]] = {}
    coerced = {k: _coerce(k, v) for k, v in updates.items()}
    merged = {**current, **coerced}
    if merged["sla_approaching_pct"] >= merged["sla_at_risk_pct"]:
        raise ValidationFailedError("'Approaching' threshold must be lower than the 'At risk' threshold")
    for key, value in coerced.items():
        if current.get(key) == value:
            continue
        row = db.get(SystemSetting, key)
        if row is None:
            row = SystemSetting(key=key, description=DEFAULT_SETTINGS[key]["description"])
            db.add(row)
        row.value = value
        changed[key] = (current.get(key), value)
    return changed


def describe() -> list[dict]:
    return [
        {"key": k, "description": v["description"], "type": v["type"], "choices": v.get("choices"),
         "min": v.get("min"), "max": v.get("max")}
        for k, v in DEFAULT_SETTINGS.items()
    ]
