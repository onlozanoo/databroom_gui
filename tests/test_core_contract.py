"""The GUI uses Databroom Core only through its public API (Core's docs/public-api.md), and only from the adapter and
the child process of users' functions: a Core 1.x keeps all of it (docs/compatibility.md in Core)."""

import ast
import importlib
import re
from pathlib import Path

from databroom import Broom

SOURCE = Path(__file__).resolve().parents[1] / "src" / "databroom_gui"
USERS = {"services/core_adapter.py", "services/function_worker.py"}

# The public modules of Core 1.0.2 (docs/public-api.md); each one lists its public names in __all__
PUBLIC = {
    "databroom", "databroom.custom", "databroom.core", "databroom.core.engine", "databroom.core.file_io",
    "databroom.core.folders", "databroom.core.registry", "databroom.core.execution", "databroom.core.pipeline_io",
    "databroom.core.history",
    "databroom.core.snapshots", "databroom.core.custom", "databroom.core.macros", "databroom.core.profiling",
    "databroom.core.guides", "databroom.core.cells", "databroom.i18n", "databroom.generators",
    "databroom.generators.base", "databroom.workflow",
}


def _is_core(module: str) -> bool:
    return module == "databroom" or module.startswith("databroom.")


def _uses(path: Path):
    """``(line, what)`` for every Core name the file imports or reads from an imported Core module."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    modules = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if _is_core(alias.name):
                    yield node.lineno, alias.name, None
                    if alias.asname:
                        modules[alias.asname] = alias.name
        elif isinstance(node, ast.ImportFrom) and node.module and _is_core(node.module):
            for alias in node.names:
                full = f"{node.module}.{alias.name}"
                if full in PUBLIC:
                    modules[alias.asname or alias.name] = full
                yield node.lineno, node.module, alias.name
    for node in ast.walk(tree):
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id in modules:
            yield node.lineno, modules[node.value.id], node.attr


def test_only_the_adapter_and_the_function_worker_import_core():
    importing = set()
    for path in SOURCE.rglob("*.py"):
        if any(True for _ in _uses(path)):
            importing.add(path.relative_to(SOURCE).as_posix())
    assert importing == USERS


def test_every_core_name_is_public():
    outside = []
    for relative in sorted(USERS):
        for line, module, name in _uses(SOURCE / relative):
            where = f"{relative}:{line}"
            if module not in PUBLIC:
                outside.append(f"{where} module {module}")
            elif name is not None and f"{module}.{name}" not in PUBLIC:
                if name not in importlib.import_module(module).__all__:
                    outside.append(f"{where} {module}.{name}")
    assert outside == []


def test_frames_are_read_through_public_members_of_broom():
    """The adapter's frames are Brooms: what it reads from them is a public member of the class (an attribute set
    inside Core, such as ``pipeline``, is not one)."""
    text = (SOURCE / "services" / "core_adapter.py").read_text(encoding="utf-8")
    members = set(re.findall(r"\bframe\.([A-Za-z_]+)", text))
    assert members, "the adapter reads no frame: this test looks for the wrong name"
    assert sorted(name for name in members if name.startswith("_") or not hasattr(Broom, name)) == []
