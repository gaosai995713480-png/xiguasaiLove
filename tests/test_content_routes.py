"""私密内容接口的鉴权、状态码与输入校验回归测试。"""
import datetime
import time
from contextlib import contextmanager
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.config import settings
from backend.dependencies import (
    SESSION_COOKIE_NAME,
    UserInfo,
    _cache_session,
    _session_expiries,
    _sessions,
    _sessions_lock,
)
from backend.main import app
from backend.routers import capsule as capsule_router
from backend.routers import timeline as timeline_router


client = TestClient(app)


def login_as(role: str = "visitor") -> str:
    token = f"content-{uuid4().hex}"
    _cache_session(
        token,
        UserInfo(username=f"{role}_content", role=role),
        time.time() + 3600,
    )
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return token


def setup_function():
    client.cookies.clear()
    with _sessions_lock:
        _sessions.clear()
        _session_expiries.clear()


def test_health_endpoint_checks_application_and_database():
    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok"}


def test_health_endpoint_returns_503_when_database_is_unavailable(monkeypatch):
    @contextmanager
    def broken_db():
        raise RuntimeError("database unavailable")
        yield

    monkeypatch.setattr("backend.main.get_db", broken_db)

    response = client.get("/api/health")

    assert response.status_code == 503
    assert response.json() == {"status": "error", "database": "unavailable"}


@pytest.mark.parametrize(
    "path",
    [
        "/api/timeline",
        "/api/mood",
        "/api/wishes",
        "/api/capsules",
        "/api/map",
        "/danmu",
        "/photos.json",
        "/api/day/2026-01-01",
        "/api/recipes",
        "/api/music",
        "/api/jukebox",
        "/api/weather",
        "/api/weather/district",
        "/api/weather/locate",
        "/api/express/query?num=1&com=shunfeng",
        "/api/express/detect?num=1",
        "/api/express/companies",
        "/api/ai/status",
        "/api/tripstar/history",
        "/api/tripstar/map/config",
        "/api/tripstar/xhs/status",
    ],
)
def test_private_content_lists_require_authentication(path):
    assert client.get(path).status_code == 401


def test_tripstar_plan_requires_authentication():
    assert client.post(
        "/api/tripstar/plan",
        json={
            "city": "西安",
            "start_date": "2026-06-01",
            "end_date": "2026-06-02",
            "travel_days": 2,
        },
    ).status_code == 401


def test_visitor_still_cannot_use_admin_only_content_writes():
    login_as("visitor")

    assert client.post(
        "/api/timeline",
        json={"event_date": "2026-01-01", "title": "x"},
    ).status_code == 403
    assert client.post(
        "/api/mood",
        json={"mood_date": "2026-01-01", "level": 3},
    ).status_code == 403
    assert client.post(
        "/api/capsules",
        json={"content": "x", "open_date": "2026-01-01"},
    ).status_code == 403
    assert client.post(
        "/api/music",
        json={"netease_id": "1", "title": "x", "artist": "y"},
    ).status_code == 403
    assert client.delete("/api/music?id=1").status_code == 403
    assert client.put(
        "/api/timeline/1",
        json={"event_date": "2026-01-01", "title": "x"},
    ).status_code == 403
    assert client.put("/api/wishes/1", json={"content": "x"}).status_code == 403
    assert client.post("/api/wishes/1/achieve", json={"achieved": True}).status_code == 403
    assert client.delete("/api/wishes/1").status_code == 403
    assert client.put(
        "/api/capsules/1",
        json={"content": "x", "open_date": "2026-01-01"},
    ).status_code == 403
    assert client.delete("/api/capsules/1").status_code == 403
    assert client.delete("/api/mood?mood_date=2026-01-01").status_code == 403
    assert client.delete("/danmu?id=1").status_code == 403


def test_admin_can_reach_shared_music_playlist_validation():
    login_as("admin")

    assert client.post("/api/music", json={}).status_code == 400
    assert client.delete("/api/music?id=0").status_code == 400


def test_admin_lifecycle_validation_returns_real_400():
    login_as("admin")

    assert client.put(
        "/api/timeline/0",
        json={"event_date": "2026-01-01", "title": "x"},
    ).status_code == 400
    assert client.put("/api/wishes/0", json={"content": "x"}).status_code == 400
    assert client.post("/api/wishes/0/achieve", json={"achieved": True}).status_code == 400
    assert client.put(
        "/api/capsules/0",
        json={"content": "x", "open_date": "2026-01-01"},
    ).status_code == 400
    assert client.delete("/api/mood?mood_date=not-a-date").status_code == 400
    assert client.delete("/danmu?id=0").status_code == 400


