"""Child processes of the app: started without a console window and killed with everything they started."""

import os
import signal
import subprocess
import sys
from pathlib import Path
from typing import Dict, List, Optional, Union


def spawn(command: List[str], cwd: Union[str, Path], stdin: int = subprocess.DEVNULL,
          env: Optional[Dict[str, str]] = None) -> subprocess.Popen:
    """Start ``command``; its stdout and stderr, in order, come out of ``process.stdout``."""
    options = ({"creationflags": subprocess.CREATE_NO_WINDOW} if sys.platform == "win32"
               else {"start_new_session": True})
    return subprocess.Popen(command, cwd=str(cwd), stdin=stdin, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1", **(env or {})},
                            **options)


def kill_tree(process: subprocess.Popen) -> None:
    """Kill the process and everything it started."""
    if process.poll() is not None:
        return
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(process.pid)], capture_output=True,
                       creationflags=subprocess.CREATE_NO_WINDOW)
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)  # it is its own process group (start_new_session)
        except (ProcessLookupError, PermissionError):
            pass
    try:
        process.kill()
    except OSError:
        pass
