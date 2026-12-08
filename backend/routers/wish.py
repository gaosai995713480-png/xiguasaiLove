"""星空许愿路由"""
import math

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from ..database import get_db
from ..config import settings
from ..dependencies import require_auth, require_role

router = APIRouter(prefix="/api", tags=["wish"])


def _error(message: str, status_code: int) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status_code)


@router.get("/wishes")
def list_wishes(_=Depends(require_auth)):
    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"SELECT id, content, x, y, color, created_at, is_achieved, achieved_at "
                f"FROM `{settings.wish_table}` ORDER BY created_at DESC"
            )
            rows = cursor.fetchall()
    return [
        {
            "id": r[0], "content": r[1], "x": r[2], "y": r[3],
            "color": r[4], "created_at": r[5].isoformat() if r[5] else None,
            "is_achieved": bool(r[6]),
            "achieved_at": r[7].isoformat() if r[7] else None,
        }
        for r in rows
    ]


@router.post("/wishes")
def create_wish(body: dict, _=Depends(require_auth)):
    content = str(body.get("content", "")).strip()
    color = str(body.get("color", "#ffd700")).strip()
    if not content:
        return _error("content required", 400)
    if len(content) > 200:
        return _error("content too long (max 200)", 400)
    try:
        x = float(body.get("x", 0.5))
        y = float(body.get("y", 0.5))
    except (TypeError, ValueError):
        return _error("invalid coordinates", 400)
    if not math.isfinite(x) or not math.isfinite(y) or not (0 <= x <= 1) or not (0 <= y <= 1):
        return _error("coordinates must be between 0 and 1", 400)
    if len(color) > 20:
        return _error("color too long (max 20)", 400)

    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"INSERT INTO `{settings.wish_table}` (content, x, y, color) VALUES (%s, %s, %s, %s)",
                (content, x, y, color),
            )
            row_id = cursor.lastrowid
        conn.commit()
    return {"ok": True, "id": row_id, "is_achieved": False, "achieved_at": None}


@router.put("/wishes/{id}")
def update_wish(id: int, body: dict, _=Depends(require_role("admin"))):
    if id <= 0:
        return _error("invalid id", 400)
    content = str(body.get("content", "")).strip()
    if not content:
        return _error("content required", 400)
    if len(content) > 200:
        return _error("content too long (max 200)", 400)

    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"SELECT id FROM `{settings.wish_table}` WHERE id = %s",
                (id,),
            )
            if not cursor.fetchone():
                return _error("not found", 404)
            cursor.execute(
                f"UPDATE `{settings.wish_table}` SET content = %s WHERE id = %s",
                (content, id),
            )
        conn.commit()
    return {"ok": True, "id": id, "content": content}


@router.post("/wishes/{id}/achieve")
def achieve_wish(id: int, body: dict, _=Depends(require_role("admin"))):
    if id <= 0:
        return _error("invalid id", 400)
    raw = body.get("achieved", True)
    if isinstance(raw, bool):
        achieved = raw
    elif isinstance(raw, str):
        normalized = raw.strip().lower()
        if normalized in {"true", "1", "yes", "on"}:
            achieved = True
        elif normalized in {"false", "0", "no", "off"}:
            achieved = False
        else:
            return _error("achieved must be a boolean", 400)
    else:
        return _error("achieved must be a boolean", 400)

    value = 1 if achieved else 0
    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"SELECT id FROM `{settings.wish_table}` WHERE id = %s",
                (id,),
            )
            if not cursor.fetchone():
                return _error("not found", 404)
            cursor.execute(
                f"""UPDATE `{settings.wish_table}`
                SET is_achieved = %s,
                    achieved_at = CASE WHEN %s THEN CURRENT_TIMESTAMP ELSE NULL END
                WHERE id = %s""",
                (value, value, id),
            )
        conn.commit()
    return {"ok": True, "id": id, "is_achieved": achieved}


@router.delete("/wishes/{id}")
def delete_wish(id: int, _=Depends(require_role("admin"))):
    if id <= 0:
        return _error("invalid id", 400)
    with get_db() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"DELETE FROM `{settings.wish_table}` WHERE id = %s",
                (id,),
            )
            affected = cursor.rowcount
        conn.commit()
    if not affected:
        return _error("not found", 404)
    return {"ok": True}
