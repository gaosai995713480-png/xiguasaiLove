"""照片路由"""
import mimetypes
import io
import logging
import os
import threading
import zipfile
from datetime import datetime
from pathlib import Path
from urllib.parse import quote, unquote

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

from ..config import settings
from ..dependencies import require_gallery_access
from ..utils import is_image_filename, sanitize_upload_filename, photo_sort_key, aligned_expires
from ..services.oss_storage import upload_to_oss_exclusive, get_oss_bucket, get_oss_domain
from ..database import get_db

logger = logging.getLogger(__name__)

router = APIRouter(tags=["photos"])

MAX_PHOTO_BYTES = 50 * 1024 * 1024
MAX_ZIP_BYTES = 100 * 1024 * 1024
MAX_ZIP_ENTRIES = 1000
MAX_ZIP_UNCOMPRESSED_BYTES = 500 * 1024 * 1024
MAX_ZIP_SINGLE_FILE_BYTES = 50 * 1024 * 1024
MAX_PHOTO_NAME_LENGTH = 255
MAX_PHOTO_DESCRIPTION_LENGTH = 10000
MAX_ALBUM_CATEGORY_LENGTH = 100
MAX_BULK_DELETE = 100

_PHOTO_WRITE_LOCK = threading.Lock()


class _PhotoStorageError(RuntimeError):
    pass


class _ZipReadError(Exception):
    pass


async def _read_limited_body(request: Request, max_bytes: int) -> bytes:
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > max_bytes:
                raise HTTPException(status_code=413, detail="上传文件过大")
        except ValueError:
            raise HTTPException(status_code=400, detail="invalid content-length")

    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > max_bytes:
            raise HTTPException(status_code=413, detail="上传文件过大")
        body.extend(chunk)
    return bytes(body)


def _numbered_filename(filename: str, index: int) -> str | None:
    path = Path(filename)
    suffix = path.suffix
    token = f"_{index}" if index > 1 else ""
    max_stem_length = MAX_PHOTO_NAME_LENGTH - len(token) - len(suffix)
    if max_stem_length < 1:
        return None
    candidate = f"{path.stem[:max_stem_length]}{token}{suffix}"
    return candidate if is_image_filename(candidate) else None


def _name_key(filename: str) -> str:
    return filename.casefold()


def _load_photo_names(cursor) -> set[str]:
    cursor.execute("SELECT filename FROM love_photos")
    return {_name_key(row[0]) for row in (cursor.fetchall() or []) if row and row[0]}


def _reserve_oss_name(
    bucket,
    original_name: str,
    file_data: bytes,
    reserved: set[str],
    existing: set[str],
) -> str:
    for index in range(1, 10001):
        candidate = _numbered_filename(original_name, index)
        if not candidate:
            continue
        key = _name_key(candidate)
        if key in reserved or key in existing:
            continue
        result = upload_to_oss_exclusive(candidate, file_data)
        if result == "ok":
            reserved.add(key)
            return candidate
        if result == "exists":
            existing.add(key)
            continue
        raise _PhotoStorageError("failed to upload to OSS")
    raise _PhotoStorageError("too many files with the same name")


def _reserve_local_name(
    photos_dir: Path,
    original_name: str,
    reserved: set[str],
) -> str:
    for index in range(1, 10001):
        candidate = _numbered_filename(original_name, index)
        if not candidate:
            continue
        key = _name_key(candidate)
        if key in reserved or (photos_dir / candidate).exists():
            continue
        reserved.add(key)
        return candidate
    raise _PhotoStorageError("too many files with the same name")


def _cleanup_new_media(bucket, object_keys: list[str], local_paths: list[Path]) -> None:
    for key in object_keys:
        try:
            bucket.delete_object(key)
        except Exception:
            logger.warning("清理本次上传的 OSS 对象失败: %s", key, exc_info=True)
    for path in local_paths:
        try:
            path.unlink(missing_ok=True)
        except Exception:
            logger.warning("清理本次写入的本地照片失败: %s", path, exc_info=True)


