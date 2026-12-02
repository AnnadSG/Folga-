"""Folga+ — servidor: regras versionadas, painel de administração, app web e leitura de recibos."""
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.middleware.sessions import SessionMiddleware

from app import models  # noqa: F401  (regista as tabelas)
from app.config import settings
from app.db import Base, SessionLocal, engine
from app.routers import admin, payslip, public
from app.services.rules import seed

APP_DIR = Path(__file__).resolve().parent / "static" / "app"


@asynccontextmanager
async def lifespan(_: FastAPI):
    if not settings.is_production:
        # Em desenvolvimento cria as tabelas diretamente; em produção usa-se `alembic upgrade head`.
        Base.metadata.create_all(engine)
    with SessionLocal() as db:
        seed(db)
    yield


app = FastAPI(title="Folga+ API", version="1.0.0", lifespan=lifespan,
              docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json")
app.add_middleware(SessionMiddleware, secret_key=settings.secret_key, session_cookie="folga_admin",
                   same_site="strict", https_only=settings.is_production, max_age=8 * 3600)
# A app no Cloudflare Pages lê a API pública deste servidor (sem cookies; o painel /admin não é exposto)
if settings.allowed_origins:
    app.add_middleware(CORSMiddleware, allow_origins=list(settings.allowed_origins), allow_credentials=False,
                       allow_methods=["GET", "POST"], allow_headers=["*"], max_age=3600)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "same-origin")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    if request.url.path.startswith("/admin"):
        resp.headers["Cache-Control"] = "no-store"
    return resp


app.include_router(public.router)
app.include_router(payslip.router)
app.include_router(admin.router)


@app.get("/healthz", include_in_schema=False)
def healthz():
    return JSONResponse({"ok": True})


# A app web (PWA) é servida na raiz.
@app.get("/", include_in_schema=False)
def index():
    return FileResponse(APP_DIR / "index.html", headers={"Cache-Control": "no-cache"})


app.mount("/", StaticFiles(directory=APP_DIR), name="app")
