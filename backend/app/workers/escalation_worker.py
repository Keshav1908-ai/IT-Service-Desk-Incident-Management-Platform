"""One pass of SLA threshold monitoring + time-based automation rules."""
from app.database.connection import SessionLocal
from app.services import escalation_service


def run_once() -> dict:
    db = SessionLocal()
    try:
        return escalation_service.run_all(db)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
