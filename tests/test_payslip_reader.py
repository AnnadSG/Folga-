import asyncio
import json

import httpx

from app.services import payslip_reader as pr


def test_parse_e_normaliza():
    txt = 'Aqui está:\n```json\n{"month":10,"year":2025,"lines":[{"code":"2182 ","description":"Venc. horário folgas","qty":"9.78","amount":-4092.32,"type":"abono"}],"totals":{}}\n```'
    out = pr.normalise(pr.parse_json(txt))
    assert out["lines"][0] == {"code": "2182", "description": "Venc. horário folgas", "period": None,
                               "qty": 9.78, "amount": 4092.32, "type": "abono"}


def test_chamada_api(monkeypatch):
    monkeypatch.setattr(pr, "settings", type("S", (), {"anthropic_api_key": "k", "anthropic_model": "m"})())
    seen = {}

    def handler(req: httpx.Request):
        seen["body"] = json.loads(req.content)
        seen["key"] = req.headers["x-api-key"]
        return httpx.Response(200, json={"content": [{"type": "text", "text": '{"month":8,"year":2026,"lines":[],"totals":{}}'}]})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
            return await pr.read_payslip([("application/pdf", b"%PDF-1.4")], client=c)

    out = asyncio.run(run())
    assert out["month"] == 8 and seen["key"] == "k"
    assert seen["body"]["messages"][0]["content"][0]["type"] == "document"
