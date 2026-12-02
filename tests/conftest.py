import os
import sys
from pathlib import Path

os.environ["DATABASE_URL"] = "sqlite:///./_test.db"
os.environ["ADMIN_PASSWORD"] = "teste-segura-123"
os.environ["SECRET_KEY"] = "x" * 32
os.environ.pop("ANTHROPIC_API_KEY", None)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402


@pytest.fixture()
def client():
    from app.db import Base, engine
    from app.main import app
    from app.routers import admin as admin_router
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    admin_router._login_hits.clear()
    with TestClient(app) as c:
        yield c


def csrf_of(html: str) -> str:
    import re
    return re.search(r'name="csrf" value="([^"]+)"', html).group(1)


@pytest.fixture()
def admin(client):
    tok = csrf_of(client.get("/admin/login").text)
    r = client.post("/admin/login", data={"password": "teste-segura-123", "csrf": tok}, follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/admin"
    return client
