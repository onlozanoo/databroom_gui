import type { TFunction } from "i18next";

import type { Engine } from "../api/types";
import type { NewFunction } from "./store";

const PANDAS = (title: string, about: string, name: string, column: string, text: string, comment: string) => `"""${title}

${about}"""
import pandas as pd

from databroom.custom import Column


def ${name}(df: pd.DataFrame, ${column}: Column, ${text}: str = "") -> pd.DataFrame:
    # ${comment}
    df[${column}] = df[${column}].astype("string") + ${text}
    return df
`;

const POLARS = (title: string, about: string, name: string, column: string, text: string, comment: string) => `"""${title}

${about}"""
import polars as pl

from databroom.custom import Column


def ${name}(df: pl.DataFrame, ${column}: Column, ${text}: str = "") -> pl.DataFrame:
    # ${comment}
    return df.with_columns(pl.col(${column}).cast(pl.String) + ${text})
`;

/** A new operation to start from, written for the kind of table of the active dataset. */
export function newFunction(t: TFunction, language: string, engine: Engine = "pandas"): NewFunction {
  const names = language === "es" ? ["mi_operacion", "columna", "texto"] : ["my_operation", "column", "text"];
  const write = engine === "polars" ? POLARS : PANDAS;
  const code = write(t("own.templateTitle"), t("own.templateAbout"), names[0], names[1], names[2], t("own.templateComment"));
  return { scope: null, name: null, project: null, code, saved: "", base: null };
}
