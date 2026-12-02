"""Gera a app a partir de frontend/src (código) e frontend/public (ícones, manifest, service worker).

Saídas:
  frontend/dist-web/      → app estática para o Cloudflare Pages (fala com a API em FOLGA_API_URL)
  app/static/app/         → a mesma app servida pelo próprio servidor (API no mesmo endereço)
  frontend/dist-claude/   → versão para o artefacto no claude.ai (regras incluídas)

Uso:
  python frontend/build.py                                   (local)
  FOLGA_API_URL=https://folgaplus.onrender.com python frontend/build.py   (Cloudflare Pages)
"""
import json
import os
import shutil
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC, PUBLIC, ROOT = HERE / "src", HERE / "public", HERE.parent

s = (SRC / "ui.html").read_text(encoding="utf-8")
for marker, f in (("/*ENGINE*/", "engine.js"), ("/*VERIFY*/", "verify.js"), ("/*RECIBO*/", "recibo.js"), ("/*ESCALA*/", "escala.js")):
    s = s.replace(marker, (SRC / f).read_text(encoding="utf-8"))
s = s.replace("const € = (v)", "const fe = (v)").replace("€(", "fe(")

PWA = (
    '<link rel="manifest" href="manifest.webmanifest">\n<meta name="theme-color" content="#0b1f3a">\n'
    '<link rel="apple-touch-icon" href="apple-touch-icon.png">\n<meta name="apple-mobile-web-app-capable" content="yes">\n'
    '<meta name="apple-mobile-web-app-title" content="Folga+">\n'
    '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">'
)


def write_site(dest: Path, html: str) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "index.html").write_text(html, encoding="utf-8")
    for f in PUBLIC.iterdir():
        shutil.copy2(f, dest / f.name)


# 1) Servidor (mesmo endereço → API relativa)
write_site(ROOT / "app/static/app", s.replace("<!--PWA-->", PWA).replace("<!--CONFIG-->", ""))

# 2) Cloudflare Pages (API noutro endereço, definido por variável de ambiente)
api = os.getenv("FOLGA_API_URL", "").rstrip("/")
web = HERE / "dist-web"
shutil.rmtree(web, ignore_errors=True)
write_site(web, s.replace("<!--PWA-->", PWA).replace("<!--CONFIG-->", '<script src="config.js"></script>'))
(web / "config.js").write_text(f"window.FOLGA_API_URL = {json.dumps(api)};\n", encoding="utf-8")
(web / "_headers").write_text(
    "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n"
    "/index.html\n  Cache-Control: no-cache\n/sw.js\n  Cache-Control: no-cache\n/config.js\n  Cache-Control: no-cache\n",
    encoding="utf-8")

# 3) Artefacto claude.ai
(HERE / "dist-claude").mkdir(exist_ok=True)
(HERE / "dist-claude/index.html").write_text(s.replace("<!--PWA-->", "").replace("<!--CONFIG-->", ""), encoding="utf-8")

print("App gerada.", f"API para o Cloudflare Pages: {api or '(não definida — usa FOLGA_API_URL)'}")
