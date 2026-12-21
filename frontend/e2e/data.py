"""Writes the files the end-to-end tests import into the folder given. Files already there are kept."""

import sys
from pathlib import Path
from typing import Callable

import pandas as pd

#: Rows of the large file: more than the 1,000,000 above which the app proposes working on the first 100,000.
LARGE_ROWS = 1_200_000


def sales() -> pd.DataFrame:
    """Twelve sales; the fourth row repeats the first."""
    return pd.DataFrame({
        "cliente": ["Ana", "Luis", "Marta", "Ana", "Pedro", "Sofía", "Juan", "Lucía", "Diego", "Elena", "Raúl", "Nora"],
        "ciudad": ["Cali", "Bogotá", "Medellín", "Cali", "Cali", "Pasto", "Bogotá", "Cali", "Neiva", "Tunja", "Cali",
                   "Ibagué"],
        "monto": [120, 80, 250, 120, 40, 310, 95, 60, 180, 75, 220, 130],
    })


def write(folder: Path, name: str, make: Callable[[Path], None]) -> None:
    path = folder / name
    if path.exists():
        return
    partial = path.with_name(f".{path.stem}.partial{path.suffix}")
    make(partial)
    partial.replace(path)


def main(folder: Path) -> None:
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


if __name__ == "__main__":
    main(Path(sys.argv[1]))
