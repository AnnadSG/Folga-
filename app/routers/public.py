"""API pública lida pela app (sem dados pessoais)."""
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.db import get_db
from app.models import Announcement, RuleSet
from app.schemas import RuleData
from app.services import rules as svc

router = APIRouter(prefix="/api/v1", tags=["público"])


def _out(rs: RuleSet) -> dict:
    return {
        "id": rs.id,
        "name": rs.name,
        "valid_from": rs.valid_from.isoformat(),
        "valid_to": rs.valid_to.isoformat() if rs.valid_to else None,
        "source": rs.source,
        "published_at": rs.published_at.isoformat() if rs.published_at else None,
        "data": RuleData.model_validate(rs.data).model_dump(),
    }


@router.get("/rules")
def all_rules(response: Response, db: Session = Depends(get_db)):
    """Todas as versões publicadas. A app escolhe a versão certa para a data de cada simulação."""
    response.headers["Cache-Control"] = "public, max-age=300"
    return {"generated_at": datetime.now(timezone.utc).isoformat(), "rulesets": [_out(r) for r in svc.published(db)]}


@router.get("/rules/at")
def rules_for_date(day: date, db: Session = Depends(get_db)):
    rs = svc.rules_at(db, day)
    if not rs:
        raise HTTPException(404, "Não há regras publicadas para essa data.")
    return _out(rs)


@router.get("/announcements")
def announcements(response: Response, db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "public, max-age=300"
    items = db.scalars(select(Announcement).where(Announcement.active.is_(True)).order_by(Announcement.created_at.desc()))
    return [{"id": a.id, "title": a.title, "body": a.body, "level": a.level, "created_at": a.created_at.isoformat()} for a in items]


@router.get("/status")
def status():
    return {"ok": True, "payslip_reader": bool(settings.anthropic_api_key)}
