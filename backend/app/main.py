"""FastAPI application factory."""
import asyncio
import logging
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import audit, auth, automation, dashboards, notifications, reports, sla, teams, tickets, users
from app.core.config import get_settings
from app.core.exceptions import register_exception_handlers
from app.core.logging import client_ip_ctx, request_id_ctx, setup_logging
from app.services.realtime import manager
from app.workers.scheduler import run_scheduler_loop

logger = logging.getLogger("app")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    manager.loop = asyncio.get_running_loop()
    task = None
    if settings.SCHEDULER_ENABLED:
        task = asyncio.create_task(run_scheduler_loop(settings.SCHEDULER_INTERVAL_SECONDS))
        logger.info("Embedded SLA/escalation scheduler started", extra={"extra_data": {"interval": settings.SCHEDULER_INTERVAL_SECONDS}})
    yield
    if task:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


def create_app() -> FastAPI:
    setup_logging()
    settings = get_settings()
    app = FastAPI(
        title=f"{settings.APP_NAME} API",
        version="1.0.0",
        description="IT Service Desk & Incident Management Platform — REST API. "
                    "Authenticate via `POST /api/v1/auth/login` and use the returned bearer token.",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware, allow_origins=settings.CORS_ORIGINS, allow_credentials=True,
        allow_methods=["*"], allow_headers=["*"], expose_headers=["Content-Disposition"],
    )

    @app.middleware("http")
    async def request_context(request: Request, call_next):
        rid = request.headers.get("x-request-id") or uuid.uuid4().hex[:16]
        request_id_ctx.set(rid)
        forwarded = request.headers.get("x-forwarded-for")
        client_ip_ctx.set(forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else None))
        start = time.perf_counter()
        response = await call_next(request)
        elapsed = round((time.perf_counter() - start) * 1000, 1)
        response.headers["X-Request-ID"] = rid
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "same-origin"
        if request.url.path.startswith("/api/"):
            logger.info("request", extra={"extra_data": {"method": request.method, "path": request.url.path,
                                                         "status": response.status_code, "ms": elapsed}})
        return response

    register_exception_handlers(app)
    prefix = settings.API_V1_PREFIX
    for r in (auth.router, users.router, tickets.router, tickets.attachments_router, dashboards.router,
              dashboards.analytics_router, sla.router, notifications.router, reports.router, teams.router,
              automation.router, audit.router):
        app.include_router(r, prefix=prefix)
    app.include_router(notifications.ws_router, prefix=prefix)

    @app.get("/api/health", tags=["Health"])
    def health():
        return {"status": "ok", "app": settings.APP_NAME}

    return app


app = create_app()