def test_wish_validation_returns_real_400():
    login_as("visitor")

    empty = client.post("/api/wishes", json={"content": ""})
    bad_coordinates = client.post(
        "/api/wishes",
        json={"content": "x", "x": "not-a-number", "y": 0.5},
    )
    out_of_range = client.post(
        "/api/wishes",
        json={"content": "x", "x": 1.1, "y": 0.5},
    )

    assert empty.status_code == 400
    assert empty.json() == {"error": "content required"}
    assert bad_coordinates.status_code == 400
    assert out_of_range.status_code == 400


def test_timeline_validation_returns_real_400():
    login_as("admin")

    empty = client.post("/api/timeline", json={"event_date": "", "title": ""})
    bad_date = client.post(
        "/api/timeline",
        json={"event_date": "2026-13-40", "title": "x"},
    )
    long_title = client.post(
        "/api/timeline",
        json={"event_date": "2026-01-01", "title": "x" * 101},
    )

    assert empty.status_code == 400
    assert bad_date.status_code == 400
    assert long_title.status_code == 400


def test_mood_validation_returns_real_400():
    login_as("admin")

    bad_date = client.post(
        "/api/mood",
        json={"mood_date": "not-a-date", "note": "", "level": 3},
    )
    long_note = client.post(
        "/api/mood",
        json={"mood_date": "2026-01-01", "note": "x" * 201, "level": 3},
    )
    bad_level = client.post(
        "/api/mood",
        json={"mood_date": "2026-01-01", "note": "", "level": "bad"},
    )

    assert bad_date.status_code == 400
    assert long_note.status_code == 400
    assert bad_level.status_code == 400


def test_capsule_and_danmu_validation_returns_real_status():
    login_as("admin")
    capsule_empty = client.post(
        "/api/capsules",
        json={"content": "", "open_date": ""},
    )
    capsule_bad_id = client.post("/api/capsules/open", json={"id": 0})
    login_as("visitor")
    danmu_empty = client.post("/danmu", json={"text": ""})

    assert capsule_empty.status_code == 400
    assert capsule_bad_id.status_code == 400
    assert danmu_empty.status_code == 400


class EmptyCursor:
    rowcount = 0

    def execute(self, sql, params=None):
        return None

    def fetchone(self):
        return None

    def fetchall(self):
        return []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


class EmptyConnection:
    def cursor(self):
        return EmptyCursor()

    def commit(self):
        pass


@contextmanager
def empty_db():
    yield EmptyConnection()


def test_not_found_errors_use_404(monkeypatch):
    login_as("admin")
    monkeypatch.setattr(timeline_router, "get_db", lambda: empty_db())
    monkeypatch.setattr(capsule_router, "get_db", lambda: empty_db())

    timeline_delete = client.delete("/api/timeline?id=99")
    capsule_open = client.post("/api/capsules/open", json={"id": 99})

    assert timeline_delete.status_code == 404
    assert capsule_open.status_code == 404


class FutureCapsuleCursor(EmptyCursor):
    def fetchone(self):
        return (1, "future", datetime.date.today() + datetime.timedelta(days=1), 0)


class FutureCapsuleConnection(EmptyConnection):
    def cursor(self):
        return FutureCapsuleCursor()


@contextmanager
def future_capsule_db():
    yield FutureCapsuleConnection()


def test_future_capsule_returns_real_403(monkeypatch):
    login_as("visitor")
    monkeypatch.setattr(capsule_router, "get_db", lambda: future_capsule_db())

    response = client.post("/api/capsules/open", json={"id": 1})

    assert response.status_code == 403
    assert response.json()["can_open"] is False


class RecordingCursor(EmptyCursor):
    def __init__(self, *, fetchone=None, rowcount=1):
        self.executed = []
        self._fetchone = fetchone
        self.rowcount = rowcount

    def execute(self, sql, params=None):
        self.executed.append((" ".join(str(sql).split()), params))
        return None

    def fetchone(self):
        return self._fetchone


class RecordingConnection(EmptyConnection):
    def __init__(self, cursor):
        self.cursor_obj = cursor
        self.committed = False

    def cursor(self):
        return self.cursor_obj

    def commit(self):
        self.committed = True


