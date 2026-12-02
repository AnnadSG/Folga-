"""Painel de administração: editar e publicar versões das regras, anúncios e histórico."""
import secrets
import time
from collections import defaultdict, deque
from datetime import date
from pathlib import Path

from fastapi import APIRouter, Depends, Form, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.db import get_db
from app.models import Announcement, AuditLog, RuleSet
from app.schemas import FLEETS, GROUPS, MONTH_DAYS, RANKS, RuleData, RuleSetMeta
from app.services import rules as svc

router = APIRouter(prefix="/admin", include_in_schema=False)
templates = Jinja2Templates(directory=str(Path(__file__).resolve().parent.parent / "templates"))

SCALARS = [
    ("folga_hora_pct", "Hora de duty em folga", "% VB", "13.ª-B n.º 1"),
    ("folga_dia_pct", "Folga disponibilizada", "% VB", "13.ª-B n.º 2 b)"),
    ("ferias_cedidas_pct", "Dia de férias cedido", "% VB", "13.ª-B n.º 3 c)"),
    ("limite1_pct", "Hora acima do Limite 1", "% VB", "Cl. 2.ª tabela 3.1"),
    ("limite2_pct", "Hora acima do Limite 2", "% VB", "Cl. 2.ª tabela 3.1"),
    ("senioridade_pct", "Senioridade por ano (VS)", "% VB", "Cl. 2.ª"),
    ("max_folgas_ano", "Máx. folgas pagas por ano", "dias", "13.ª-B n.º 6 a)"),
    ("max_convites_trimestre", "Máx. convites aceites por trimestre", "convites", "13.ª-B n.º 6 a)"),
    ("max_ferias_cedidas_ano", "Máx. férias cedidas por ano", "dias", "13.ª-B n.º 6 b)"),
    ("feriado_valor", "Feriado", "€", "Rubrica 2419"),
]
PCT_KEYS = {k for k, _, u, _ in SCALARS if u == "% VB"}

_login_hits: dict[str, deque] = defaultdict(deque)


# ---------- autenticação ----------
def _ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "?")


def require_admin(request: Request) -> None:
    if not request.session.get("admin"):
        raise HTTPException(303, headers={"Location": "/admin/login"})


def csrf_token(request: Request) -> str:
    tok = request.session.get("csrf")
    if not tok:
        tok = request.session["csrf"] = secrets.token_urlsafe(24)
    return tok


def check_csrf(request: Request, token: str) -> None:
    if not token or not secrets.compare_digest(token, request.session.get("csrf", "")):
        raise HTTPException(400, "Sessão expirada. Volta a carregar a página.")


def render(request: Request, name: str, **ctx) -> HTMLResponse:
    flash = request.session.pop("flash", None)
    return templates.TemplateResponse(request, name, {"csrf": csrf_token(request), "flash": flash, "app_url": settings.app_url, **ctx})


def flash(request: Request, msg: str, kind: str = "ok") -> None:
    request.session["flash"] = {"msg": msg, "kind": kind}


def back(url: str) -> RedirectResponse:
    return RedirectResponse(url, status_code=303)


@router.get("/login")
def login_page(request: Request):
    return render(request, "login.html", configured=bool(settings.admin_password))


@router.post("/login")
def login(request: Request, password: str = Form(""), csrf: str = Form("")):
    check_csrf(request, csrf)
    q = _login_hits[_ip(request)]
    now = time.monotonic()
    while q and now - q[0] > 900:
        q.popleft()
    if len(q) >= 8:
        flash(request, "Demasiadas tentativas. Espera 15 minutos.", "bad")
        return back("/admin/login")
    q.append(now)
    if settings.admin_password and secrets.compare_digest(password.encode(), settings.admin_password.encode()):
        request.session.clear()
        request.session["admin"] = True
        return back("/admin")
    flash(request, "Password errada." if settings.admin_password else "Define ADMIN_PASSWORD no servidor.", "bad")
    return back("/admin/login")


@router.post("/logout")
def logout(request: Request, csrf: str = Form("")):
    check_csrf(request, csrf)
    request.session.clear()
    return back("/admin/login")


# ---------- painel ----------
@router.get("", dependencies=[Depends(require_admin)])
def dashboard(request: Request, db: Session = Depends(get_db)):
    sets = list(db.scalars(select(RuleSet).order_by(RuleSet.valid_from.desc(), RuleSet.id.desc())))
    current = svc.rules_at(db, date.today())
    anns = list(db.scalars(select(Announcement).order_by(Announcement.created_at.desc())))
    log = list(db.scalars(select(AuditLog).order_by(AuditLog.at.desc()).limit(25)))
    return render(request, "dashboard.html", sets=sets, current=current, anns=anns, log=log,
                  reader=bool(settings.anthropic_api_key))


def _form_to_data(form) -> dict:
    data: dict = {}
    for k, _, unit, _ in SCALARS:
        raw = str(form.get(k, "")).replace(",", ".").strip()
        if raw == "":
            raise ValueError(f"Falta o valor: {k}")
        v = float(raw)
        if k in PCT_KEYS:
            v = round(v / 100, 6)
        elif unit != "€":
            v = int(v)
        data[k] = v
    data["per_diem"] = {r: {f: {t: float(str(form.get(f"pd__{r}__{f}__{t}", "0")).replace(",", "."))
                                for t in ("A", "B")} for f in FLEETS} for r in RANKS}
    data["plafonds"] = {g: {kind: {d: [str(form.get(f"pl__{g}__{kind}__{d}__{i}", "")).strip() for i in (0, 1)]
                                   for d in MONTH_DAYS} for kind in ("duty", "block")} for g in GROUPS}
    return data


