"""The import dialog asks for the preview and the row count of a file at once, each in its own thread. A reader
imported for the first time by both of them fails in one ("partially initialized module 'openpyxl'")."""

import subprocess
import sys
import textwrap

import pandas as pd

# The app and both requests in a fresh interpreter: the race only exists before the first import. The import of
# openpyxl is made slow so that the second request always arrives while the first one is still importing it.
SCRIPT = textwrap.dedent("""
    import importlib.abc, sys, threading, time

    class Slow(importlib.abc.MetaPathFinder):
        def find_spec(self, name, path=None, target=None):
            if name == "openpyxl.workbook":
                time.sleep(1.0)
            return None

    sys.meta_path.insert(0, Slow())

    from pathlib import Path
    from fastapi.testclient import TestClient
    from databroom_gui.api.app import create_app
    from databroom_gui.services import core_adapter

    path, errors = sys.argv[1], []

    def run(call):
        try:
            call()
        except Exception as exc:
            errors.append(str(exc))

    with TestClient(create_app(static_dir=Path(sys.argv[2]))):
        count = threading.Thread(target=run, args=(lambda: core_adapter.count_rows(path, "excel", {}),))
        preview = threading.Thread(target=run, args=(lambda: core_adapter.preview_file(path, "excel", {}, 10),))
        count.start()
        time.sleep(0.3)
        preview.start()
        count.join()
        preview.join()
    print("\\n".join(errors))
    sys.exit(1 if errors else 0)
""")


def test_preview_and_row_count_of_an_excel_file_can_arrive_together(tmp_path):
    book = tmp_path / "book.xlsx"
    pd.DataFrame({"a": [1, 2, 3]}).to_excel(book, index=False)
    done = subprocess.run([sys.executable, "-c", SCRIPT, str(book), str(tmp_path / "static")],
                          capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stdout + done.stderr[-2000:]
