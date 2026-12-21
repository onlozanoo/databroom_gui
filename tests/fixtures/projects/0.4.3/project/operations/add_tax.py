import pandas as pd
from databroom.custom import Column


def add_tax(df: pd.DataFrame, column: Column, rate: float = 0.19) -> pd.DataFrame:
    """Add a column with the tax included."""
    df[column + "_with_tax"] = df[column] * (1 + rate)
    return df
