// GET /api/operations and the node catalog of a few operations, generated from Databroom Core 1.0.2.
import type { Operation } from "../api/types";

export const NODE_PARAMS: Record<string, string[]> = {
  "drop_columns": [
    "columns"
  ],
  "filter_rows": [
    "where",
    "keep"
  ],
  "handle_missing": [
    "strategy",
    "columns",
    "value",
    "group_by",
    "order_by",
    "add_indicator",
    "indicator_suffix"
  ],
  "rename_columns": [
    "mapping"
  ],
  "join": [
    "on",
    "left_on",
    "right_on",
    "how",
    "validate",
    "suffix",
    "max_rows",
    "indicator"
  ],
  "validate": [
    "checks",
    "mode",
    "group_by",
    "prefix"
  ],
  "reconcile": [
    "keys",
    "right_keys",
    "compare",
    "tolerance",
    "relative",
    "mode"
  ]
};

export const NODE_OPERATIONS = [
  {
    "name": "drop_columns",
    "category": "selection",
    "kind": "transform",
    "summary": "Drop the specified columns.",
    "preset": false,
    "legacy": true,
    "order_sensitive": false,
    "row_local": true,
    "params": [
      {
        "name": "columns",
        "kind": "columns",
        "required": true,
        "default": null,
        "choices": [],
        "nullable": false,
        "help": "Columns to operate on",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": null,
    "category_label": "Selection",
    "title": "Drop columns",
    "description": "Removes the given columns and keeps the rest.",
    "deprecated_by": null
  },
  {
    "name": "filter_rows",
    "category": "selection",
    "kind": "transform",
    "summary": "Keep (or drop) the observations that satisfy a condition. Missing values never satisfy it.",
    "preset": false,
    "legacy": false,
    "order_sensitive": false,
    "row_local": true,
    "params": [
      {
        "name": "where",
        "kind": "condition",
        "required": true,
        "default": null,
        "choices": [],
        "nullable": false,
        "help": "Condition: expression ('age >= 18 and region in [\"N\", \"S\"]') or DSL",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "keep",
        "kind": "bool",
        "required": false,
        "default": true,
        "choices": [],
        "nullable": false,
        "help": "True: keep the rows that satisfy it; False: drop them",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "where": "amount > 0 and status in ['A', 'B']"
    },
    "category_label": "Selection",
    "title": "Filter observations",
    "description": "Keeps (or drops) the rows that satisfy a condition written as an expression.",
    "deprecated_by": null
  },
  {
    "name": "handle_missing",
    "category": "cleaning",
    "kind": "transform",
    "summary": "Identify, impute or exclude missing values (null and NaN).",
    "preset": false,
    "legacy": false,
    "order_sensitive": true,
    "row_local": false,
    "params": [
      {
        "name": "strategy",
        "kind": "choice",
        "required": true,
        "default": null,
        "choices": [
          "drop_any",
          "drop_all",
          "value",
          "mean",
          "median",
          "mode",
          "ffill",
          "bfill"
        ],
        "nullable": false,
        "help": "drop_any / drop_all: exclude rows; value / mean / median / mode / ffill / bfill: impute",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "columns",
        "kind": "columns",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Columns to treat (all if omitted)",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "value",
        "kind": "any",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Replacement value (strategy='value')",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "group_by",
        "kind": "columns",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Compute mean/median/mode or fill within groups",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "order_by",
        "kind": "columns",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Order for ffill / bfill (the output order does not change)",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "add_indicator",
        "kind": "bool",
        "required": false,
        "default": false,
        "choices": [],
        "nullable": false,
        "help": "Add <col>_missing columns before imputing",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "indicator_suffix",
        "kind": "str",
        "required": false,
        "default": "_missing",
        "choices": [],
        "nullable": false,
        "help": "Suffix of the indicator columns",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "strategy": "median",
      "columns": [
        "income"
      ],
      "group_by": [
        "segment"
      ]
    },
    "category_label": "Cleaning",
    "title": "Handle missing values",
    "description": "Identifies, imputes or excludes missing values (empty, None or NaN) with the chosen strategy.",
    "deprecated_by": null
  },
  {
    "name": "rename_columns",
    "category": "structure",
    "kind": "transform",
    "summary": "Rename several variables at once (the resulting names must be unique).",
    "preset": false,
    "legacy": false,
    "order_sensitive": false,
    "row_local": true,
    "params": [
      {
        "name": "mapping",
        "kind": "mapping",
        "required": true,
        "default": null,
        "choices": [],
        "nullable": false,
        "help": "{current_name: new_name}",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "mapping": {
        "Cust ID": "customer_id",
        "Amt": "amount"
      }
    },
    "category_label": "Structure",
    "title": "Rename variables",
    "description": "Renames several columns at once with a {current: new} dictionary.",
    "deprecated_by": null
  },
  {
    "name": "join",
    "category": "integration",
    "kind": "integration",
    "summary": "Join with another dataset by keys (missing keys never match); cross join = cartesian product.",
    "preset": false,
    "legacy": false,
    "order_sensitive": false,
    "row_local": false,
    "params": [
      {
        "name": "other",
        "kind": "dataset",
        "required": true,
        "default": null,
        "choices": [],
        "nullable": false,
        "help": "Alias of the dataset to join with",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "on",
        "kind": "columns",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Keys with the same name in both",
        "min": null,
        "max": null,
        "must_exist": false,
        "ui": {}
      },
      {
        "name": "left_on",
        "kind": "columns",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Keys of the current dataset",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "right_on",
        "kind": "columns",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Keys of the other dataset",
        "min": null,
        "max": null,
        "must_exist": false,
        "ui": {}
      },
      {
        "name": "how",
        "kind": "choice",
        "required": false,
        "default": "left",
        "choices": [
          "inner",
          "left",
          "right",
          "outer",
          "cross",
          "semi",
          "anti"
        ],
        "nullable": false,
        "help": "inner, left, right, outer, cross (Cartesian product), semi, anti",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "validate",
        "kind": "choice",
        "required": false,
        "default": "m:m",
        "choices": [
          "1:1",
          "1:m",
          "m:1",
          "m:m"
        ],
        "nullable": false,
        "help": "Expected cardinality: 1:1, 1:m, m:1 or m:m (error if not met)",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "suffix",
        "kind": "str",
        "required": false,
        "default": "_right",
        "choices": [],
        "nullable": false,
        "help": "Suffix for repeated columns of the other dataset",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "max_rows",
        "kind": "int",
        "required": false,
        "default": 10000000,
        "choices": [],
        "nullable": false,
        "help": "Abort if the result would exceed this many rows (protects against exploding joins)",
        "min": 0,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "indicator",
        "kind": "new_column",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Column with both / left_only / right_only",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "other": "clients",
      "on": [
        "client_id"
      ],
      "how": "left",
      "validate": "m:1"
    },
    "category_label": "Integration",
    "title": "Join datasets",
    "description": "Joins the current dataset with another one by keys: left, inner, right, outer, semi, anti or Cartesian product.",
    "deprecated_by": null
  },
  {
    "name": "validate",
    "category": "validation",
    "kind": "validation",
    "summary": "Evaluate data-quality and consistency rules (uniqueness, completeness, domains, formats, ...).",
    "preset": false,
    "legacy": false,
    "order_sensitive": false,
    "row_local": false,
    "params": [
      {
        "name": "checks",
        "kind": "list",
        "required": true,
        "default": null,
        "choices": [],
        "nullable": false,
        "help": "List of rules {'type': ..., ...}; types: not_null, completeness, unique, in_set, range, regex, dtype, rule, temporal_order, monotonic, compare, referential",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "mode",
        "kind": "choice",
        "required": false,
        "default": "flag",
        "choices": [
          "flag",
          "failures",
          "summary"
        ],
        "nullable": false,
        "help": "flag: one indicator per row; failures: rows that fail; summary: statistics per rule",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "group_by",
        "kind": "columns",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Break the summary down by these variables",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "prefix",
        "kind": "str",
        "required": false,
        "default": "chk_",
        "choices": [],
        "nullable": false,
        "help": "Prefix of the indicator columns",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "output",
        "kind": "str",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Store the result as a dataset with this name and leave the data unchanged",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "checks": [
        {
          "type": "unique",
          "columns": [
            "loan_id"
          ]
        },
        {
          "type": "not_null",
          "columns": [
            "balance",
            "rate"
          ]
        },
        {
          "type": "range",
          "column": "rate",
          "min": 0,
          "max": 1
        },
        {
          "type": "compare",
          "a": "pd_model",
          "b": "pd_recalc",
          "tolerance": 1e-06
        }
      ],
      "mode": "summary",
      "output": "validation_report"
    },
    "category_label": "Validation",
    "title": "Validate quality rules",
    "description": "Evaluates rules without changing the data: uniqueness, completeness, missing values, domains, ranges, formats, types, business rules, temporal order, monotonicity, calculation comparison and referential integrity.",
    "deprecated_by": null
  },
  {
    "name": "reconcile",
    "category": "validation",
    "kind": "validation",
    "summary": "Reconcile records with another source by keys: presence on each side and value differences.",
    "preset": false,
    "legacy": false,
    "order_sensitive": false,
    "row_local": false,
    "params": [
      {
        "name": "other",
        "kind": "dataset",
        "required": true,
        "default": null,
        "choices": [],
        "nullable": false,
        "help": "Dataset to reconcile with",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "keys",
        "kind": "columns",
        "required": true,
        "default": null,
        "choices": [],
        "nullable": false,
        "help": "Keys (same names in both, unless right_keys)",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "right_keys",
        "kind": "columns",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Keys of the other dataset if they differ",
        "min": null,
        "max": null,
        "must_exist": false,
        "ui": {}
      },
      {
        "name": "compare",
        "kind": "columns",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Columns to compare (the common ones by default)",
        "min": null,
        "max": null,
        "must_exist": false,
        "ui": {}
      },
      {
        "name": "tolerance",
        "kind": "float",
        "required": false,
        "default": 0.0,
        "choices": [],
        "nullable": false,
        "help": "Tolerated absolute difference (numeric)",
        "min": 0,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "relative",
        "kind": "bool",
        "required": false,
        "default": false,
        "choices": [],
        "nullable": false,
        "help": "Tolerance relative to the other dataset's value",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "mode",
        "kind": "choice",
        "required": false,
        "default": "detail",
        "choices": [
          "detail",
          "mismatches",
          "summary"
        ],
        "nullable": false,
        "help": "Shape of the result",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "output",
        "kind": "str",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Store the result as a dataset with this name and leave the data unchanged",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "other": "system_b",
      "keys": [
        "account"
      ],
      "compare": [
        "balance"
      ],
      "tolerance": 0.01,
      "mode": "summary",
      "output": "reconciliation"
    },
    "category_label": "Validation",
    "title": "Reconcile with another source",
    "description": "Compares record by record with another source by keys: whether it is in both and whether the values match (with a tolerance).",
    "deprecated_by": null
  }
] as unknown as Operation[];