def _validate_zip_manifest(archive: zipfile.ZipFile) -> list[zipfile.ZipInfo]:
    infos = archive.infolist()
    if len(infos) > MAX_ZIP_ENTRIES:
        raise HTTPException(status_code=413, detail="ZIP 条目过多")
    total_size = 0
    for info in infos:
        if info.flag_bits & 0x1:
            raise HTTPException(status_code=400, detail="不支持加密 ZIP")
        if info.file_size > MAX_ZIP_SINGLE_FILE_BYTES:
            raise HTTPException(status_code=413, detail="ZIP 单文件过大")
        total_size += max(0, info.file_size)
        if total_size > MAX_ZIP_UNCOMPRESSED_BYTES:
            raise HTTPException(status_code=413, detail="ZIP 解压总量过大")
    return infos


def _read_zip_member(archive: zipfile.ZipFile, info: zipfile.ZipInfo) -> bytes:
    try:
        return archive.read(info)
    except (RuntimeError, NotImplementedError, zipfile.BadZipFile) as exc:
        raise _ZipReadError("cannot read zip entry") from exc


def _safe_photo_name(raw_name: str) -> str | None:
    decoded = unquote(raw_name)
    safe_name = sanitize_upload_filename(decoded)
    if not safe_name or not is_image_filename(safe_name) or decoded != safe_name:
        return None
    return safe_name


def _format_created_at(value) -> str:
    if not value:
        return ""
    if hasattr(value, "strftime"):
        return value.strftime("%Y-%m-%d %H:%M:%S")
    return str(value)


def _photo_url(bucket, filename: str, raw_url: str, expires: int, thumbnail: bool = False) -> str:
    if not bucket:
        return raw_url
    params = {"x-oss-process": "image/resize,w_500,m_lfit"} if thumbnail else None
    return bucket.sign_url("GET", f"photos/{filename}", expires, slash_safe=True, params=params)


def _collect_photo_items(bucket, expires: int) -> dict[str, dict]:
    items_by_name: dict[str, dict] = {}

    try:
        with get_db() as conn:
            with conn.cursor() as cursor:
                cursor.execute(
                    "SELECT id, filename, oss_url, description, album_category, created_at "
                    "FROM love_photos"
                )
                rows = cursor.fetchall() or []
        for row in rows:
            filename = str(row[1] or "").strip()
            if not filename or not is_image_filename(filename):
                continue
            album_category = str(row[4] or "default").strip() or "default"
            items_by_name[_name_key(filename)] = {
                "id": row[0],
                "filename": filename,
                "url": _photo_url(bucket, filename, str(row[2] or ""), expires),
                "thumbnail_url": _photo_url(
                    bucket, filename, str(row[2] or ""), expires, thumbnail=True
                ),
                "description": row[3] or "",
                "album_category": album_category,
                "created_at": _format_created_at(row[5]),
            }
    except Exception:
        logger.warning("读取相册元数据失败，使用本地照片降级", exc_info=True)

    photos_dir = settings.photos_dir
    if photos_dir.exists():
        for item in photos_dir.iterdir():
            if not item.is_file() or not is_image_filename(item.name):
                continue
            key = _name_key(item.name)
            if key in items_by_name:
                continue
            try:
                created_at = datetime.fromtimestamp(item.stat().st_mtime).strftime(
                    "%Y-%m-%d %H:%M:%S"
                )
            except OSError:
                created_at = ""
            items_by_name[key] = {
                "id": f"local:{item.name}",
                "filename": item.name,
                "url": f"photos/{quote(item.name)}",
                "thumbnail_url": f"photos/{quote(item.name)}",
                "description": "",
                "album_category": "default",
                "created_at": created_at,
            }
    return items_by_name


def _album_summaries(items: list[dict]) -> list[dict]:
    counts: dict[str, int] = {}
    for item in items:
        name = str(item.get("album_category") or "default").strip() or "default"
        counts[name] = counts.get(name, 0) + 1
    return [
        {"name": name, "count": count}
        for name, count in sorted(counts.items(), key=lambda pair: pair[0].casefold())
    ]


