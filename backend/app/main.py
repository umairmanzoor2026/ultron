"""ULTRON backend — FastAPI app served by Vercel Services (entrypoint: app.main:app)."""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import HTMLResponse, JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import get_settings
from .errors import ApiError
from .routes import auth, brief, calendar, chat, desktop, meeting, memory, system, tasks, tts, youtube
from .session import PendingCookieMiddleware

log = logging.getLogger("ultron")

app = FastAPI(title="ULTRON API", version="1.0.0", docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/api/openapi.json", include_in_schema=False)
async def openapi_json() -> JSONResponse:
    if get_settings().deployed:  # API docs only in local development
        raise ApiError(404, "Not found.", code="http_error")
    return JSONResponse(app.openapi())


@app.get("/api/docs", include_in_schema=False)
async def api_docs() -> HTMLResponse:
    if get_settings().deployed:
        raise ApiError(404, "Not found.", code="http_error")
    return get_swagger_ui_html(openapi_url="/api/openapi.json", title="ULTRON API")


class NoStoreMiddleware:
    """API responses are personal: never let browsers or CDNs cache them."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                names = {k.lower() for k, _ in headers}
                if b"cache-control" not in names:
                    headers.append((b"cache-control", b"no-store"))
                headers.append((b"x-content-type-options", b"nosniff"))
                message["headers"] = headers
            await send(message)

        await self.app(scope, receive, send_wrapper)


app.add_middleware(PendingCookieMiddleware)
app.add_middleware(NoStoreMiddleware)


@app.exception_handler(ApiError)
async def api_error_handler(_: Request, exc: ApiError) -> JSONResponse:
    return JSONResponse(exc.to_dict(), status_code=exc.status)


@app.exception_handler(RequestValidationError)
async def validation_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    first = exc.errors()[0] if exc.errors() else {}
    where = ".".join(str(p) for p in first.get("loc", []) if p != "body")
    return JSONResponse(
        {"error": f"Invalid request{f' ({where})' if where else ''}: {first.get('msg', 'bad input')}", "code": "invalid"},
        status_code=422,
    )


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(_: Request, exc: StarletteHTTPException) -> JSONResponse:
    message = "Not found." if exc.status_code == 404 else str(exc.detail)
    return JSONResponse({"error": message, "code": "http_error"}, status_code=exc.status_code)


@app.exception_handler(Exception)
async def unhandled_handler(_: Request, exc: Exception) -> JSONResponse:
    log.exception("Unhandled error: %s", exc)
    return JSONResponse({"error": "Ultron hit an internal error. Check the server logs.", "code": "internal"}, status_code=500)


for module in (system, auth, chat, tts, memory, meeting, brief, youtube, calendar, desktop, tasks):
    app.include_router(module.router)
