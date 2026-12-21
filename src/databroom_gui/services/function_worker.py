"""The process that runs one user's function, or opens one pickle file, which can run code too (started by
:mod:`databroom_gui.services.function_runner`).

It loads pandas, polars and Databroom Core, waits for a line with the folder of a request, does it and ends.
The folder holds ``request.json`` and the table; the result is another table and ``answer.json`` in its ``result``
folder. What the function prints goes to stdout and stderr.

Its standard input stays open while the app lives. When the app ends in any way, this process deletes the folder and
ends too."""

import sys

if __name__ == "__main__":
    sys.path.pop(0)  # this file's folder: its modules must not hide the ones a function imports

import json  # noqa: E402
import os  # noqa: E402
import shutil  # noqa: E402
import threading  # noqa: E402
from pathlib import Path  # noqa: E402

REQUEST, ANSWER, RESULT = "request.json", "answer.json", "result"
CONVERTED = "table.parquet"  # in the result folder: what a pickle file holds


def _watch_the_app(channel, folder: Path) -> None:
    channel.read(1)  # nothing else is sent: it returns when the app ends
    shutil.rmtree(folder, ignore_errors=True)
    os._exit(1)


def _convert(path: str, folder: Path) -> dict:
    """The table of a pickle file as Parquet, with the names of the columns that are text now because Parquet cannot
    hold their values together."""
    from databroom.core import file_io

    try:
        table = file_io.read_pickle_table(path, trust_pickle=True)
        as_text = [str(name) for name in file_io.mixed_columns(table)]
        folder.mkdir()
        file_io.write_file(table, str(folder / CONVERTED))
    except MemoryError:
        return {"ok": False, "message": "there is not enough memory"}
    except Exception as exc:  # anything: the file runs its own code
        return {"ok": False, "message": str(exc) or type(exc).__name__}
    return {"ok": True, "as_text": as_text}


def _run(folder: Path) -> dict:
    request = json.loads((folder / REQUEST).read_text(encoding="utf-8"))
    if "pickle" in request:
        return _convert(request["pickle"], folder / RESULT)
    from databroom.core import custom, registry
    from databroom_gui.services import table_transfer

    if request["cwd"]:
        os.chdir(request["cwd"])  # like the scripts of the project
    try:
        table = table_transfer.read(folder, own=True)
        result = custom.run_function(table, request["source"], request["params"], request["name"])
        (folder / RESULT).mkdir()
        table_transfer.write(result, folder / RESULT)
    except custom.CustomFunctionError as exc:
        return {"ok": False, "message": exc.reason, "line": exc.line, "details": exc.details}
    except MemoryError:
        return {"ok": False, "message": "there is not enough memory"}
    except (registry.OperationError, table_transfer.TransferError) as exc:
        return {"ok": False, "message": str(exc)}
    return {"ok": True}


def main() -> None:
    channel = os.fdopen(os.dup(0), "rb", buffering=0)
    nothing = os.open(os.devnull, os.O_RDONLY)
    os.dup2(nothing, 0)  # a function that asks for input gets an end of file, not the app's line
    import pandas  # noqa: F401
    import polars  # noqa: F401

    import databroom.core.custom  # noqa: F401

    line = b""
    while not line.endswith(b"\n"):
        piece = channel.read(4096)
        if not piece:
            return  # the app does not need it
        line += piece
    folder = Path(json.loads(line))
    threading.Thread(target=_watch_the_app, args=(channel, folder), daemon=True).start()
    import importlib

    importlib.invalidate_caches()  # a package installed while it waited
    answer = _run(folder)
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.flush()
        except (OSError, ValueError, AttributeError):
            pass
    partial = folder / f"{ANSWER}.tmp"
    partial.write_text(json.dumps(answer), encoding="utf-8")
    os.replace(partial, folder / ANSWER)
    os._exit(0)  # threads the function left do not keep the process


if __name__ == "__main__":
    main()
