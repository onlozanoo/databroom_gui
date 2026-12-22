"""Writes the files the end-to-end tests import into the folder given. Files already there are kept.

With ``--million`` it also writes ``millon.csv``, the 1,000,000 rows of the measurements (``npm run perf``).
"""

import sys
from pathlib import Path
from typing import Callable

import numpy as np
import pandas as pd

#: Rows of the large file: more than the 1,000,000 above which the app proposes working on the first 100,000.
LARGE_ROWS = 1_200_000
#: Rows of the measurements: all of them are worked on (not more than 1,000,000).
MILLION = 1_000_000


def sales() -> pd.DataFrame:
    """Twelve sales; the fourth row repeats the first."""
    return pd.DataFrame({
        "cliente": ["Ana", "Luis", "Marta", "Ana", "Pedro", "Sofía", "Juan", "Lucía", "Diego", "Elena", "Raúl", "Nora"],
        "ciudad": ["Cali", "Bogotá", "Medellín", "Cali", "Cali", "Pasto", "Bogotá", "Cali", "Neiva", "Tunja", "Cali",
                   "Ibagué"],
        "monto": [120, 80, 250, 120, 40, 310, 95, 60, 180, 75, 220, 130],
    })


def million() -> pd.DataFrame:
    """A million sales with seven columns of several types. One row in a hundred repeats the one before it, so
    removing duplicates leaves 990,000."""
    i = np.arange(MILLION)
    source = np.where(i % 100 == 99, i - 1, i)  # the row each one copies
    return pd.DataFrame({
        "id": source,
        "fecha": (np.datetime64("2020-01-01") + (source % 1461)).astype(str),
        "cliente": np.char.add("cliente_", (source % 20_000).astype(str)),
        "ciudad": np.array(["Cali", "Bogotá", "Medellín", "Pasto", "Neiva", "Tunja", "Ibagué", "Cúcuta"])[source % 8],
        "monto": ((source * 7919) % 100_000) / 100,
        "cantidad": source % 50 + 1,
        "activo": source % 3 != 0,
    })


def write(folder: Path, name: str, make: Callable[[Path], None]) -> None:
    path = folder / name
    if path.exists():
        return
    partial = path.with_name(f".{path.stem}.partial{path.suffix}")
    make(partial)
    partial.replace(path)


def main(folder: Path, measurements: bool = False) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    data = sales()
    write(folder, "ventas.csv", lambda path: data.to_csv(path, index=False))
    write(folder, "ventas.pkl", lambda path: data.to_pickle(path))

    def excel(path: Path) -> None:
        with pd.ExcelWriter(path, engine="openpyxl") as book:
            data.head(5).to_excel(book, sheet_name="Enero", index=False)
            data.tail(7).to_excel(book, sheet_name="Febrero", index=False)

    write(folder, "ventas.xlsx", excel)
    # semicolons and latin-1: read with the default options it is one column
    write(folder, "clientes.csv", lambda path: data.to_csv(path, index=False, sep=";", encoding="latin-1"))
    # numbers in "code" until row 12000 (polars guesses types from the first rows), then a text: polars cannot
    # read it directly, pandas can
    write(folder, "codigos.csv", lambda path: pd.DataFrame({
        "id": range(13000),
        "code": [str(i % 7) if i < 12000 else "n/d" for i in range(13000)],
        "amount": [(i * 37) % 101 for i in range(13000)],
    }).to_csv(path, index=False))
    write(folder, "grande.csv", lambda path: pd.DataFrame({
        "id": range(LARGE_ROWS),
        "grupo": [("a", "b", "c", "d")[i % 4] for i in range(LARGE_ROWS)],
        "valor": [i % 100 for i in range(LARGE_ROWS)],
    }).to_csv(path, index=False))
    # a folder that is imported whole: two separators, a sheet each book has in another place, and a subfolder
    batch = folder / "lote"
    (batch / "2024").mkdir(parents=True, exist_ok=True)
    write(batch, "enero.csv", lambda path: data.head(5).to_csv(path, index=False, sep=";"))
    write(batch, "febrero.csv", lambda path: data.tail(7).to_csv(path, index=False, sep=";"))
    write(batch, "marzo.csv", lambda path: data.to_csv(path, index=False))
    write(batch, "libro.xlsx", excel)
    write(batch, "roto.json", lambda path: path.write_text("{esto no es json", encoding="utf-8"))
    write(batch, "ventas.pkl", lambda path: data.to_pickle(path))
    write(batch / "2024", "enero.csv", lambda path: data.head(3).to_csv(path, index=False, sep=";"))
    if measurements:
        write(folder, "millon.csv", lambda path: million().to_csv(path, index=False))


if __name__ == "__main__":
    main(Path(sys.argv[1]), "--million" in sys.argv[2:])