def _attachment_headers(filename: str) -> dict[str, str]:
    ascii_name = filename.encode("ascii", "ignore").decode("ascii") or "photo"
    return {
        "Content-Disposition": (
            f'attachment; filename="{ascii_name}"; '
            f"filename*=UTF-8''{quote(filename)}"
        )
    }


@router.get("/photos.json")
def list_photos(_=Depends(require_gallery_access)):
    # 彻底元数据化：优先查询数据库中的结构化对象
    bucket = get_oss_bucket()
    expires = aligned_expires()
    try:
        with get_db() as conn:
            with conn.cursor() as cursor:
                cursor.execute("SELECT id, filename, oss_url, description, created_at FROM love_photos")
                rows = cursor.fetchall()
                if rows:
                    def _get_url(f_name, raw_url, is_thumb=False):
                        if bucket:
                            params = {'x-oss-process': 'image/resize,w_500,m_lfit'} if is_thumb else None
                            return bucket.sign_url('GET', f"photos/{f_name}", expires, slash_safe=True, params=params)
                        return raw_url

                    # 对查出来的数据行使用原生排序函数确保顺序 100% 对齐旧版相册
                    sorted_rows = sorted(rows, key=lambda r: photo_sort_key(Path(r[1])))

                    return [
                        {
                            "id": r[0],
                            "filename": r[1],
                            "url": _get_url(r[1], r[2], is_thumb=False),
                            "thumbnail_url": _get_url(r[1], r[2], is_thumb=True),
                            "description": r[3] if r[3] else "",
                            "created_at": r[4].strftime("%Y-%m-%d %H:%M:%S") if r[4] else ""
                        }
                        for r in sorted_rows
                    ]
    except Exception as e:
        logger.error(f"Database query failed: {e}")

    # 降级：如果数据库没有数据，则寻找本地遗留
    photos_dir = settings.photos_dir
    images = []
    if photos_dir.exists():
        for item in photos_dir.iterdir():
            if item.is_file() and is_image_filename(item.name):
                images.append(item)
    images.sort(key=photo_sort_key)
    # 必须仍然返回对象格式，以兼容前端新改造
    return [
        {
            "id": i,
            "filename": item.name,
            "url": f"photos/{quote(item.name)}",
            "description": "",
            "created_at": ""
        } 
        for i, item in enumerate(images)
    ]


@router.get("/photos/list")
def list_photos_managed(
    page: int = 1,
    page_size: int = 24,
    album: str = "",
    q: str = "",
    sort: str = "time_desc",
    _=Depends(require_gallery_access),
):
    page = max(1, int(page or 1))
    page_size = max(1, min(int(page_size or 24), 100))
    bucket = get_oss_bucket()
    items = list(_collect_photo_items(bucket, aligned_expires()).values())
    albums = _album_summaries(items)

    album_filter = str(album or "").strip()
    keyword = str(q or "").strip().casefold()
    if album_filter:
        items = [
            item for item in items
            if str(item.get("album_category") or "default") == album_filter
        ]
    if keyword:
        items = [
            item for item in items
            if keyword in str(item.get("filename") or "").casefold()
            or keyword in str(item.get("description") or "").casefold()
        ]

    if sort == "filename":
        items.sort(key=lambda item: photo_sort_key(Path(str(item["filename"]))))
    else:
        if sort not in {"time_desc", "time_asc"}:
            sort = "time_desc"
        items.sort(
            key=lambda item: (
                str(item.get("created_at") or ""),
                str(item.get("filename") or "").casefold(),
            ),
            reverse=sort == "time_desc",
        )
    total = len(items)
    start = (page - 1) * page_size
    return {
        "items": items[start:start + page_size],
        "total": total,
        "page": page,
        "page_size": page_size,
        "albums": albums,
    }


