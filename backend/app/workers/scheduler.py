"""Locally running scheduler for SLA monitoring and escalation automation.

Runs embedded in the API process (SCHEDULER_ENABLED=true) or standalone:

    python -m app.workers.scheduler            # loop forever
    python -m app.workers.scheduler --once     # single pass
"""
import argparse
import asyncio
import logging

from starlette.concurrency import run_in_threadpool

from app.workers.escalation_worker import run_once

logger = logging.getLogger("app.scheduler")


async def run_scheduler_loop(interval: int) -> None:
    await asyncio.sleep(5)  # let the app finish starting
    while True:
        try:
            result = await run_in_threadpool(run_once)
            if result["sla"]["events"] or result["automation"]["events"]:
                logger.info("escalation pass", extra={"extra_data": result})
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - keep the scheduler alive
            logger.exception("Scheduler pass failed")
        await asyncio.sleep(interval)


def main() -> None:
    from app.core.config import get_settings
    from app.core.logging import setup_logging

    setup_logging()
    parser = argparse.ArgumentParser(description="SLA / escalation scheduler")
    parser.add_argument("--once", action="store_true", help="Run a single pass and exit")
    args = parser.parse_args()
    if args.once:
        print(run_once())
        return
    asyncio.run(run_scheduler_loop(get_settings().SCHEDULER_INTERVAL_SECONDS))


if __name__ == "__main__":
    main()
