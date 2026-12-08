"""时间轴路由"""
import datetime

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from ..database import get_db
from ..config import settings
from ..dependencies import require_auth, require_role

router = APIRouter(prefix="/api", tags=["timeline"])


def _error(message: str, status_code: int) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status_code)


def _parse_date(value: str) -> datetime.date | None:
    try:
        return datetime.date.fromisoformat(value)
    except (TypeError, ValueError):
        return None


def _validate_payload(body: dict, photo_url_default: str = "") -> tuple[dict | None, JSONResponse | None]:
    event_date = str(body.get("event_date", "")).strip()
    title = str(body.get("title", "")).strip()
    content = str(body.get("content", "")).strip()
    photo_url = str(body.get("photo_url", photo_url_default)).strip()
    icon = str(body.get("icon", "💕")).strip() or "💕"

    if not event_date or not title:
        return None, _error("event_date and title are required", 400)
    if _parse_date(event_date) is None:
        return None, _error("invalid event_date", 400)
    if len(title) > 100:
        return None, _error("title too long (max 100)", 400)
    if len(content) > 10000:
        return None, _error("content too long (max 10000)", 400)
    if len(photo_url) > 500:
        return None, _error("photo_url too long (max 500)", 400)
    if len(icon) > 10:
        return None, _error("icon too long (max 10)", 400)

    return {
        "event_date": event_date,
        "title": title,
        "content": content,
        "photo_url": photo_url,
        "icon": icon,
    }, None


@router.get("/timeline")
def list_timeline(_=Depends(require_auth)):
    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"SELECT id, event_date, title, content, photo_url, icon FROM `{settings.timeline_table}` ORDER BY event_date DESC"
            )
            rows = cursor.fetchall()
    return [
        {
            "id": r[0],
            "event_date": r[1].isoformat() if r[1] else None,
            "title": r[2],
            "content": r[3],
            "photo_url": r[4],
            "icon": r[5] or "💕",
        }
        for r in rows
    ]


@router.post("/timeline")
def create_timeline(body: dict, _=Depends(require_role("admin"))):
    fields, error = _validate_payload(body)
    if error:
        return error

    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"INSERT INTO `{settings.timeline_table}` (event_date, title, content, photo_url, icon) VALUES (%s, %s, %s, %s, %s)",
                (
                    fields["event_date"],
                    fields["title"],
                    fields["content"],
                    fields["photo_url"],
                    fields["icon"],
                ),
            )
            row_id = cursor.lastrowid
        conn.commit()
    return {"ok": True, "id": row_id}


@router.put("/timeline/{id}")
def update_timeline(id: int, body: dict, _=Depends(require_role("admin"))):
    if id <= 0:
        return _error("invalid id", 400)
    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"SELECT photo_url FROM `{settings.timeline_table}` WHERE id = %s",
                (id,),
            )
            row = cursor.fetchone()
            if not row:
                return _error("not found", 404)
            fields, error = _validate_payload(body, photo_url_default=row[0] or "")
            if error:
                return error
            cursor.execute(
                f"""UPDATE `{settings.timeline_table}`
                SET event_date = %s, title = %s, content = %s, photo_url = %s, icon = %s
                WHERE id = %s""",
                (
                    fields["event_date"],
                    fields["title"],
                    fields["content"],
                    fields["photo_url"],
                    fields["icon"],
                    id,
                ),
            )
        conn.commit()
    return {"ok": True, "id": id}


@router.delete("/timeline")
def delete_timeline(id: int, _=Depends(require_role("admin"))):
    if id <= 0:
        return _error("invalid id", 400)
    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"DELETE FROM `{settings.timeline_table}` WHERE id = %s", (id,)
            )
            affected = cursor.rowcount
        conn.commit()
    if not affected:
        return _error("not found", 404)
    return {"ok": True}
