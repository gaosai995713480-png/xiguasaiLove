from fastapi import FastAPI
from fastapi.responses import Response
from fastapi.testclient import TestClient
from backend.main import SelectiveGZipMiddleware, app

client = TestClient(app)

def test_selective_gzip_middleware_enabled():
    gzip_middleware = next(
        (
            middleware
            for middleware in app.user_middleware
            if middleware.cls is SelectiveGZipMiddleware
        ),
        None,
    )
    assert gzip_middleware is not None, "SelectiveGZipMiddleware was not added"
    assert gzip_middleware.kwargs["excluded_path_prefixes"] == (
        "/api/music/stream",
        "/api/music/bgm/file/",
    )


def test_selective_gzip_skips_audio_and_keeps_text_compression():
    test_app = FastAPI()
    test_app.add_middleware(
        SelectiveGZipMiddleware,
        minimum_size=1,
        excluded_path_prefixes=("/audio",),
    )
    payload = b"x" * 2000

    @test_app.get("/text")
    def text():
        return Response(payload, media_type="text/plain")

    @test_app.get("/audio")
    def audio():
        return Response(payload, media_type="audio/mpeg")

    test_client = TestClient(test_app)
    text_response = test_client.get("/text", headers={"Accept-Encoding": "gzip"})
    audio_response = test_client.get("/audio", headers={"Accept-Encoding": "gzip"})

    assert text_response.headers.get("content-encoding") == "gzip"
    assert "content-encoding" not in audio_response.headers
    assert audio_response.content == payload
