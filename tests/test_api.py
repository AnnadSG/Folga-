from datetime import date

from tests.conftest import csrf_of


def test_seed_e_regras_publicas(client):
    r = client.get("/api/v1/rules")
    assert r.status_code == 200
    sets = r.json()["rulesets"]
    assert len(sets) == 1
    d = sets[0]["data"]
    assert d["folga_hora_pct"] == 0.05 and d["folga_dia_pct"] == 0.10 and d["max_folgas_ano"] == 8
    assert d["per_diem"]["CTE"]["WB"] == {"A": 300, "B": 180}
    assert d["plafonds"]["WB"]["block"]["31"] == ["67:10", "82:40"]


def test_regras_por_data(client):
    assert client.get("/api/v1/rules/at", params={"day": "2026-11-19"}).status_code == 200
    assert client.get("/api/v1/rules/at", params={"day": "2023-06-01"}).status_code == 404


def test_app_e_saude(client):
    assert client.get("/healthz").json() == {"ok": True}
    r = client.get("/")
    assert r.status_code == 200 and "Folga+" in r.text


def test_admin_protegido(client):
    r = client.get("/admin", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/admin/login"


def test_login_errado(client):
    tok = csrf_of(client.get("/admin/login").text)
    client.post("/admin/login", data={"password": "errada", "csrf": tok})
    assert client.get("/admin", follow_redirects=False).status_code == 303


def test_csrf_obrigatorio(admin):
    r = admin.post("/admin/rules/1/duplicate", data={"csrf": "falso"})
    assert r.status_code == 400


def _form_from(admin, rid):
    """Lê o formulário de edição tal como o browser o enviaria."""
    import re
    html = admin.get(f"/admin/rules/{rid}").text
    form = dict(re.findall(r'<input class="n"[^>]*name="([^"]+)"[^>]*value="([^"]*)"', html))
    form.update(name=re.search(r'name="name" value="([^"]*)"', html).group(1),
                valid_from=re.search(r'name="valid_from" value="([^"]*)"', html).group(1),
                valid_to="", source="AE 2027", notes="teste", csrf=csrf_of(html))
    return form


def test_fluxo_nova_versao(admin):
    # Duplicar a versão publicada
    tok = csrf_of(admin.get("/admin/rules/1").text)
    r = admin.post("/admin/rules/1/duplicate", data={"csrf": tok}, follow_redirects=False)
    assert r.headers["location"] == "/admin/rules/2"
    # Versão publicada não se edita
    f1 = _form_from(admin, 1)
    admin.post("/admin/rules/1", data=f1)
    # Editar o rascunho: novo per diem e vigência a partir de 2027
    f = _form_from(admin, 2)
    f.update({"pd__CTE__WB__A": "320", "folga_hora_pct": "5,5", "valid_from": "2027-01-01", "name": "AE 2027"})
    admin.post("/admin/rules/2", data=f)
    # Ainda não publicado → a API só tem a versão 1
    assert len(admin.get("/api/v1/rules").json()["rulesets"]) == 1
    html = admin.get("/admin/rules/2").text
    assert "Diferenças" in html and "320" in html
    admin.post("/admin/rules/2/publish", data={"csrf": csrf_of(html)})
    sets = admin.get("/api/v1/rules").json()["rulesets"]
    assert [s["name"] for s in sets] == ["AE TAP/SPAC — RRRGS 13.ª-B (2024)", "AE 2027"]
    at27 = admin.get("/api/v1/rules/at", params={"day": "2027-03-01"}).json()
    assert at27["data"]["per_diem"]["CTE"]["WB"]["A"] == 320 and abs(at27["data"]["folga_hora_pct"] - 0.055) < 1e-9
    at26 = admin.get("/api/v1/rules/at", params={"day": "2026-12-31"}).json()
    assert at26["data"]["per_diem"]["CTE"]["WB"]["A"] == 300
    # versão 1 ficou intacta
    assert admin.get("/api/v1/rules").json()["rulesets"][0]["data"]["folga_hora_pct"] == 0.05


def test_validacao_rejeita_plafond_invalido(admin):
    tok = csrf_of(admin.get("/admin/rules/1").text)
    admin.post("/admin/rules/1/duplicate", data={"csrf": tok})
    f = _form_from(admin, 2)
    f["pl__WB__block__30__0"] = "90:00"  # L1 > L2
    admin.post("/admin/rules/2", data=f)
    html = admin.get("/admin/rules/2").text
    assert 'value="65:00"' in html  # não gravou


def test_anuncios(admin):
    tok = csrf_of(admin.get("/admin").text)
    admin.post("/admin/announcements", data={"title": "Novas tabelas", "body": "x", "level": "warn", "csrf": tok})
    a = admin.get("/api/v1/announcements").json()
    assert a[0]["title"] == "Novas tabelas" and a[0]["level"] == "warn"
    admin.post(f"/admin/announcements/{a[0]['id']}/toggle", data={"csrf": tok})
    assert admin.get("/api/v1/announcements").json() == []


def test_leitura_recibo_desligada(client):
    r = client.post("/api/v1/payslip/read", files={"files": ("r.jpg", b"123", "image/jpeg")})
    assert r.status_code == 503


def test_cors_para_a_app_no_cloudflare(monkeypatch):
    """Com ALLOWED_ORIGINS, a app noutro endereço pode ler a API pública."""
    import importlib
    import os
    from pathlib import Path

    from fastapi.testclient import TestClient
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://folgaplus.pages.dev")
    import app.config, app.main  # noqa: E401
    importlib.reload(app.config)
    importlib.reload(app.main)
    try:
        from app.db import Base, engine
        Base.metadata.create_all(engine)
        with TestClient(app.main.app) as c:
            r = c.get("/api/v1/rules", headers={"Origin": "https://folgaplus.pages.dev"})
            assert r.headers.get("access-control-allow-origin") == "https://folgaplus.pages.dev"
            r = c.get("/api/v1/rules", headers={"Origin": "https://outro-site.com"})
            assert "access-control-allow-origin" not in r.headers
    finally:
        monkeypatch.delenv("ALLOWED_ORIGINS")
        importlib.reload(app.config)
        importlib.reload(app.main)
