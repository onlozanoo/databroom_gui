// Subset of GET /api/operations?lang=es generated from Databroom Core 0.7.1 (real metadata for tests).
import type { Operation } from "../api/types";

export const OPERATIONS: Operation[] = [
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
        "help": "Condición: expresión ('edad >= 18 and region in [\"N\", \"S\"]') o DSL",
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
        "help": "True: conservar las filas que cumplen; False: eliminarlas",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "where": "amount > 0 and status in ['A', 'B']"
    },
    "category_label": "Selección",
    "title": "Filtrar observaciones",
    "description": "Conserva (o elimina) las filas que cumplen una condición escrita como expresión.",
    "deprecated_by": null
  },
  {
    "name": "select_columns",
    "category": "selection",
    "kind": "transform",
    "summary": "Select variables by name, type category or name pattern (keep or drop them).",
    "preset": false,
    "legacy": false,
    "order_sensitive": false,
    "row_local": true,
    "params": [
      {
        "name": "columns",
        "kind": "columns",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Columnas explícitas (en este orden)",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "dtypes",
        "kind": "list",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Categorías de tipo: numeric, integer, float, text, boolean, datetime, category",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "pattern",
        "kind": "str",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Expresión regular sobre el nombre de la columna",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "mode",
        "kind": "choice",
        "required": false,
        "default": "keep",
        "choices": [
          "keep",
          "drop"
        ],
        "nullable": false,
        "help": "keep: conservar solo la selección; drop: eliminarla",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "dtypes": [
        "numeric"
      ],
      "mode": "keep"
    },
    "category_label": "Selección",
    "title": "Seleccionar variables",
    "description": "Conserva o elimina columnas elegidas por nombre, por tipo de dato (numéricas, texto, fechas...) o por un patrón en su nombre.",
    "deprecated_by": null
  },
  {
    "name": "remove_empty_rows",
    "category": "cleaning",
    "kind": "transform",
    "summary": "Remove rows that are empty based on a threshold of non-null values.",
    "preset": false,
    "legacy": true,
    "order_sensitive": false,
    "row_local": true,
    "params": [
      {
        "name": "threshold",
        "kind": "float",
        "required": false,
        "default": 0.9,
        "choices": [],
        "nullable": false,
        "help": "Proporción mínima de valores no faltantes (0 a 1)",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": null,
    "category_label": "Limpieza",
    "title": "Eliminar filas vacías (original)",
    "description": "Elimina las filas con demasiados valores faltantes según un umbral.",
    "deprecated_by": null
  },
  {
    "name": "replace_values",
    "category": "cleaning",
    "kind": "transform",
    "summary": "Substitute or recode values (replace / map semantics).",
    "preset": false,
    "legacy": false,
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
        "help": "Columnas sobre las que se opera",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "mapping",
        "kind": "any",
        "required": true,
        "default": null,
        "choices": [],
        "nullable": false,
        "help": "{viejo: nuevo} o lista de pares [[viejo, nuevo], ...]",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "match",
        "kind": "choice",
        "required": false,
        "default": "exact",
        "choices": [
          "exact",
          "substring",
          "regex"
        ],
        "nullable": false,
        "help": "exact: valores completos; substring / regex: reemplazo dentro del texto",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "unmapped",
        "kind": "choice",
        "required": false,
        "default": "keep",
        "choices": [
          "keep",
          "null",
          "default"
        ],
        "nullable": false,
        "help": "Valores sin correspondencia: conservar (replace), nulo (map) o 'default'",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "default",
        "kind": "any",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Valor por defecto",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "columns": [
        "status"
      ],
      "mapping": {
        "A": "Active",
        "I": "Inactive"
      },
      "unmapped": "default",
      "default": "Other"
    },
    "category_label": "Limpieza",
    "title": "Sustituir o recodificar valores",
    "description": "Cambia valores según un diccionario {valor actual: valor nuevo}, completo o dentro del texto.",
    "deprecated_by": null
  },
  {
    "name": "normalize_keys",
    "category": "standardization",
    "kind": "transform",
    "summary": "Homologate identifiers: text type, trimmed, same case, without accents / separators, zero padded",
    "preset": true,
    "legacy": false,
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
        "help": "Columnas sobre las que se opera",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "case",
        "kind": "choice",
        "required": false,
        "default": "upper",
        "choices": [
          "upper",
          "lower",
          "keep"
        ],
        "nullable": false,
        "help": "Mayúsculas (upper), minúsculas (lower) o sin cambio (keep)",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "strip",
        "kind": "bool",
        "required": false,
        "default": true,
        "choices": [],
        "nullable": false,
        "help": "Quitar espacios al inicio y al final",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "remove_accents",
        "kind": "bool",
        "required": false,
        "default": true,
        "choices": [],
        "nullable": false,
        "help": "Quitar acentos",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "remove",
        "kind": "str",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Regex de caracteres a eliminar, p. ej. '[^A-Za-z0-9]'",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "zfill",
        "kind": "int",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Rellenar con ceros a la izquierda hasta n caracteres",
        "min": 1,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "to_text",
        "kind": "bool",
        "required": false,
        "default": true,
        "choices": [],
        "nullable": false,
        "help": "Convertir primero a texto (p. ej. llaves numéricas)",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "columns": [
        "customer_id"
      ],
      "remove": "[^A-Za-z0-9]",
      "zfill": 10
    },
    "category_label": "Estandarización",
    "title": "Homologar identificadores",
    "description": "Deja las llaves en un formato único: texto, sin espacios, mismo uso de mayúsculas, sin acentos y, si se pide, sin caracteres no deseados y con ceros a la izquierda.",
    "deprecated_by": null
  },
  {
    "name": "clean_columns",
    "category": "structure",
    "kind": "transform",
    "summary": "Comprehensive column cleaning with all operations enabled by default.",
    "preset": false,
    "legacy": true,
    "order_sensitive": false,
    "row_local": false,
    "params": [
      {
        "name": "remove_empty",
        "kind": "bool",
        "required": false,
        "default": true,
        "choices": [],
        "nullable": false,
        "help": "Eliminar las filas / columnas vacías",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "empty_threshold",
        "kind": "float",
        "required": false,
        "default": 0.9,
        "choices": [],
        "nullable": false,
        "help": "Proporción de faltantes a partir de la cual una columna se considera vacía",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "snake_case",
        "kind": "bool",
        "required": false,
        "default": true,
        "choices": [],
        "nullable": false,
        "help": "Convertir a snake_case",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "remove_accents",
        "kind": "bool",
        "required": false,
        "default": true,
        "choices": [],
        "nullable": false,
        "help": "Quitar acentos",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": null,
    "category_label": "Estructuración",
    "title": "Limpiar nombres de columnas (original)",
    "description": "Normaliza los nombres de columna (snake_case, sin acentos ni espacios) y elimina columnas vacías.",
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
        "help": "{nombre_actual: nombre_nuevo}",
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
    "category_label": "Estructuración",
    "title": "Renombrar variables",
    "description": "Cambia el nombre de varias columnas a la vez con un diccionario {actual: nuevo}.",
    "deprecated_by": null
  },
  {
    "name": "sort_rows",
    "category": "structure",
    "kind": "transform",
    "summary": "Sort observations (stable: ties keep their previous order).",
    "preset": false,
    "legacy": false,
    "order_sensitive": false,
    "row_local": false,
    "params": [
      {
        "name": "by",
        "kind": "columns",
        "required": true,
        "default": null,
        "choices": [],
        "nullable": false,
        "help": "Columnas de ordenamiento, en orden de prioridad",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "descending",
        "kind": "any",
        "required": false,
        "default": false,
        "choices": [],
        "nullable": false,
        "help": "true/false o una lista por columna",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "nulls_last",
        "kind": "bool",
        "required": false,
        "default": true,
        "choices": [],
        "nullable": false,
        "help": "Faltantes al final",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "by": [
        "customer_id",
        "date"
      ],
      "descending": [
        false,
        true
      ]
    },
    "category_label": "Estructuración",
    "title": "Ordenar observaciones",
    "description": "Ordena las filas por una o varias columnas, ascendente o descendente.",
    "deprecated_by": null
  },
  {
    "name": "standardize_column_names",
    "category": "structure",
    "kind": "transform",
    "summary": "Legacy function - Use clean_columns() instead.",
    "preset": false,
    "legacy": true,
    "order_sensitive": false,
    "row_local": true,
    "params": [],
    "example": null,
    "category_label": "Estructuración",
    "title": "Estandarizar nombres de columnas (obsoleta)",
    "description": "Versión antigua de la limpieza de nombres de columna.",
    "deprecated_by": "clean_columns"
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
        "help": "Alias del dataset con el que se cruza",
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
        "help": "Llaves con el mismo nombre en ambos",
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
        "help": "Llaves del dataset actual",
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
        "help": "Llaves del otro dataset",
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
        "help": "inner, left, right, outer, cross (producto cartesiano), semi, anti",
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
        "help": "Cardinalidad esperada: 1:1, 1:m, m:1 o m:m (error si no se cumple)",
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
        "help": "Sufijo para columnas repetidas del otro dataset",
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
        "help": "Aborta si el resultado superaría estas filas (protege de cruces explosivos)",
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
        "help": "Columna con both / left_only / right_only",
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
    "category_label": "Integración",
    "title": "Cruzar conjuntos de datos",
    "description": "Une el dataset actual con otro por llaves: left, inner, right, outer, semi, anti o cruce cartesiano.",
    "deprecated_by": null
  },
  {
    "name": "derive",
    "category": "transformation",
    "kind": "transform",
    "summary": "Create or replace variables from expressions (arithmetic, math, dates, text, conditions).",
    "preset": false,
    "legacy": false,
    "order_sensitive": false,
    "row_local": true,
    "params": [
      {
        "name": "expressions",
        "kind": "mapping",
        "required": true,
        "default": null,
        "choices": [],
        "nullable": false,
        "help": "{columna: expresión}; cada expresión puede usar las columnas creadas antes",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "zero_division",
        "kind": "choice",
        "required": false,
        "default": "null",
        "choices": [
          "null",
          "inf",
          "error"
        ],
        "nullable": false,
        "help": "División por cero: null (faltante), inf (IEEE) o error",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "expressions": {
        "margin": "(revenue - cost) / revenue",
        "big": "revenue > 1000"
      }
    },
    "category_label": "Transformación",
    "title": "Crear variables con fórmulas",
    "description": "Crea o reemplaza columnas a partir de expresiones aritméticas, lógicas, matemáticas o de fechas.",
    "deprecated_by": null
  },
  {
    "name": "case_when",
    "category": "transformation",
    "kind": "transform",
    "summary": "Conditional classification: first matching rule wins (np.select / CASE WHEN)",
    "preset": true,
    "legacy": false,
    "order_sensitive": false,
    "row_local": true,
    "params": [
      {
        "name": "alias",
        "kind": "new_column",
        "required": true,
        "default": null,
        "choices": [],
        "nullable": false,
        "help": "Nombre de la columna resultado",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "rules",
        "kind": "list",
        "required": true,
        "default": null,
        "choices": [],
        "nullable": false,
        "help": "[{'when': condición, 'then': valor | {'column': c} | {'expr': e}}, ...]",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      },
      {
        "name": "default",
        "kind": "any",
        "required": false,
        "default": null,
        "choices": [],
        "nullable": true,
        "help": "Valor si ninguna regla se cumple (faltante si se omite)",
        "min": null,
        "max": null,
        "must_exist": true,
        "ui": {}
      }
    ],
    "example": {
      "alias": "risk",
      "rules": [
        {
          "when": "score < 500",
          "then": "high"
        },
        {
          "when": "score < 700",
          "then": "medium"
        }
      ],
      "default": "low"
    },
    "category_label": "Transformación",
    "title": "Clasificación condicional",
    "description": "Asigna un valor según reglas evaluadas en orden: gana la primera que se cumple.",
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
        "help": "Lista de reglas {'type': ..., ...}; tipos: not_null, completeness, unique, in_set, range, regex, dtype, rule, temporal_order, monotonic, compare, referential",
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
        "help": "flag: indicador por fila; failures: filas que incumplen; summary: estadísticas por regla",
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
        "help": "Desagregar el resumen por estas variables",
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
        "help": "Prefijo de las columnas indicadoras",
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
        "help": "Guardar el resultado como dataset con este nombre y dejar los datos sin cambios",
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
    "category_label": "Validación",
    "title": "Validar reglas de calidad",
    "description": "Evalúa reglas sin modificar los datos: unicidad, completitud, faltantes, dominios, rangos, formatos, tipos, reglas de negocio, orden temporal, monotonía, comparación de cálculos e integridad referencial.",
    "deprecated_by": null
  }
];
