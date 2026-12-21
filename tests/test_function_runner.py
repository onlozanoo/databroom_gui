"""GUI-042-003: users' functions run in a process of their own, with a time limit, and only tables come back."""

import datetime as dt
import decimal
import pickle
import threading
import time
import uuid

import numpy as np
import pandas as pd
import polars as pl
import pytest

from databroom_gui.services import function_runner, table_transfer
from databroom_gui.services.function_runner import Cancellation, FunctionFailed, FunctionStopped, time_limit


@pytest.fixture(scope="module")
def functions():
    runner = function_runner.FunctionRunner()
    yield runner
    runner.shutdown()


def code(body, engine="pandas"):
    lines = "\n".join(f"    {line}" for line in body.split("\n"))
    source = f"import pandas as pd\nimport polars as pl\n\n\ndef f(df: {engine}.DataFrame) -> {engine}.DataFrame:\n"
    return f"{source}{lines}\n".replace("pandas.DataFrame", "pd.DataFrame").replace("polars.DataFrame", "pl.DataFrame")


def run(functions, body, table=None, engine="pandas", **params):
    table = pd.DataFrame({"n": [1, 2]}) if table is None else table
    return functions.run(table, code(body, engine), params, "f")


def gone(process):
    for _ in range(50):
        if process.poll() is not None:
            return True
        time.sleep(0.1)
    return False


PANDAS_TYPES = pd.DataFrame({
    "int": [1, 2], "float": [1.5, np.nan], "bool": [True, False], "text": ["a", None],
    "mixed": [1, "x"], "lists": [[1], [2, 3]], "dicts": [{"a": 1}, {}], "sets": [{1}, {2}],
    "nullable": pd.array([1, None], dtype="Int64"), "real": pd.array([1.5, None], dtype="Float64"),
    "flag": pd.array([True, None], dtype="boolean"), "string": pd.array(["a", None], dtype="string"),
    "category": pd.Categorical(["a", "b"], categories=["b", "a"], ordered=True),
    "when": pd.to_datetime(["2024-01-01", None]), "zone": pd.to_datetime(["2024-01-01", None]).tz_localize("UTC"),
    "madrid": pd.to_datetime(["2024-01-01", "2024-07-01"]).tz_localize("Europe/Madrid"),
    "delta": pd.to_timedelta(["1D", None]), "period": pd.period_range("2024-01", periods=2, freq="M"),
    "interval": pd.interval_range(0, 2), "sparse": pd.arrays.SparseArray([0, 1]),
    "dates": [dt.date(2024, 1, 1), None], "times": [dt.time(1, 2), None],
    "moments": [pd.Timestamp("2024-01-01"), pd.NaT],
    "money": [decimal.Decimal("1.10"), None], "ids": [uuid.UUID(int=1), None], "bytes": [b"a", b"b"],
    "arrays": [np.array([1, 2]), np.array(["x"])], "scalars": [np.int32(1), np.float32(2)], "na": [pd.NA, 1],
})
POLARS_TYPES = pl.DataFrame({
    "int": [1, None], "text": ["a", None], "when": [dt.datetime(2024, 1, 1), None], "date": [dt.date(2024, 1, 1), None],
    "time": [dt.time(1, 2), None], "delta": [dt.timedelta(days=1), None], "lists": [[1], None],
    "struct": [{"a": 1, "b": "x"}, None], "money": [decimal.Decimal("1.10"), None], "bytes": [b"a", None],
    "nothing": [None, None],
}, schema_overrides={"money": pl.Decimal(38, 2)}).with_columns(
    category=pl.Series(["x", "y"], dtype=pl.Categorical), enum=pl.Series(["x", "y"], dtype=pl.Enum(["y", "x"])),
    zone=pl.Series([dt.datetime(2024, 1, 1)] * 2).dt.replace_time_zone("Europe/Madrid"))


def test_every_type_of_pandas_survives(functions):
    result = run(functions, "return df", PANDAS_TYPES).table
    assert result.dtypes.to_dict() == PANDAS_TYPES.dtypes.to_dict()
    for name in PANDAS_TYPES:
        assert repr(result[name].tolist()) == repr(PANDAS_TYPES[name].tolist()), name


def test_every_type_of_polars_survives(functions):
    result = run(functions, "return df", POLARS_TYPES, "polars").table
    assert result.schema == POLARS_TYPES.schema and result.equals(POLARS_TYPES)


def test_the_data_is_converted_to_the_engine_of_the_function_and_back(functions):
    body = "assert isinstance(df, pl.DataFrame)\nreturn df.with_columns(m=pl.col('n') * 2)"
    result = run(functions, body, None, "polars")
    assert isinstance(result.table, pd.DataFrame) and result.table["m"].tolist() == [2, 4]


def test_what_it_prints_is_returned(functions):
    result = run(functions, "print('año', len(df))\nimport sys\nprint('two', file=sys.stderr)\nreturn df")
    assert result.output == "año 2\ntwo\n"


