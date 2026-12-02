"""Regras iniciais: RRRGS do ROV (revisão 30 OCT 23), regime da 13.ª-B em vigor desde 01/01/2024.

Validadas ao cêntimo contra recibos reais (CTE A330 LIS, 2025–2026).
"""
from datetime import date

INITIAL_RULESET = {
    "name": "AE TAP/SPAC — RRRGS 13.ª-B (2024)",
    "valid_from": date(2024, 1, 1),
    "valid_to": None,
    "source": (
        "ROV 03-02-04 (30 OCT 23): RRRGS cl. 2.ª tabela 3.1 (plafonds), cl. 9.ª e anexo 3 tabela A-3.2 "
        "(per diem), cl. 13.ª-B (folgas e férias cedidas). Feriado: valor observado nos recibos (rubrica 2419)."
    ),
    "notes": "Versão inicial criada automaticamente.",
    "data": {
        "folga_hora_pct": 0.05,
        "folga_dia_pct": 0.10,
        "ferias_cedidas_pct": 0.25,
        "limite1_pct": 0.03,
        "limite2_pct": 0.06,
        "senioridade_pct": 0.015,
        "max_folgas_ano": 8,
        "max_convites_trimestre": 2,
        "max_ferias_cedidas_ano": 4,
        "feriado_valor": 425.0,
        "per_diem": {
            "CTE": {"WB": {"A": 300, "B": 180}, "NB-LC": {"A": 300, "B": 180}, "NB-MC": {"A": 270, "B": 180}},
            "OP": {"WB": {"A": 225, "B": 135}, "NB-LC": {"A": 225, "B": 135}, "NB-MC": {"A": 202.5, "B": 135}},
        },
        "plafonds": {
            "NB": {
                "duty": {"28": ["89:40", "112:00"], "29": ["92:50", "116:00"], "30": ["96:00", "120:00"], "31": ["99:10", "124:00"]},
                "block": {"28": ["56:00", "70:00"], "29": ["58:00", "72:30"], "30": ["60:00", "75:00"], "31": ["62:00", "77:30"]},
            },
            "WB": {
                "duty": {"28": ["97:00", "119:30"], "29": ["100:30", "123:45"], "30": ["104:00", "128:00"], "31": ["107:30", "132:15"]},
                "block": {"28": ["60:40", "74:40"], "29": ["62:50", "77:20"], "30": ["65:00", "80:00"], "31": ["67:10", "82:40"]},
            },
        },
    },
}