@router.get("/photos/names")
def list_photo_names(limit: int = 200, _=Depends(require_gallery_access)):
    """上传结果对账专用：只返回文件名，不生成 OSS 签名 URL。"""
    limit = max(1, min(int(limit or 200), 500))
    names: dict[str, str] = {}
    seen: set[str] = set()

    def add_name(filename: str, created_at: str) -> None:
        name = str(filename or "").strip()
        key = _name_key(name)
        if not name or not is_image_filename(name) or key in seen:
            return
        seen.add(key)
        names[name] = created_at

    db_read_failed = False
    try:
        with get_db() as conn:
            with conn.cursor() as cursor:
                cursor.execute(
                    "SELECT filename, created_at FROM love_photos "
                    "ORDER BY created_at DESC, id DESC LIMIT %s",
                    (limit,),
                )
                rows = cursor.fetchall() or []
        for row in rows:
            created_at = _format_created_at(row[1] if len(row) > 1 else "")
            add_name(str(row[0] or ""), created_at)
    except Exception:
        db_read_failed = True
        logger.warning("读取相册文件名失败，使用本地照片降级", exc_info=True)

    local_storage_mode = db_read_failed
    if not local_storage_mode:
        try:
            local_storage_mode = get_oss_bucket() is None
        except Exception:
            logger.warning("读取 OSS 配置失败，按本地相册降级", exc_info=True)
            local_storage_mode = True

    photos_dir = settings.photos_dir
    if local_storage_mode and photos_dir.exists():
        try:
            with os.scandir(photos_dir) as entries:
                for entry in entries:
                    if _name_key(entry.name) in seen:
                        continue
                    if not is_image_filename(entry.name):
                        continue
                    try:
                        if not entry.is_file():
                            continue
                        created_at = _format_created_at(
                            datetime.fromtimestamp(entry.stat().st_mtime)
                        )
                    except OSError:
                        continue
                    add_name(entry.name, created_at)
        except OSError:
            logger.warning("扫描本地相册文件名失败", exc_info=True)

    ordered = sorted(
        names.items(),
        key=lambda pair: (pair[1], photo_sort_key(Path(pair[0]))),
        reverse=True,
    )
    return {"items": [filename for filename, _ in ordered[:limit]]}


@router.get("/photos/download/{file_name:path}")
def download_photo(file_name: str, _=Depends(require_gallery_access)):
    safe_name = _safe_photo_name(file_name)
    if not safe_name:
        return JSONResponse({"error": "invalid photo name"}, status_code=400)

    headers = _attachment_headers(safe_name)
    bucket = get_oss_bucket()
    if bucket:
        try:
            obj = bucket.get_object(f"photos/{safe_name}")
        except Exception:
            logger.warning("从 OSS 下载照片失败: %s", safe_name, exc_info=True)
            return JSONResponse({"error": "photo not found"}, status_code=404)

        def iter_oss():
            try:
                while True:
                    chunk = obj.read(64 * 1024)
                    if not chunk:
                        break
                    yield chunk
            finally:
                obj.close()

        media_type = mimetypes.guess_type(safe_name)[0] or "application/octet-stream"
        return StreamingResponse(iter_oss(), media_type=media_type, headers=headers)

    target = settings.photos_dir / safe_name
    if not target.exists() or not target.is_file():
        return JSONResponse({"error": "photo not found"}, status_code=404)
    return FileResponse(
        target,
        media_type=mimetypes.guess_type(safe_name)[0] or "application/octet-stream",
        headers=headers,
        filename=safe_name,
    )


@router.get("/photos/{file_name:path}")
def get_photo(file_name: str, _=Depends(require_gallery_access)):
    safe_name = sanitize_upload_filename(unquote(file_name))
    if not safe_name or not is_image_filename(safe_name):
        return JSONResponse({"error": "invalid photo name"}, status_code=400)

    target = settings.photos_dir / safe_name
    if not target.exists() or not target.is_file():
        return JSONResponse({"error": "photo not found"}, status_code=404)

    return FileResponse(target)


