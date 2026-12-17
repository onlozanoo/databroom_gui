"""Protections for a server that can read folders and write files on the user's machine.

- Host check: only loopback host names are accepted (blocks DNS rebinding).
- Writes need the ``X-Databroom-Client`` header. Browsers cannot send a custom header
  cross-origin without a CORS preflight, and the API allows no other origin.
"""

from typing import Iterable

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

CLIENT_HEADER = "x-databroom-client"
LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "[::1]")
_WRITE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


class LocalOnlyMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, allowed_hosts: Iterable[str] = LOOPBACK_HOSTS):
        super().__init__(app)
        self.allowed_hosts = {host.lower() for host in allowed_hosts}

    async def dispatch(self, request: Request, call_next):
        host = request.headers.get("host", "").lower()
        hostname = host.rsplit(":", 1)[0] if not host.startswith("[") else host.split("]")[0] + "]"
        if hostname not in self.allowed_hosts:
            return JSONResponse({"detail": {"code": "forbidden_host", "message": "Host not allowed"}}, status_code=403)
        if (request.method in _WRITE_METHODS and request.url.path.startswith("/api/")
                and request.headers.get(CLIENT_HEADER) != "1"):
            return JSONResponse({"detail": {"code": "forbidden_client", "message": "Missing client header"}},
                                status_code=403)
        return await call_next(request)
