import time
from collections import defaultdict, deque

from fastapi import APIRouter, File, HTTPException, Request, UploadFile

from app.config import settings
from app.services.payslip_reader import IMAGE_TYPES, PDF_TYPE, ReaderError, read_payslip

router = APIRouter(prefix="/api/v1/payslip", tags=["recibos"])

MAX_FILES = 3
MAX_BYTES = 10 * 1024 * 1024
_hits: dict[str, deque] = defaultdict(deque)


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "?")


def _rate_limit(ip: str) -> None:
    now = time.monotonic()
    q = _hits[ip]
    while q and now - q[0] > 3600:
        q.popleft()
    if len(q) >= settings.payslip_reads_per_hour:
        raise HTTPException(429, "Atingiste o limite de leituras por hora. Tenta mais tarde.")
    q.append(now)


@router.post("/read")
async def read(request: Request, files: list[UploadFile] = File(...)):
    """Lê um recibo (fotos ou PDF) e devolve as linhas. O ficheiro não é guardado."""
    if not settings.anthropic_api_key:
        raise HTTPException(503, "A leitura automática de recibos não está ativa neste servidor.")
    if not files or len(files) > MAX_FILES:
        raise HTTPException(400, f"Envia entre 1 e {MAX_FILES} ficheiros.")
    parts = []
    for f in files:
        ct = (f.content_type or "").lower()
        if ct not in IMAGE_TYPES and ct != PDF_TYPE:
            raise HTTPException(415, "Formato não suportado. Usa JPEG, PNG, WebP ou PDF.")
        raw = await f.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise HTTPException(413, "Ficheiro demasiado grande (máx. 10 MB).")
        parts.append((ct, raw))
    _rate_limit(_client_ip(request))
    try:
        return await read_payslip(parts)
    except ReaderError as e:
        raise HTTPException(e.status, e.message) from e
