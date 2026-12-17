"""Recurring incident detection using normalized text matching and keyword (Jaccard) similarity.

This is deliberately a transparent lexical heuristic, not an AI / semantic model.
"""
import re
from collections import Counter
from datetime import datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.types import utcnow
from app.models import RecurringIncident, RecurringIncidentTicket, Ticket
from app.services import audit_service, settings_service

STOPWORDS = {
    "a", "an", "the", "and", "or", "but", "is", "are", "was", "were", "be", "been", "to", "of", "in", "on",
    "for", "with", "at", "by", "from", "it", "this", "that", "my", "our", "we", "i", "me", "you", "not",
    "can", "cannot", "cant", "unable", "please", "help", "issue", "problem", "when", "after", "since",
    "has", "have", "had", "do", "does", "did", "no", "any", "all", "again", "still", "getting", "get",
    "keeps", "keep", "working", "work", "error", "today", "morning", "us", "as", "so", "if", "its",
}
_WORD = re.compile(r"[a-z0-9]+")


def _stem(word: str) -> str:
    for suffix in ("ing", "ed", "es", "s"):
        if len(word) > 4 and word.endswith(suffix):
            return word[: -len(suffix)]
    return word


def tokens(text: str | None) -> set[str]:
    if not text:
        return set()
    return {_stem(w) for w in _WORD.findall(text.lower()) if w not in STOPWORDS and len(w) > 1}


def jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def similarity(t1: Ticket, t2: Ticket) -> float:
    """Weighted score in [0, 1]: title 60%, description 25%, affected service 15%."""
    title = jaccard(tokens(t1.title), tokens(t2.title))
    desc = jaccard(tokens(t1.description), tokens(t2.description))
    s1 = (t1.affected_service or "").strip().lower()
    s2 = (t2.affected_service or "").strip().lower()
    service = 1.0 if s1 and s1 == s2 else 0.0
    return round(0.6 * title + 0.25 * desc + 0.15 * service, 3)


def _link(db: Session, cluster: RecurringIncident, ticket: Ticket, score: float) -> bool:
    exists = db.scalar(select(RecurringIncidentTicket.id).where(
        RecurringIncidentTicket.recurring_incident_id == cluster.id, RecurringIncidentTicket.ticket_id == ticket.id))
    if exists:
        return False
    db.add(RecurringIncidentTicket(recurring_incident_id=cluster.id, ticket_id=ticket.id, similarity=int(score * 100)))
    return True


def _refresh_cluster(db: Session, cluster: RecurringIncident) -> None:
    db.flush()
    rows = db.execute(
        select(Ticket.created_at, Ticket.affected_service)
        .join(RecurringIncidentTicket, RecurringIncidentTicket.ticket_id == Ticket.id)
        .where(RecurringIncidentTicket.recurring_incident_id == cluster.id)
    ).all()
    cluster.occurrence_count = len(rows)
    if rows:
        cluster.first_detected_at = min(r[0] for r in rows)
        cluster.last_detected_at = max(r[0] for r in rows)
        services = Counter(r[1] for r in rows if r[1])
        if services:
            cluster.affected_service = services.most_common(1)[0][0]


def detect_for_ticket(db: Session, ticket: Ticket, now: datetime | None = None) -> RecurringIncident | None:
    settings = settings_service.get_all(db)
    window = int(settings["recurring_window_days"])
    threshold = float(settings["recurring_similarity_threshold"])
    min_occ = int(settings["recurring_min_occurrences"])
    ref = ticket.created_at or now or utcnow()
    candidates = db.scalars(
        select(Ticket).where(Ticket.category_id == ticket.category_id, Ticket.id != ticket.id,
                             Ticket.created_at >= ref - timedelta(days=window), Ticket.created_at <= ref + timedelta(days=1))
        .order_by(Ticket.created_at.desc()).limit(300)
    ).unique().all()
    matches = [(c, s) for c in candidates if (s := similarity(ticket, c)) >= threshold]
    if not matches:
        return None

    match_ids = [c.id for c, _ in matches]
    cluster_counts = Counter(db.scalars(select(RecurringIncidentTicket.recurring_incident_id)
                                        .where(RecurringIncidentTicket.ticket_id.in_(match_ids))))
    cluster: RecurringIncident | None = None
    if cluster_counts:
        cluster = db.get(RecurringIncident, cluster_counts.most_common(1)[0][0])
    elif len(matches) + 1 >= min_occ:
        common = Counter()
        for c, _ in matches:
            common.update(tokens(c.title))
        common.update(tokens(ticket.title))
        cluster = RecurringIncident(
            title=ticket.title[:200], category_id=ticket.category_id, affected_service=ticket.affected_service,
            keywords=[w for w, _ in common.most_common(6)], first_detected_at=ref, last_detected_at=ref,
        )
        db.add(cluster)
        db.flush()
    if cluster is None:
        return None

    best = max(s for _, s in matches)
    newly_linked = _link(db, cluster, ticket, best)
    for c, s in matches:
        _link(db, cluster, c, s)
    _refresh_cluster(db, cluster)
    if newly_linked:
        audit_service.record_activity(
            db, ticket, None, "recurring_detected", new=cluster.title,
            meta={"recurring_incident_id": cluster.id, "similarity": best, "occurrences": cluster.occurrence_count},
            audit=False, is_internal=True,  # cluster titles describe other people's tickets
        )
    return cluster


def rescan(db: Session, days: int | None = None) -> dict:
    """Re-run detection for recent tickets in chronological order."""
    days = days or int(settings_service.get(db, "recurring_window_days"))
    since = utcnow() - timedelta(days=days)
    tickets = db.scalars(select(Ticket).where(Ticket.created_at >= since).order_by(Ticket.created_at)).unique().all()
    for t in tickets:
        detect_for_ticket(db, t)
    db.commit()
    total = db.scalar(select(func.count(RecurringIncident.id))) or 0
    return {"tickets_scanned": len(tickets), "recurring_incidents": total}


def info_for_tickets(db: Session, ticket_ids: list[int]) -> dict[int, dict]:
    if not ticket_ids:
        return {}
    rows = db.execute(
        select(RecurringIncidentTicket.ticket_id, RecurringIncident.id, RecurringIncident.title,
               RecurringIncident.occurrence_count)
        .join(RecurringIncident, RecurringIncident.id == RecurringIncidentTicket.recurring_incident_id)
        .where(RecurringIncidentTicket.ticket_id.in_(ticket_ids))
    ).all()
    return {tid: {"id": rid, "title": title, "occurrence_count": count} for tid, rid, title, count in rows}
