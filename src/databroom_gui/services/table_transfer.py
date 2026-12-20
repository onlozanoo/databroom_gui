"""Tables that go to a child process and come back, as files.

pandas tables are pickled, which keeps every type; polars tables use Arrow files. Reading a pickle can run code, so
what a user's function returns is read with :class:`_TableReader`, which only builds tables and the kinds of values
a table holds. Anything else is an error that names it."""

import pickle
from pathlib import Path
from typing import Any, Tuple

PANDAS, POLARS = "table.pickle", "table.arrow"  # file names


class TransferError(Exception):
    """The table cannot be written or read back."""


def write(table: Any, folder: Path) -> None:
    """Write a pandas or polars table in ``folder``."""
    try:
        if type(table).__module__.split(".")[0] == "polars":
            table.write_ipc(folder / POLARS)
        else:
            with open(folder / PANDAS, "wb") as handle:
                pickle.dump(table, handle, protocol=5)
    except OSError:
        raise
    except Exception as exc:  # each library has its own errors for values it cannot write
        raise TransferError(f"the table holds values that cannot be kept ({exc}): convert them to text, numbers or "
                            "dates") from exc


def read(folder: Path, own: bool) -> Any:
    """The table of ``folder``. ``own``: the app wrote it (otherwise only known types are accepted)."""
    if (folder / POLARS).is_file():
        import polars as pl

        return pl.read_ipc((folder / POLARS).read_bytes())  # not from the file, which is deleted right after
    with open(folder / PANDAS, "rb") as handle:
        return pickle.load(handle) if own else _TableReader(handle).load()


# Modules whose classes can be in a table (a class of theirs, never a function)
_CLASS_MODULES = ("pandas.core.arrays", "pandas.core.dtypes", "pandas.core.indexes", "pandas.core.internals",
                  "pandas._libs", "numpy.dtypes")  # internal parts of a table
_VALUE_MODULES = ("numpy", "pandas", "pandas.arrays", "pandas.core.frame", "pandas.core.series")  # see _is_value
# What else the pickles of pandas, numpy and pyarrow name
_KNOWN = {
    "pandas": {"NA", "NaT"},
    "pandas.core.flags": {"Flags"},
    "pandas.core.indexes.base": {"_new_Index", "Index"},
    "pandas.core.indexes.datetimes": {"_new_DatetimeIndex", "DatetimeIndex"},
    "pandas.core.internals.blocks": {"new_block", "new_block_2d"},
    "pandas._libs.internals": {"_unpickle_block"},
    "pandas._libs.missing": {"NA"},
    "pandas._libs.tslibs.nattype": {"_nat_unpickle"},
    "pandas._libs.tslibs.timestamps": {"_unpickle_timestamp"},
    "pandas._libs.tslibs.timedeltas": {"_timedelta_unpickle"},
    "pandas._libs.tslibs.offsets": {"to_offset"},
    "numpy.core.multiarray": {"_reconstruct", "scalar"},
    "numpy.core.numeric": {"_frombuffer"},
    "pyarrow.lib": {"py_buffer", "_restore_array", "type_for_alias", "chunked_array", "field", "struct", "list_",
                    "large_list", "map_", "dictionary", "timestamp", "time32", "time64", "duration", "decimal128",
                    "decimal256", "binary", "DataType", "Field", "ListType", "StructType", "DictionaryType"},
    "datetime": {"datetime", "date", "time", "timedelta", "timezone"},
    "decimal": {"Decimal"},
    "fractions": {"Fraction"},
    "uuid": {"UUID"},
    "collections": {"OrderedDict"},
    "zoneinfo": {"ZoneInfo", "ZoneInfo._unpickle"},
    "pytz": {"_UTC", "_p", "FixedOffset"},
    "dateutil.tz.tz": {"tzutc", "tzlocal", "tzfile", "tzoffset"},
    "builtins": {"set", "frozenset", "bytearray", "complex", "slice", "range"},
    "_codecs": {"encode"},
}


class _TableReader(pickle.Unpickler):
    def find_class(self, module: str, name: str) -> Any:
        known = module.replace("numpy._core", "numpy.core")
        if name in _KNOWN.get(known, ()):
            return super().find_class(module, name)
        if (module, name) == ("builtins", "getattr"):
            return _zone_reader
        if "." not in name:
            inner = any(known == item or known.startswith(item + ".") for item in _CLASS_MODULES)
            if inner and name.startswith("__pyx_unpickle_"):
                return super().find_class(module, name)  # how the compiled classes of pandas are rebuilt
            found = super().find_class(module, name) if inner or module in _VALUE_MODULES else None
            if isinstance(found, type) and (inner or _is_value(found)):
                return found
        raise TransferError(f"the function returned values of the type {module}.{name}, which cannot be kept in a "
                            "table: convert them to text, numbers or dates")


def _zone_reader(owner: Any, name: str) -> Any:
    """Time zones are read with ``getattr(ZoneInfo, "_unpickle")``: that one and no other."""
    from zoneinfo import ZoneInfo

    if owner is ZoneInfo and name == "_unpickle":
        return ZoneInfo._unpickle
    raise TransferError("the function returned values of a type which cannot be kept in a table: convert them to "
                        "text, numbers or dates")


def _is_value(found: type) -> bool:
    """Whether a public class of numpy or pandas is a table, a part of it or a value."""
    import numpy as np
    import pandas as pd

    return issubclass(found, (np.generic, np.ndarray, np.dtype, pd.DataFrame, pd.Series, pd.Index, pd.Interval,
                              pd.Timestamp, pd.Timedelta, pd.Period, pd.offsets.BaseOffset,
                              pd.api.extensions.ExtensionArray, pd.api.extensions.ExtensionDtype)) \
        and not issubclass(found, np.memmap)


def size(table: Any) -> Tuple[int, int]:
    return int(table.shape[0]), int(table.shape[1])