@router.put("/photos/{file_name:path}")
def update_photo_metadata(
    file_name: str,
    body: dict,
    _=Depends(require_gallery_access),
):
    safe_name = _safe_photo_name(file_name)
    if not safe_name:
        return JSONResponse({"error": "invalid photo name"}, status_code=400)

    description = str(body.get("description", "") or "").strip()
    album_category = str(body.get("album_category", "") or "").strip() or "default"
    if len(description) > MAX_PHOTO_DESCRIPTION_LENGTH:
        return JSONResponse({"error": "description too long"}, status_code=400)
    if len(album_category) > MAX_ALBUM_CATEGORY_LENGTH:
        return JSONResponse({"error": "album_category too long"}, status_code=400)

    bucket = get_oss_bucket()
    try:
        with get_db() as conn:
            with conn.cursor() as cursor:
                cursor.execute(
                    "SELECT id FROM love_photos WHERE filename = %s",
                    (safe_name,),
                )
                existing = cursor.fetchone()
                if existing:
                    cursor.execute(
                        "UPDATE love_photos SET description = %s, album_category = %s "
                        "WHERE filename = %s",
                        (description, album_category, safe_name),
                    )
                else:
                    local_target = settings.photos_dir / safe_name
                    exists = local_target.is_file()
                    oss_url = f"photos/{quote(safe_name)}"
                    if bucket:
                        try:
                            if bucket.object_exists(f"photos/{safe_name}"):
                                exists = True
                                oss_url = f"{get_oss_domain()}/photos/{safe_name}"
                        except Exception:
                            logger.warning("检查 OSS 照片是否存在失败: %s", safe_name, exc_info=True)
                    if not exists:
                        return JSONResponse({"error": "photo not found"}, status_code=404)
                    cursor.execute(
                        "INSERT INTO love_photos "
                        "(filename, oss_url, description, album_category) "
                        "VALUES (%s, %s, %s, %s) "
                        "ON DUPLICATE KEY UPDATE "
                        "description = VALUES(description), "
                        "album_category = VALUES(album_category)",
                        (safe_name, oss_url, description, album_category),
                    )
            conn.commit()
    except Exception:
        logger.exception("更新照片元数据失败: %s", safe_name)
        return JSONResponse({"error": "数据库写入失败"}, status_code=500)

    return {
        "ok": True,
        "filename": safe_name,
        "description": description,
        "album_category": album_category,
    }


@router.post("/photos/upload-file")
async def upload_photo(request: Request, _=Depends(require_gallery_access)):
    file_name = request.headers.get("X-File-Name", "").strip()
    file_name = unquote(file_name)
    safe_name = sanitize_upload_filename(file_name)

    if not safe_name or not is_image_filename(safe_name):
        return JSONResponse({"error": "invalid file name"}, status_code=400)

    file_data = await _read_limited_body(request, MAX_PHOTO_BYTES)
    if not file_data:
        return JSONResponse({"error": "empty file"}, status_code=400)

    bucket = get_oss_bucket()
    if bucket:
        with _PHOTO_WRITE_LOCK:
            object_key = ""
            try:
                with get_db() as conn:
                    with conn.cursor() as cursor:
                        existing = _load_photo_names(cursor)
                        actual_name = _reserve_oss_name(
                            bucket,
                            safe_name,
                            file_data,
                            set(),
                            existing,
                        )
                        object_key = f"photos/{actual_name}"
                        oss_url = f"{get_oss_domain()}/photos/{actual_name}"
                        cursor.execute(
                            "INSERT INTO love_photos (filename, oss_url) VALUES (%s, %s)",
                            (actual_name, oss_url),
                        )
                    conn.commit()
            except _PhotoStorageError as exc:
                logger.error("照片上传失败: %s", exc)
                if object_key:
                    _cleanup_new_media(bucket, [object_key], [])
                return JSONResponse({"error": "failed to upload to OSS"}, status_code=500)
            except Exception:
                logger.exception("照片入库失败")
                if object_key:
                    _cleanup_new_media(bucket, [object_key], [])
                return JSONResponse({"error": "数据库写入失败"}, status_code=500)
        return {
            "ok": True,
            "saved": 1,
            "name": actual_name,
            "renamed": actual_name != safe_name,
        }

    photos_dir = settings.photos_dir
    photos_dir.mkdir(parents=True, exist_ok=True)
    with _PHOTO_WRITE_LOCK:
        target = None
        try:
            actual_name = _reserve_local_name(photos_dir, safe_name, set())
            target = photos_dir / actual_name
            target.write_bytes(file_data)
        except _PhotoStorageError as exc:
            return JSONResponse({"error": str(exc)}, status_code=500)
        except Exception:
            if target is not None:
                target.unlink(missing_ok=True)
            logger.exception("本地照片写入失败")
            return JSONResponse({"error": "照片写入失败"}, status_code=500)
    return {
        "ok": True,
        "saved": 1,
        "name": actual_name,
        "renamed": actual_name != safe_name,
    }


