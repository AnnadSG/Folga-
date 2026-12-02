"""Leitura de recibos com a API da Anthropic (opcional: só funciona com ANTHROPIC_API_KEY).

O ficheiro é enviado à API, lido e descartado: nada é guardado no servidor.
"""
import base64
import json
import re

import httpx

from app.config import settings

PROMPT = """Estás a ler um recibo de vencimento de um piloto da TAP (Portugal), em português.
Extrai TODAS as linhas de abonos e de descontos e os totais. Responde só com JSON, neste formato:
{"month":10,"year":2025,"lines":[{"code":"1001","description":"Vencimento base","period":"09/2025","qty":23,"amount":8368.75,"type":"abono"}],"totals":{"abonos":31234.50,"descontos":12345.67,"liquido":18888.83}}
Regras:
- month/year: mês e ano de processamento do recibo (não o PER. das linhas).
- code: código da rubrica tal como impresso (só dígitos). description: texto da rubrica.
- period: coluna PER./período se existir (formato MM/AAAA), senão null.
- qty: coluna QT/quantidade como número decimal (ex.: 15,48 -> 15.48), ou null se vazia.
- amount: valor da linha como número positivo com ponto decimal e sem separador de milhares (8.368,75 -> 8368.75).
- type: "abono" para abonos/remunerações, "desconto" para descontos (IRS, Segurança Social, seguros, sindicato…).
- Copia os valores exatamente como impressos. Se um valor estiver ilegível usa null — nunca inventes.
- Não incluas linhas de informação fiscal (titulares, dependentes, taxa) nem acumulados anuais.
- Se houver várias imagens, são partes da mesma página de cima para baixo: não dupliques linhas."""

IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
PDF_TYPE = "application/pdf"


class ReaderError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def _block(content_type: str, raw: bytes) -> dict:
    data = base64.b64encode(raw).decode()
    if content_type == PDF_TYPE:
        return {"type": "document", "source": {"type": "base64", "media_type": PDF_TYPE, "data": data}}
    return {"type": "image", "source": {"type": "base64", "media_type": content_type, "data": data}}


def parse_json(text: str) -> dict:
    text = text.strip()
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.S)
    if fence:
        text = fence.group(1)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise ReaderError(422, "Não foi possível ler o recibo com segurança.")
    return json.loads(text[start:end + 1])


def normalise(data: dict) -> dict:
    lines = []
    for l in data.get("lines") or []:
        qty = l.get("qty")
        lines.append({
            "code": re.sub(r"\D", "", str(l.get("code") or "")),
            "description": str(l.get("description") or ""),
            "period": l.get("period") or None,
            "qty": None if qty in (None, "") else float(qty),
            "amount": abs(float(l.get("amount") or 0)),
            "type": "desconto" if l.get("type") == "desconto" else "abono",
        })
    return {"month": data.get("month"), "year": data.get("year"), "lines": lines, "totals": data.get("totals") or {}}


async def read_payslip(files: list[tuple[str, bytes]], client: httpx.AsyncClient | None = None) -> dict:
    if not settings.anthropic_api_key:
        raise ReaderError(503, "A leitura automática de recibos não está ativa neste servidor.")
    content = [_block(ct, raw) for ct, raw in files] + [{"type": "text", "text": PROMPT}]
    payload = {"model": settings.anthropic_model, "max_tokens": 4000, "messages": [{"role": "user", "content": content}]}
    headers = {"x-api-key": settings.anthropic_api_key, "anthropic-version": "2023-06-01", "content-type": "application/json"}
    own = client is None
    client = client or httpx.AsyncClient(timeout=120)
    try:
        r = await client.post("https://api.anthropic.com/v1/messages", json=payload, headers=headers)
    except httpx.HTTPError as e:
        raise ReaderError(502, "O serviço de leitura não respondeu. Tenta novamente.") from e
    finally:
        if own:
            await client.aclose()
    if r.status_code == 429:
        raise ReaderError(429, "Muitos pedidos de leitura. Tenta daqui a pouco.")
    if r.status_code >= 400:
        raise ReaderError(502, "O serviço de leitura devolveu um erro. Tenta novamente.")
    text = "".join(b.get("text", "") for b in r.json().get("content", []) if b.get("type") == "text")
    try:
        return normalise(parse_json(text))
    except (ValueError, TypeError) as e:
        raise ReaderError(422, "Não foi possível ler o recibo com segurança. Tenta uma foto mais nítida.") from e
