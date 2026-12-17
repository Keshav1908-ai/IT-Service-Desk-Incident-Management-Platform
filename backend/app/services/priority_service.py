"""Impact x Urgency priority matrix."""
from app.core.enums import PRIORITY_LABELS, Level, Priority

PRIORITY_MATRIX: dict[tuple[Level, Level], Priority] = {
    (Level.HIGH, Level.HIGH): Priority.P1,
    (Level.HIGH, Level.MEDIUM): Priority.P2,
    (Level.HIGH, Level.LOW): Priority.P3,
    (Level.MEDIUM, Level.HIGH): Priority.P2,
    (Level.MEDIUM, Level.MEDIUM): Priority.P3,
    (Level.MEDIUM, Level.LOW): Priority.P4,
    (Level.LOW, Level.HIGH): Priority.P3,
    (Level.LOW, Level.MEDIUM): Priority.P4,
    (Level.LOW, Level.LOW): Priority.P4,
}

PRIORITY_ORDER = {Priority.P1.value: 1, Priority.P2.value: 2, Priority.P3.value: 3, Priority.P4.value: 4}


def calculate_priority(impact: str | Level, urgency: str | Level) -> Priority:
    return PRIORITY_MATRIX[(Level(impact), Level(urgency))]


def matrix_as_list() -> list[dict]:
    return [
        {"impact": i.value, "urgency": u.value, "priority": p.value, "label": PRIORITY_LABELS[p]}
        for (i, u), p in PRIORITY_MATRIX.items()
    ]