@router.post("/photos/import")
async def import_photos(request: Request, _=Depends(require_gallery_access)):
    archive_data = await _read_limited_body(request, MAX_ZIP_BYTES)
    if not archive_data:
        return JSONResponse({"error": "empty upload"}, status_code=400)

    photos_dir = settings.photos_dir
    bucket = get_oss_bucket()
    has_oss = bool(bucket)
    if not has_oss:
        photos_dir.mkdir(parents=True, exist_ok=True)

    domain = get_oss_domain() if has_oss else ""
    uploaded_keys: list[str] = []
    created_paths: list[Path] = []

    try:
        skipped = 0
        saved_names: list[str] = []
        with zipfile.ZipFile(io.BytesIO(archive_data)) as archive:
            infos = _validate_zip_manifest(archive)
            if has_oss:
                with _PHOTO_WRITE_LOCK:
                    with get_db() as conn:
                        with conn.cursor() as cursor:
                            existing = _load_photo_names(cursor)
                            reserved: set[str] = set()
                            total_read = 0
                            for info in infos:
                                if info.is_dir():
                                    continue
                                safe_name = sanitize_upload_filename(info.filename)
                                if not safe_name or not is_image_filename(safe_name):
                                    skipped += 1
                                    continue

                                file_data = _read_zip_member(archive, info)
                                total_read += len(file_data)
                                if len(file_data) > MAX_ZIP_SINGLE_FILE_BYTES:
                                    raise HTTPException(status_code=413, detail="ZIP 单文件过大")
                                if total_read > MAX_ZIP_UNCOMPRESSED_BYTES:
                                    raise HTTPException(status_code=413, detail="ZIP 解压总量过大")

                                actual_name = _reserve_oss_name(
                                    bucket,
                                    safe_name,
                                    file_data,
                                    reserved,
                                    existing,
                                )
                                uploaded_keys.append(f"photos/{actual_name}")
                                oss_url = f"{domain}/photos/{actual_name}"
                                cursor.execute(
                                    "INSERT INTO love_photos (filename, oss_url) VALUES (%s, %s)",
                                    (actual_name, oss_url),
                                )
                                saved_names.append(actual_name)
                        conn.commit()
            else:
                with _PHOTO_WRITE_LOCK:
                    reserved: set[str] = set()
                    total_read = 0
                    for info in infos:
                        if info.is_dir():
                            continue
                        safe_name = sanitize_upload_filename(info.filename)
                        if not safe_name or not is_image_filename(safe_name):
                            skipped += 1
                            continue

                        file_data = _read_zip_member(archive, info)
                        total_read += len(file_data)
                        if len(file_data) > MAX_ZIP_SINGLE_FILE_BYTES:
                            raise HTTPException(status_code=413, detail="ZIP 单文件过大")
                        if total_read > MAX_ZIP_UNCOMPRESSED_BYTES:
                            raise HTTPException(status_code=413, detail="ZIP 解压总量过大")

                        actual_name = _reserve_local_name(photos_dir, safe_name, reserved)
                        target = photos_dir / actual_name
                        target.write_bytes(file_data)
                        created_paths.append(target)
                        saved_names.append(actual_name)

        return {
            "ok": True,
            "saved": len(saved_names),
            "skipped": skipped,
            "names": saved_names,
        }
    except HTTPException:
        _cleanup_new_media(bucket, uploaded_keys, created_paths)
        raise
    except zipfile.BadZipFile:
        _cleanup_new_media(bucket, uploaded_keys, created_paths)
        return JSONResponse({"error": "invalid zip file"}, status_code=400)
    except _PhotoStorageError as exc:
        logger.error("照片导入上传失败: %s", exc)
        _cleanup_new_media(bucket, uploaded_keys, created_paths)
        return JSONResponse({"error": "failed to upload to OSS"}, status_code=500)
    except _ZipReadError as exc:
        logger.warning("ZIP 条目无法读取: %s", exc)
        _cleanup_new_media(bucket, uploaded_keys, created_paths)
        return JSONResponse({"error": "cannot read zip entry"}, status_code=400)
    except Exception:
        logger.exception("照片导入失败")
        _cleanup_new_media(bucket, uploaded_keys, created_paths)
        return JSONResponse({"error": "照片导入失败"}, status_code=500)


