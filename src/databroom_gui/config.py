"""Per-user locations (no third-party dependency)."""

import os
import sys
from pathlib import Path

APP_DIR_NAME = "databroom"


def config_dir() -> Path:
    """Folder for user-level GUI state (recent projects). ``DATABROOM_GUI_CONFIG_DIR`` overrides it."""
    override = os.environ.get("DATABROOM_GUI_CONFIG_DIR")
    if override:
        return Path(override)
    if sys.platform == "win32":
        base = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    return base / APP_DIR_NAME


def default_projects_dir() -> Path:
    """Suggested parent folder for new projects: Documents/Databroom (``DATABROOM_GUI_PROJECTS_DIR`` overrides it)."""
    override = os.environ.get("DATABROOM_GUI_PROJECTS_DIR")
    if override:
        return Path(override)
    documents = Path.home() / "Documents"
    return (documents if documents.is_dir() else Path.home()) / "Databroom"
