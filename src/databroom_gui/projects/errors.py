import re
from typing import Optional

MAX_NAME_LENGTH = 100
_FORBIDDEN = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}


class ProjectError(Exception):
    """An expected failure with a stable ``code`` the frontend translates.

    ``message`` is an English fallback for logs and API clients.
    """

    status_code = 400

    def __init__(self, code: str, message: str, path: Optional[str] = None, status_code: Optional[int] = None,
                 details: Optional[dict] = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.path = path
        self.details = details  # structured data the frontend uses to build a translated message
        if status_code is not None:
            self.status_code = status_code

    def to_dict(self) -> dict:
        data = {"code": self.code, "message": self.message, "path": self.path}
        if self.details is not None:
            data["details"] = self.details
        return data


def check_name(name: str) -> str:
    """A project name that is also a valid folder name on every platform."""
    clean = (name or "").strip()
    if (not clean or len(clean) > MAX_NAME_LENGTH or _FORBIDDEN.search(clean) or clean.endswith(".")
            or clean in (".", "..") or clean.split(".")[0].upper() in _RESERVED):
        raise ProjectError("invalid_name", "Invalid project name: avoid < > : \" / \\ | ? * and a trailing dot")
    return clean
