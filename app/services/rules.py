from datetime import date, datetime, timezone

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.default_rules import INITIAL_RULESET
from app.models import AuditLog, RuleSet
from app.schemas import RuleData, RuleSetMeta


def audit(db: Session, action: str, entity: str, entity_id: int | None, detail: str = "") -> None:
    db.add(AuditLog(action=action, entity=entity, entity_id=entity_id, detail=detail))


def published(db: Session) -> list[RuleSet]:
    return list(db.scalars(select(RuleSet).where(RuleSet.status == "published").order_by(RuleSet.valid_from)))


def rules_at(db: Session, day: date) -> RuleSet | None:
    """Versão publicada em vigor numa data. Se houver sobreposição, ganha a de início mais recente."""
    stmt = (
        select(RuleSet)
        .where(RuleSet.status == "published", RuleSet.valid_from <= day)
        .where(or_(RuleSet.valid_to.is_(None), RuleSet.valid_to >= day))
        .order_by(RuleSet.valid_from.desc(), RuleSet.published_at.desc())
    )
    return db.scalars(stmt).first()


def create_draft(db: Session, meta: RuleSetMeta, data: dict) -> RuleSet:
    RuleData.model_validate(data)
    rs = RuleSet(status="draft", data=data, **meta.model_dump())
    db.add(rs)
    db.flush()
    audit(db, "create", "rule_set", rs.id, rs.name)
    return rs


def duplicate(db: Session, src: RuleSet) -> RuleSet:
    meta = RuleSetMeta(name=f"{src.name} (cópia)", valid_from=src.valid_from, valid_to=src.valid_to,
                       source=src.source, notes="")
    return create_draft(db, meta, dict(src.data))


def update_draft(db: Session, rs: RuleSet, meta: RuleSetMeta, data: dict) -> RuleSet:
    if rs.status != "draft":
        raise ValueError("Só é possível editar rascunhos. Duplica a versão publicada para a alterar.")
    RuleData.model_validate(data)
    for k, v in meta.model_dump().items():
        setattr(rs, k, v)
    rs.data = data
    audit(db, "update", "rule_set", rs.id, rs.name)
    return rs


def publish(db: Session, rs: RuleSet) -> RuleSet:
    if rs.status != "draft":
        raise ValueError("Esta versão já está publicada.")
    RuleData.model_validate(rs.data)
    rs.status = "published"
    rs.published_at = datetime.now(timezone.utc)
    audit(db, "publish", "rule_set", rs.id, f"{rs.name} · em vigor desde {rs.valid_from}")
    return rs


def archive(db: Session, rs: RuleSet) -> RuleSet:
    rs.status = "archived"
    audit(db, "archive", "rule_set", rs.id, rs.name)
    return rs


def seed(db: Session) -> None:
    """Cria a versão inicial se a base de dados estiver vazia."""
    if db.scalar(select(RuleSet.id).limit(1)) is not None:
        return
    d = INITIAL_RULESET
    rs = create_draft(db, RuleSetMeta(name=d["name"], valid_from=d["valid_from"], valid_to=d["valid_to"],
                                      source=d["source"], notes=d["notes"]), d["data"])
    publish(db, rs)
    db.commit()
