"""时间胶囊路由"""
import datetime

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from ..database import get_db
from ..config import settings
from ..dependencies import get_current_user, require_auth, require_role

router = APIRouter(prefix="/api", tags=["capsule"])


def _error(message: str, status_code: int) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status_code)


def _parse_date(value: str) -> datetime.date | None:
    try:
        return datetime.date.fromisoformat(value)
    except (TypeError, ValueError):
        return None


@router.get("/capsules")
def list_capsules(request: Request, _=Depends(require_auth)):
    today = datetime.date.today()
    user = get_current_user(request)
    is_admin = bool(user and user.role == "admin")
    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"SELECT id, content, open_date, is_opened, created_at FROM `{settings.capsule_table}` ORDER BY open_date ASC"
            )
            rows = cursor.fetchall()
    items = []
    for r in rows:
        open_date = r[2]
        is_opened = bool(r[3])
        can_open = open_date <= today if open_date else False
        items.append({
            "id": r[0],
            "content": r[1] if (is_admin or is_opened or can_open) else None,
            "open_date": open_date.isoformat() if open_date else None,
            "is_opened": is_opened,
            "can_open": can_open,
            "created_at": r[4].isoformat() if r[4] else None,
        })
    return items


@router.post("/capsules")
def create_capsule(body: dict, _=Depends(require_role("admin"))):
    content = str(body.get("content", "")).strip()
    open_date = str(body.get("open_date", "")).strip()
    if not content or not open_date:
        return _error("content and open_date are required", 400)
    if len(content) > 10000:
        return _error("content too long (max 10000)", 400)
    if _parse_date(open_date) is None:
        return _error("invalid open_date", 400)

    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"INSERT INTO `{settings.capsule_table}` (content, open_date) VALUES (%s, %s)",
                (content, open_date),
            )
            row_id = cursor.lastrowid
        conn.commit()
    return {"ok": True, "id": row_id}


@router.put("/capsules/{id}")
def update_capsule(id: int, body: dict, _=Depends(require_role("admin"))):
    if id <= 0:
        return _error("invalid id", 400)
    content = str(body.get("content", "")).strip()
    open_date = str(body.get("open_date", "")).strip()
    if not content or not open_date:
        return _error("content and open_date are required", 400)
    if len(content) > 10000:
        return _error("content too long (max 10000)", 400)
    if _parse_date(open_date) is None:
        return _error("invalid open_date", 400)

    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"SELECT is_opened FROM `{settings.capsule_table}` WHERE id = %s",
                (id,),
            )
            row = cursor.fetchone()
            if not row:
                return _error("not found", 404)
            if row[0]:
                return _error("已开启的胶囊不能编辑", 409)
            cursor.execute(
                f"UPDATE `{settings.capsule_table}` SET content = %s, open_date = %s WHERE id = %s",
                (content, open_date, id),
            )
        conn.commit()
    return {"ok": True, "id": id}


@router.delete("/capsules/{id}")
def delete_capsule(id: int, _=Depends(require_role("admin"))):
    if id <= 0:
        return _error("invalid id", 400)
    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"DELETE FROM `{settings.capsule_table}` WHERE id = %s",
                (id,),
            )
            affected = cursor.rowcount
        conn.commit()
    if not affected:
        return _error("not found", 404)
    return {"ok": True}


@router.post("/capsules/open")
def open_capsule(body: dict, _=Depends(require_auth)):
    try:
        capsule_id = int(body.get("id", 0))
    except (ValueError, TypeError):
        capsule_id = 0
    if capsule_id <= 0:
        return _error("invalid id", 400)

    today = datetime.date.today()
    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"SELECT id, content, open_date, is_opened FROM `{settings.capsule_table}` WHERE id = %s",
                (capsule_id,),
            )
            row = cursor.fetchone()
            if not row:
                return _error("not found", 404)
            open_date = row[2]
            if not open_date or open_date > today:
                return JSONResponse(
                    {"error": "还没到开启日期哦", "can_open": False},
                    status_code=403,
                )
            if not row[3]:
                cursor.execute(
                    f"UPDATE `{settings.capsule_table}` SET is_opened = 1 WHERE id = %s",
                    (capsule_id,),
                )
                conn.commit()
    return {
        "ok": True,
        "id": row[0],
        "content": row[1],
        "open_date": open_date.isoformat(),
        "is_opened": True,
    }
