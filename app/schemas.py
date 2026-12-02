"""Formato das regras. Validado sempre que se grava uma versão no painel."""
import re
from datetime import date

from pydantic import BaseModel, Field, field_validator, model_validator

HHMM = re.compile(r"^\d{1,3}:[0-5]\d$")
RANKS = ("CTE", "OP")
FLEETS = ("WB", "NB-LC", "NB-MC")
GROUPS = ("NB", "WB")
MONTH_DAYS = ("28", "29", "30", "31")


class PerDiem(BaseModel):
    A: float = Field(ge=0, le=5000)
    B: float = Field(ge=0, le=5000)


class RuleData(BaseModel):
    # Percentagens sobre o VB (vencimento de categoria)
    folga_hora_pct: float = Field(ge=0, le=1, description="13.ª-B n.º1: por hora de duty em folga")
    folga_dia_pct: float = Field(ge=0, le=1, description="13.ª-B n.º2 b): por folga disponibilizada")
    ferias_cedidas_pct: float = Field(ge=0, le=1, description="13.ª-B n.º3 c): por dia de férias cedido")
    limite1_pct: float = Field(ge=0, le=1, description="Cl. 2.ª: acima do Limite 1 (por hora)")
    limite2_pct: float = Field(ge=0, le=1, description="Cl. 2.ª: acima do Limite 2 (por hora)")
    senioridade_pct: float = Field(ge=0, le=1, description="VS: por ano de senioridade")
    # Limites
    max_folgas_ano: int = Field(ge=0, le=365)
    max_convites_trimestre: int = Field(ge=0, le=90)
    max_ferias_cedidas_ano: int = Field(ge=0, le=30)
    # Valores fixos
    feriado_valor: float = Field(ge=0, le=10000)
    per_diem: dict[str, dict[str, PerDiem]]
    # plafonds[grupo][duty|block][dias do mês] = ["L1", "L2"] em hh:mm
    plafonds: dict[str, dict[str, dict[str, list[str]]]]

    @field_validator("per_diem")
    @classmethod
    def _pd(cls, v):
        for r in RANKS:
            if r not in v:
                raise ValueError(f"per_diem: falta a função {r}")
            for f in FLEETS:
                if f not in v[r]:
                    raise ValueError(f"per_diem: falta {r}/{f}")
        return v

    @field_validator("plafonds")
    @classmethod
    def _pl(cls, v):
        for g in GROUPS:
            for kind in ("duty", "block"):
                tab = v.get(g, {}).get(kind)
                if not tab:
                    raise ValueError(f"plafonds: falta {g}/{kind}")
                for d in MONTH_DAYS:
                    pair = tab.get(d)
                    if not pair or len(pair) != 2 or not all(HHMM.match(x) for x in pair):
                        raise ValueError(f"plafonds {g}/{kind}/{d} dias: usa dois valores hh:mm")
                    if _min(pair[0]) >= _min(pair[1]):
                        raise ValueError(f"plafonds {g}/{kind}/{d} dias: o Limite 1 tem de ser menor que o Limite 2")
        return v


def _min(s: str) -> int:
    h, m = s.split(":")
    return int(h) * 60 + int(m)


class RuleSetMeta(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    valid_from: date
    valid_to: date | None = None
    source: str = ""
    notes: str = ""

    @model_validator(mode="after")
    def _dates(self):
        if self.valid_to and self.valid_to < self.valid_from:
            raise ValueError("A data de fim tem de ser depois da data de início")
        return self


class RuleSetOut(BaseModel):
    id: int
    name: str
    valid_from: date
    valid_to: date | None
    source: str
    data: RuleData