def test_errors_say_the_line(functions):
    with pytest.raises(FunctionFailed) as failed:
        run(functions, "print('before')\ndf['x'] = df['missing']\nreturn df")
    assert "missing" in failed.value.message and failed.value.line == 7
    assert "Traceback" not in failed.value.message and failed.value.output == "before\n"


@pytest.mark.parametrize("body, message", [
    ("import os\nos._exit(3)", "closed its process (exit code 3)"),
    ("import sys\nsys.exit()", "tried to close the program"),
    ("return 3", "must return a pandas DataFrame"),
    ("class Thing:\n    pass\ndf['x'] = [Thing(), Thing()]\nreturn df", "convert"),
    ("df['x'] = [pd.read_csv, print]\nreturn df", "convert them to text"),
    ("import not_a_package", "'not_a_package' is not installed"),
])
def test_results_that_are_not_a_table_are_refused(functions, body, message):
    with pytest.raises(FunctionFailed, match="(?s).*" + message.replace("(", r"\(").replace(")", r"\)")):
        run(functions, body)


class Bad:
    def __init__(self, *call):
        self.call = call

    def __reduce__(self):
        return self.call


@pytest.mark.parametrize("call", [(print, ("ran",)), (getattr, (dt.date, "today")), (pd.read_pickle, ("x",)),
                                  (np.load, ("x",)), (pd.ExcelFile, ("x",)), (eval, ("1",))])
def test_a_pickle_that_runs_code_is_refused(tmp_path, call):
    for bad in (Bad(*call), pd.DataFrame({"x": [Bad(*call)]})):
        (tmp_path / table_transfer.PANDAS).write_bytes(pickle.dumps(bad))
        with pytest.raises(table_transfer.TransferError, match="cannot be kept in a table"):
            table_transfer.read(tmp_path, own=False)


def test_the_time_limit_kills_everything_it_started(functions, tmp_path):
    marker = tmp_path / "child"
    body = (f"import subprocess, sys, time\nsubprocess.Popen([sys.executable, '-c', \"import time; time.sleep(4); "
            f"open({str(marker)!r}, 'w')\"])\nprint('started', flush=True)\nwhile True:\n    pass").replace("\\\\", "/")
    started = time.monotonic()
    with time_limit(60), time_limit(3), pytest.raises(FunctionStopped) as stopped:
        run(functions, body)
    assert stopped.value.code == "function_timed_out" and stopped.value.seconds == 3
    assert stopped.value.output == "started\n"
    assert time.monotonic() - started < 10 and not functions.active()
    time.sleep(max(0, 8 - (time.monotonic() - started)))
    assert not marker.exists()


def test_giving_up_stops_only_its_runs_and_the_ones_to_come(functions):
    cancellation, ended = Cancellation(), []

    def start(owner, body):
        with time_limit(30, owner):
            try:
                ended.append(run(functions, body).table["n"].tolist())
            except FunctionStopped as exc:
                ended.append(exc.code)

    threads = [threading.Thread(target=start, args=call) for call in (
        (cancellation, "import time\ntime.sleep(60)"), (None, "import time\ntime.sleep(3)\nreturn df"))]
    for thread in threads:
        thread.start()
    deadline = time.monotonic() + 20
    while len(functions.active()) < 2 and time.monotonic() < deadline:
        time.sleep(0.05)
    functions.give_up(cancellation)
    for thread in threads:
        thread.join(30)
    assert ended == ["function_cancelled", [1, 2]]
    start(cancellation, "return df")
    assert ended[-1] == "function_cancelled" and not functions.active()


def test_the_function_does_not_see_the_input_of_the_app_nor_its_modules(functions, tmp_path):
    (tmp_path / "pandas.py").write_text("raise SystemExit('taken from the project')")
    (tmp_path / "data.txt").write_text("from the project")
    functions.working_folder = tmp_path
    try:
        body = ("import sys\ntry:\n    input()\nexcept EOFError:\n    print('no input')\n"
                "print(open('data.txt').read())\n"
                "try:\n    import script_runner\nexcept ImportError:\n    print('hidden')\nreturn df")
        assert run(functions, body).output == "no input\nfrom the project\nhidden\n"
    finally:
        functions.working_folder = None


def test_every_run_has_a_clean_process(functions):
    body = "import os\ndf['pid'] = os.getpid()\nassert not hasattr(pd, 'mine')\npd.mine = 1\nreturn df"
    assert run(functions, body).table["pid"][0] != run(functions, body).table["pid"][0]


def test_closing_the_app_leaves_no_process():
    runner = function_runner.FunctionRunner()
    runner.warm()
    spare = runner._spare.process
    runner.shutdown()
    assert gone(spare)
    with pytest.raises(FunctionStopped):
        run(runner, "return df")
    runner.start()
    assert run(runner, "return df").table["n"].tolist() == [1, 2]
    runner.shutdown()