@contextmanager
def recording_db(cursor):
    yield RecordingConnection(cursor)


def test_timeline_update_preserves_existing_photo_url(monkeypatch):
    login_as("admin")
    cursor = RecordingCursor(fetchone=("photos/old.jpg",))
    monkeypatch.setattr(timeline_router, "get_db", lambda: recording_db(cursor))

    response = client.put(
        "/api/timeline/7",
        json={
            "event_date": "2026-01-02",
            "title": "更新标题",
            "content": "更新内容",
            "icon": "💫",
        },
    )

    assert response.status_code == 200
    update_sql, update_params = next(
        (sql, params) for sql, params in cursor.executed
        if sql.startswith("UPDATE")
    )
    assert "photo_url = %s" in update_sql
    assert update_params[3] == "photos/old.jpg"


class OpenedCapsuleCursor(EmptyCursor):
    rowcount = 1

    def __init__(self):
        self._fetchone = (1,)

    def execute(self, sql, params=None):
        return None

    def fetchone(self):
        return self._fetchone


def test_capsule_update_rejects_opened_capsule(monkeypatch):
    login_as("admin")
    monkeypatch.setattr(
        capsule_router,
        "get_db",
        lambda: recording_db(OpenedCapsuleCursor()),
    )

    response = client.put(
        "/api/capsules/3",
        json={"content": "修改", "open_date": "2026-08-01"},
    )

    assert response.status_code == 409
    assert response.json() == {"error": "已开启的胶囊不能编辑"}


class CapsuleAdminListCursor(EmptyCursor):
    def execute(self, sql, params=None):
        return None

    def fetchall(self):
        return [
            (
                1,
                "未来胶囊内容",
                datetime.date.today() + datetime.timedelta(days=30),
                0,
                datetime.datetime(2026, 1, 1, 12, 0, 0),
            )
        ]


def test_capsule_admin_list_exposes_future_content(monkeypatch):
    login_as("admin")
    monkeypatch.setattr(
        capsule_router,
        "get_db",
        lambda: recording_db(CapsuleAdminListCursor()),
    )

    response = client.get("/api/capsules")

    assert response.status_code == 200
    assert response.json()[0]["content"] == "未来胶囊内容"


class WishAchieveCursor(EmptyCursor):
    rowcount = 1

    def __init__(self):
        self.executed = []
        self._fetchone = (9,)

    def execute(self, sql, params=None):
        self.executed.append((" ".join(str(sql).split()), params))

    def fetchone(self):
        return self._fetchone


def test_wish_achieve_updates_state(monkeypatch):
    login_as("admin")
    cursor = WishAchieveCursor()
    monkeypatch.setattr("backend.routers.wish.get_db", lambda: recording_db(cursor))

    response = client.post("/api/wishes/9/achieve", json={"achieved": True})

    assert response.status_code == 200
    assert response.json()["is_achieved"] is True
    update_sql, update_params = cursor.executed[-1]
    assert "is_achieved = %s" in update_sql
    assert update_params == (1, 1, 9)


class DanmuDeleteCursor(EmptyCursor):
    rowcount = 1

    def __init__(self):
        self.executed = []
        self._fetchone = (7,)

    def execute(self, sql, params=None):
        normalized = " ".join(str(sql).split())
        self.executed.append(normalized)
        if normalized.startswith(f"SELECT id FROM `{settings.danmu_table}`"):
            self._fetchone = (7,)
        elif normalized.startswith("DELETE FROM"):
            self.rowcount = 1

    def fetchone(self):
        return self._fetchone


def test_danmu_delete_removes_likes_before_parent(monkeypatch):
    from backend.routers import danmu as danmu_router

    login_as("admin")
    cursor = DanmuDeleteCursor()
    monkeypatch.setattr(danmu_router, "get_db", lambda: recording_db(cursor))

    response = client.delete("/danmu?id=7")

    assert response.status_code == 200
    like_delete = next(
        index for index, sql in enumerate(cursor.executed)
        if sql.startswith(f"DELETE FROM `{settings.danmu_table}_likes`")
    )
    parent_delete = next(
        index for index, sql in enumerate(cursor.executed)
        if sql.startswith(f"DELETE FROM `{settings.danmu_table}`")
    )
    assert like_delete < parent_delete
