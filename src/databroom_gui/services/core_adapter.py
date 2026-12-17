"""The only module that imports Databroom Core.

Everything the GUI needs from the engine goes through these functions, so the
rest of the backend depends on plain, JSON-serializable data.
"""

from importlib.metadata import PackageNotFoundError, version
from typing import Any, Dict, List, Optional

from databroom import i18n
from databroom.core import registry


def core_version() -> str:
    try:
        return version("databroom")
    except PackageNotFoundError:  # pragma: no cover - Core always installed with the GUI
        return "unknown"


def languages() -> Dict[str, str]:
    return dict(i18n.LANGUAGES)


def list_operations(lang: Optional[str] = None) -> List[Dict[str, Any]]:
    """Every registered operation, described by the Core registry and translated by Core i18n."""
    lang = i18n.normalize(lang)
    operations = []
    for spec in registry.all_operations():
        item = spec.describe()
        item["category_label"] = i18n.category_label(spec.category, lang)
        item["summary"] = i18n.t(spec.summary, lang) if spec.summary else ""
        operations.append(item)
    return operations


def validate_steps(steps: List[Dict[str, Any]]) -> None:
    """Check that history steps have the Core pipeline v2 step shape (raises ValueError).

    Unknown operations are not rejected here: an incompatible step is kept and reported later.
    """
    from databroom.core import pipeline_io

    document = {
        "format": pipeline_io.FORMAT_NAME,
        "version": pipeline_io.FORMAT_VERSION,
        "steps": [{key: step.get(key) for key in ("function", "args", "kwargs")} for step in steps],
    }
    pipeline_io.migrate(document)


# ---------------------------------------------------------------------------
# Datasets: loading, running steps and previews
# ---------------------------------------------------------------------------

class CoreOperationError(Exception):
    """Core could not load a file or run a step. ``message`` comes from Core (English)."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


# Pickle files can run code when they are loaded: not offered by the GUI.
_EXCLUDED_TYPES = {"pickle"}


def importable_extensions() -> Dict[str, str]:
    """File extension -> Core file type, for the files the GUI can import."""
    from databroom.core import file_io

    return {ext: kind for ext, kind in file_io.EXTENSION_TO_TYPE.items() if kind not in _EXCLUDED_TYPES}


def file_type_of(path: str) -> Optional[str]:
    from pathlib import Path

    return importable_extensions().get(Path(path).suffix.lower())


def load(path: str, file_type: str, read_options: Dict[str, Any], engine: str = "auto"):
    """Read a file with Core (engine chosen by Core from the file size). Returns an opaque frame."""
    import warnings

    from databroom.core.broom import Broom

    if file_type in _EXCLUDED_TYPES:
        raise CoreOperationError("unsupported_file", f"{file_type} files cannot be imported")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            return Broom.from_file(path, file_type=file_type, engine=engine, **read_options)
    except Exception as exc:  # Core reports parser errors with many exception types
        raise CoreOperationError("load_failed", str(exc)) from exc


def apply_step(frame, function: str, args: List[Any], kwargs: Dict[str, Any]) -> Dict[str, Any]:
    """Run one registered operation on ``frame`` and return its reproducible step (pipeline v2 shape)."""
    from databroom.core import pipeline_io

    if not registry.exists(function):
        raise CoreOperationError("unknown_operation", f"Unknown operation: {function}")
    try:
        frame.apply(function, *args, **kwargs)
    except Exception as exc:  # validation (OperationError, TypeError) or engine errors
        raise CoreOperationError("operation_failed", str(exc)) from exc
    return pipeline_io.normalize_record(pipeline_io.clean_step(frame.get_history()[-1]))


def replay(path: str, file_type: str, read_options: Dict[str, Any], steps: List[Dict[str, Any]],
           engine: str = "auto"):
    """Rebuild a dataset from its source by running its enabled steps in order."""
    frame = load(path, file_type, read_options, engine)
    for index, step in enumerate(steps):
        if not step.get("enabled", True):
            continue
        try:
            apply_step(frame, step["function"], list(step.get("args") or []), dict(step.get("kwargs") or {}))
        except CoreOperationError as exc:
            raise CoreOperationError("replay_failed", f"Step {index + 1} ({step['function']}): {exc.message}") from exc
    return frame


def preview(frame, limit: int) -> Dict[str, Any]:
    """Columns (name, dtype, missing), the first ``limit`` rows as JSON values, and the full shape."""
    import json

    from databroom.core import engine as eng

    df = frame.get_df()
    rows, cols = eng.shape(df)
    names = [str(name) for name in eng.columns(df)]
    missing = eng.missing_counts(df)
    dtypes = eng.column_dtypes(df)
    sample = eng.to_pandas(eng.head(df, limit))
    data = json.loads(sample.to_json(orient="values", date_format="iso", default_handler=str)) if rows else []
    return {
        "engine": frame.engine,
        "total_rows": rows,
        "total_columns": cols,
        "shown_rows": len(data),
        "columns": [
            {"name": name, "dtype": dtype, "missing": int(missing.get(original, 0))}
            for name, dtype, original in zip(names, dtypes, eng.columns(df))
        ],
        "rows": data,
    }
