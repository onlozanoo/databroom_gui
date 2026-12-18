from typing import Optional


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
