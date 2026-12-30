import logging
import re
import sys
import threading
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from slowapi.errors import RateLimitExceeded
from sqlalchemy.exc import DataError, IntegrityError, OperationalError

import app.db as db_module
from app import first_start, migrations, optional
from app.access import seed_access
from app.app_settings import seed_default_joiner
from app.body_limit import BodyLimit
from app.config import get_settings
from app.envelope import err
from app.limiter import limiter
from app.org_profile import load_profile, ticket_system_cors
from app.page_headers import SecurityHeaders, page_policies
from app.routes import (
    access,
    activity,
    auth,
    chatbot,
    dashboard,
    huddles,
    intake,
    inventory,
    keys,
    leave,
    notifications,
    org,
    profile,
    reference,
    settings as settings_routes,
    setup,
    stocktake,
    tasks,
    ticket_exclusions,
    ticket_import,
    ticket_insight,
    ticket_reports,
    ticket_rules,
    tickets,
    upload_keys,
    users,
    workload,
)
from app.org import seed_org
from app.routes.ticket_exclusions import load_exclusions, seed_exclusions
from app.routes.ticket_rules import seed_ticket_rules
from app.seed import (
    seed_categories,
    seed_key_registry,
    seed_networks,
    seed_sites,
    seed_warehouses,
)
from app.ticket_store import backfill_team

HASHED_ASSET = re.compile(r"-[A-Z0-9]{8}\.(js|css)$")


def spa_cache_headers(name: str) -> dict[str, str]:
    """index.html is checked on every load, so a deploy reaches browsers at once (without a
    header they reuse an old copy that loads the old bundles); the build's hashed bundles
    never change under their name, so they are kept a year."""
    if HASHED_ASSET.search(name):
        return {"Cache-Control": "public, max-age=31536000, immutable"}
    return {"Cache-Control": "no-cache"} if name.endswith(".html") else {}


def _seed() -> None:
    with db_module.SessionLocal() as db:
        seed_warehouses(db)
        seed_networks(db)
        seed_categories(db)
        seed_ticket_rules(db, background=True)
        backfill_team(db)
        seed_key_registry(db)
        seed_sites(db)  # after the rooms and keys, whose sites it adds
        seed_exclusions(db)
        seed_org(db)
        seed_access(db)
        seed_default_joiner(db)  # needs seed_access's profiles
        load_exclusions(db)
        load_profile(db)
        first_start.announce(db)


def _start_warm_ups() -> None:
    if db_module.engine.url.database in (None, "", ":memory:"):  # in-memory test DBs
        return
    from app.daily_warm import run_daily
    from app.routes.chatbot import warm_index
    from app.routes.ticket_insight import warm_cache
    from app.ticket_cache import rewarm_after_writes

    after_insights = optional.warm_ups()

    def insights() -> None:
        warm_cache()
        for job in after_insights:
            job()

    def warm() -> None:
        insights()
        warm_index()  # the IT help chatbot's search index

    threading.Thread(target=warm, daemon=True).start()
    rewarm_after_writes(warm_cache)
    # the figures that depend on the day, rebuilt just after local midnight
    threading.Thread(target=run_daily, args=(insights, threading.Event().wait), daemon=True).start()


def create_app() -> FastAPI:
    settings = get_settings()
    docs_url = "/api/docs" if settings.expose_docs else None
    openapi_url = "/api/openapi.json" if settings.expose_docs else None
    app = FastAPI(title=settings.app_name, docs_url=docs_url, openapi_url=openapi_url)

    app.state.limiter = limiter
    ticket_system_paths = optional.ticket_system_paths()

    @app.exception_handler(RateLimitExceeded)
    def rate_limit_handler(request: Request, exc: RateLimitExceeded):
        from_there = request.url.path in ticket_system_paths
        headers = ticket_system_cors(request.headers.get("origin")) if from_there else {}
        return JSONResponse(
            status_code=429, content=err("Too many requests. Wait a while and try again"), headers=headers
        )

    @app.exception_handler(IntegrityError)
    def integrity_handler(request: Request, exc: IntegrityError):
        # A concurrent request won a uniqueness race, or a constrained delete.
        return JSONResponse(
            status_code=409, content=err("This clashes with something already saved. Reload the page and try again")
        )

    @app.exception_handler(DataError)
    def data_handler(request: Request, exc: DataError):
        # PostgreSQL: a NUL character in a text, or a number too large for its column
        return JSONResponse(status_code=422, content=err("Something you entered can't be saved. Check it and try again"))

    @app.exception_handler(OperationalError)
    def operational_handler(request: Request, exc: OperationalError):
        # PostgreSQL ends one of two requests that wait for each other, or one that waited too long
        if getattr(exc.orig, "sqlstate", None) in ("40P01", "55P03"):
            return JSONResponse(status_code=409, content=err("Someone else is changing this. Try again in a moment"))
        raise exc

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[o.strip() for o in settings.cors_origins.split(",") if o.strip()],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(BodyLimit)
    app.add_middleware(SecurityHeaders, unlimited=frozenset({docs_url, app.redoc_url}))

    for router in (
        access.router,
        auth.router,
        users.router,
        tasks.router,
        dashboard.router,
        inventory.router,
        stocktake.router,
        huddles.router,
        notifications.router,
        workload.router,
        intake.router,
        keys.router,
        tickets.router,
        ticket_import.router,
        ticket_rules.router,
        ticket_reports.router,
        ticket_insight.router,
        leave.router,
        org.router,
        settings_routes.router,
        setup.router,
        profile.router,
        reference.router,
        activity.router,
        upload_keys.router,
        ticket_exclusions.router,
        chatbot.router,
        *optional.routers(),
    ):
        app.include_router(router)

    @app.get("/api/health")
    def health():
        return {"success": True, "data": {"status": "ok"}, "error": None}

    @app.on_event("startup")
    def startup():
        for problem in settings.ai_problems():
            logging.getLogger(__name__).warning(problem)
        try:
            with migrations.ready(db_module.engine):
                for repair in optional.repairs():
                    repair(db_module.engine)
                _seed()
        except migrations.StartError:
            sys.tracebacklimit = 0  # the server prints the error and exits: the message, not our code
            raise
        _start_warm_ups()

    # Serve the built Angular app when present (one server for both).
    static_dir = Path(__file__).resolve().parent / "static"
    if static_dir.is_dir():
        policies = page_policies(static_dir)

        def page_or_file(file: Path) -> FileResponse:
            headers = spa_cache_headers(file.name)
            if file in policies:
                headers["Content-Security-Policy"] = policies[file]
            return FileResponse(file, headers=headers)

        @app.get("/{path:path}")
        def spa(path: str):
            candidate = (static_dir / path).resolve()
            if path and candidate.is_file() and candidate.is_relative_to(static_dir):
                return page_or_file(candidate)
            return page_or_file(static_dir / "index.html")

    return app


app = create_app()