def _flatten(d, prefix=""):
    out = {}
    for k, v in d.items():
        key = f"{prefix}{k}"
        if isinstance(v, dict):
            out.update(_flatten(v, key + " › "))
        else:
            out[key] = v
    return out


def _diff(old: dict | None, new: dict) -> list[tuple[str, object, object]]:
    if not old:
        return []
    a, b = _flatten(old), _flatten(new)
    fmt = lambda v: ("%g" % v) if isinstance(v, float) else v  # noqa: E731
    return [(k, fmt(a.get(k)), fmt(b.get(k))) for k in sorted(set(a) | set(b)) if a.get(k) != b.get(k)]


@router.get("/rules/{rid}", dependencies=[Depends(require_admin)])
def edit_rules(rid: int, request: Request, db: Session = Depends(get_db)):
    rs = db.get(RuleSet, rid) or _404()
    base = svc.rules_at(db, rs.valid_from)
    base = base if base and base.id != rs.id else None
    return render(request, "ruleset.html", rs=rs, d=rs.data, scalars=SCALARS, pct=PCT_KEYS, ranks=RANKS,
                  fleets=FLEETS, groups=GROUPS, days=MONTH_DAYS, base=base,
                  diff=_diff(base.data if base else None, rs.data))


def _404():
    raise HTTPException(404, "Versão não encontrada")


@router.post("/rules/{rid}", dependencies=[Depends(require_admin)])
async def save_rules(rid: int, request: Request, db: Session = Depends(get_db)):
    form = await request.form()
    check_csrf(request, str(form.get("csrf", "")))
    rs = db.get(RuleSet, rid) or _404()
    try:
        meta = RuleSetMeta(name=str(form.get("name", "")), valid_from=str(form.get("valid_from")),
                           valid_to=str(form.get("valid_to")) or None, source=str(form.get("source", "")),
                           notes=str(form.get("notes", "")))
        svc.update_draft(db, rs, meta, _form_to_data(form))
        db.commit()
        flash(request, "Rascunho guardado.")
    except ValidationError as e:
        db.rollback()
        flash(request, "Erro: " + "; ".join(err["msg"] for err in e.errors()), "bad")
    except ValueError as e:
        db.rollback()
        flash(request, f"Erro: {e}", "bad")
    return back(f"/admin/rules/{rid}")


@router.post("/rules/{rid}/{action}", dependencies=[Depends(require_admin)])
def rules_action(rid: int, action: str, request: Request, csrf: str = Form(""), db: Session = Depends(get_db)):
    check_csrf(request, csrf)
    rs = db.get(RuleSet, rid) or _404()
    try:
        if action == "publish":
            svc.publish(db, rs)
            msg, url = f"Publicado. A app passa a usar estas regras a partir de {rs.valid_from:%d/%m/%Y}.", f"/admin/rules/{rid}"
        elif action == "duplicate":
            new = svc.duplicate(db, rs)
            db.flush()
            msg, url = "Cópia criada como rascunho. Altera o que precisas e publica.", f"/admin/rules/{new.id}"
        elif action == "archive":
            svc.archive(db, rs)
            msg, url = "Versão arquivada — a app deixa de a usar.", "/admin"
        elif action == "delete":
            if rs.status != "draft":
                raise ValueError("Só se podem apagar rascunhos.")
            svc.audit(db, "delete", "rule_set", rs.id, rs.name)
            db.delete(rs)
            msg, url = "Rascunho apagado.", "/admin"
        else:
            raise HTTPException(404)
        db.commit()
        flash(request, msg)
    except (ValueError, ValidationError) as e:
        db.rollback()
        flash(request, f"Erro: {e}", "bad")
        url = f"/admin/rules/{rid}"
    return back(url)


# ---------- anúncios ----------
@router.post("/announcements", dependencies=[Depends(require_admin)])
def add_announcement(request: Request, title: str = Form(...), body: str = Form(""), level: str = Form("info"),
                     csrf: str = Form(""), db: Session = Depends(get_db)):
    check_csrf(request, csrf)
    a = Announcement(title=title.strip()[:160], body=body.strip(), level="warn" if level == "warn" else "info")
    db.add(a)
    db.flush()
    svc.audit(db, "create", "announcement", a.id, a.title)
    db.commit()
    flash(request, "Anúncio publicado na app.")
    return back("/admin")


@router.post("/announcements/{aid}/{action}", dependencies=[Depends(require_admin)])
def announcement_action(aid: int, action: str, request: Request, csrf: str = Form(""), db: Session = Depends(get_db)):
    check_csrf(request, csrf)
    a = db.get(Announcement, aid)
    if not a:
        raise HTTPException(404)
    if action == "toggle":
        a.active = not a.active
        svc.audit(db, "toggle", "announcement", a.id, f"{a.title} → {'ativo' if a.active else 'inativo'}")
    elif action == "delete":
        svc.audit(db, "delete", "announcement", a.id, a.title)
        db.delete(a)
    db.commit()
    return back("/admin")