def _delete_photo_by_name(safe_name: str) -> tuple[bool, bool, str]:
    """删除 OSS/数据库/本地三处可能存在的同一照片。返回 deleted, failed, error。"""
    deleted = False
    failed = False
    errors: list[str] = []
    bucket = get_oss_bucket()

    if bucket:
        try:
            bucket.delete_object(f"photos/{safe_name}")
            deleted = True
        except Exception as exc:
            failed = True
            errors.append(f"oss: {exc}")
            logger.warning("从 OSS 删除照片失败: %s", safe_name, exc_info=True)

    try:
        with get_db() as conn:
            with conn.cursor() as cursor:
                cursor.execute(
                    "DELETE FROM love_photos WHERE filename = %s",
                    (safe_name,),
                )
                if cursor.rowcount:
                    deleted = True
            conn.commit()
    except Exception as exc:
        failed = True
        errors.append(f"db: {exc}")
        logger.warning("从数据库删除照片失败: %s", safe_name, exc_info=True)

    target = settings.photos_dir / safe_name
    if target.exists() and target.is_file():
        try:
            target.unlink()
            deleted = True
        except Exception as exc:
            failed = True
            errors.append(f"local: {exc}")
            logger.warning("删除本地照片失败: %s", safe_name, exc_info=True)

    return deleted, failed, "; ".join(errors)


@router.post("/photos/bulk-delete")
def bulk_delete_photos(body: dict, _=Depends(require_gallery_access)):
    raw_names = body.get("filenames")
    if not isinstance(raw_names, list) or not raw_names:
        return JSONResponse({"error": "filenames is required"}, status_code=400)
    if len(raw_names) > MAX_BULK_DELETE:
        return JSONResponse(
            {"error": f"一次最多删除 {MAX_BULK_DELETE} 张照片"},
            status_code=400,
        )

    safe_names: list[str] = []
    seen: set[str] = set()
    for raw_name in raw_names:
        safe_name = _safe_photo_name(str(raw_name))
        if not safe_name:
            return JSONResponse({"error": "invalid photo name"}, status_code=400)
        key = _name_key(safe_name)
        if key not in seen:
            seen.add(key)
            safe_names.append(safe_name)

    deleted: list[str] = []
    not_found: list[str] = []
    failed: list[str] = []
    for safe_name in safe_names:
        was_deleted, was_failed, error = _delete_photo_by_name(safe_name)
        if was_deleted:
            deleted.append(safe_name)
        elif was_failed:
            failed.append(safe_name)
        else:
            not_found.append(safe_name)
        if error:
            logger.warning("批量删除照片未完全成功: %s (%s)", safe_name, error)
    return {
        "ok": True,
        "deleted": deleted,
        "not_found": not_found,
        "failed": failed,
    }


@router.delete("/photos/{file_name:path}")
def delete_photo(file_name: str, _=Depends(require_gallery_access)):
    safe_name = _safe_photo_name(file_name)
    if not safe_name:
        return JSONResponse({"error": "invalid photo name"}, status_code=400)

    deleted, failed, error = _delete_photo_by_name(safe_name)
    if deleted:
        return {"ok": True, "deleted": safe_name}
    if failed:
        logger.warning("删除照片失败: %s (%s)", safe_name, error)
        return JSONResponse({"error": "delete failed"}, status_code=500)
    return JSONResponse({"error": "photo not found"}, status_code=404)
