"""The example project of the guide of the Pipeline Builder: a small shop, the same in each language.

One workflow for each subject of ``docs/wiki/pipeline-builder``, and one that puts them all together."""

from kit import Project, loop, node, note, source, step

NAME = {"en": "Pipeline Builder example", "es": "Ejemplo del Pipeline Builder"}

TEXTS = {
    "en": {
        # tables and columns
        "sales": "sales", "customers": "customers", "goals": "goals", "payments": "payments", "march": "march",
        "april": "april",
        "sale": "sale", "date": "date", "customer": "customer", "product": "product", "units": "units",
        "amount": "amount", "name": "name", "city": "city", "segment": "segment", "goal": "goal",
        "discount": "discount",
        "coffee": "Coffee", "tea": "Tea", "mug": "Mug", "person": "Person", "company": "Company",
        # what the workflows make
        "total": "total", "price": "price", "month": "month", "n_sales": "n_sales", "group": "group",
        "percent": "percent",
        "minimum": "minimum", "average": "average", "top": "top", "by": "by", "taxed": "with_tax", "rate": "rate",
        "sales_by_city": "sales_by_city", "city_totals": "city_totals", "spring": "spring", "rules": "rules",
        "differences": "differences", "checked": "checked", "big": "big_sales", "above": "above_average",
        "twice": "twice_the_minimum", "thank": "to_thank", "call": "to_call", "report": "report", "best": "best_sales",
        "records": "records", "counts": "sales_from", "months": "months", "clean": "clean_sales",
        "last_month": "last_full_month", "closing": "closing", "behind": "behind", "to_check": "to_check",
        # names of nodes and cases
        "l_valid": "Valid sales", "l_unique": "No repeated sales", "l_price": "Price of each unit",
        "l_city": "Add the city", "l_name": "Add the name",
        "l_total": "Total by city", "l_sort": "From most to least", "l_both": "March and April",
        "l_product": "Total by product",
        "l_rules": "Rules of the sales", "l_short": "What matters of each one", "l_against": "Against the payments",
        "l_ready": "Is it ready?",
        "l_minimum": "From the minimum", "l_average": "Average amount", "l_above": "Above the average",
        "l_twice": "From twice the minimum", "l_customer": "Total by customer", "l_reached": "Was the goal met?",
        "l_thank": "Those who bought most", "l_call": "Those who bought least", "l_which": "Which report?",
        "l_by_city": "By city", "l_by_product": "By product", "l_name_city": "City as group",
        "l_name_product": "Product as group",
        "l_chosen": "The one that ran", "l_each_city": "Each city", "l_top": "Highest amount",
        "l_best": "Its best sale",
        "l_say": "Say how it went", "l_each_from": "Each minimum", "l_from": "From that amount", "l_count": "How many",
        "l_each_month": "Each month", "l_sum": "Sum of the month", "l_enough": "Is April complete?",
        "l_goal": "Add the goal", "l_percent": "How much of the goal", "l_lowest": "Lowest percentage",
        "l_all_met": "Did all of them get there?", "l_behind": "Those that did not", "l_tell": "One line for each city",
        "p_clean": "Clean sales",
        "r_rows": "It has rows", "r_unique": "No sale is repeated", "r_positive": "Every amount is above zero",
        "r_enough": "At least 4 sales",
        "says_city": "{city}: {n} sales, {total:,} in all",
        "says_goal": "{city}: {total:,} of {goal:,} ({percent:.0f} %)",
        "v_city": "city", "v_minimum": "amount_from", "v_month": "month", "month_3": "March", "month_4": "April",
        "d_minimum": "Sales below it do not count as big", "d_goal": "What the shop wants to sell",
        "d_by": "What the report is about", "d_needed": "Percentage of the goal that is enough",
        "needed": "needed", "target": "target",
        # workflows and their notes
        "by_city": "Sales by city",
        "by_city_note": "How many sales each city has.\n"
                        "“Start from the beginning”, in the guide, builds it step by step.",
        "w_combine": "Clean and combine", "w_checks": "Check the data", "w_values": "Parameters and values",
        "w_if": "If: the goal", "w_switch": "Switch: the report", "w_loops": "Loops", "w_reuse": "Reuse steps",
        "w_backup": "If a step fails", "w_closing": "Close the month",
        "n_combine": "On the left, a clean table and its totals.\n"
        "On the right, two files of the same kind, one under the other.",
        "n_checks": "Three ways of checking the same sales. Only the Assert can stop the workflow.",
        "n_values": "The same filter three times. Each one takes its limit from another place.",
        "n_if": "Change the parameter “target” to 400 and run it: the other branch runs.",
        "n_switch": "Change the parameter “by” to “product” and run it: the report is another one.",
        "n_loops": "Three loops: by groups, by values and by tables.\nDouble click on one to see it inside.",
        "n_reuse": "A saved pipeline and a function. The function does not run until you review it.",
        "n_backup": "April has 3 sales, and the rule asks for 4. That is why March is used.",
        "n_closing": "# Close the month\n\nCleans, checks, compares with the payments and says how each city did.",
        "function": '"""Add the tax\n\nA column with the amount and its tax."""\n'
                    "import pandas as pd\nfrom databroom.custom import Column, NewColumn\n\n\n"
                    "def add_tax(df: pd.DataFrame, column: Column, rate: float = 0.19, "
                    'name: NewColumn = "with_tax") -> pd.DataFrame:\n'
                    '    """Args:\n        column: the column with the amount\n        rate: the tax, as 0.19\n'
                    '        name: the column to create\n    """\n'
                    "    df[name] = (df[column] * (1 + rate)).round(2)\n    return df\n",
        "f_name": "add_tax", "f_column": "column", "f_rate": "rate",
    },
    "es": {
        "sales": "ventas", "customers": "clientes", "goals": "metas", "payments": "cobros", "march": "marzo",
        "april": "abril",
        "sale": "venta", "date": "fecha", "customer": "cliente", "product": "producto", "units": "unidades",
        "amount": "importe", "name": "nombre", "city": "ciudad", "segment": "segmento", "goal": "meta",
        "discount": "descuento",
        "coffee": "Café", "tea": "Té", "mug": "Taza", "person": "Particular", "company": "Empresa",
        "total": "total", "price": "precio", "month": "mes", "n_sales": "n_ventas", "group": "grupo",
        "percent": "porcentaje",
        "minimum": "minimo", "average": "media", "top": "mayor", "by": "por", "taxed": "con_iva", "rate": "tasa",
        "sales_by_city": "ventas_por_ciudad", "city_totals": "total_por_ciudad", "spring": "primavera",
        "rules": "reglas",
        "differences": "diferencias", "checked": "revisadas", "big": "ventas_grandes", "above": "sobre_la_media",
        "twice": "el_doble_del_minimo", "thank": "para_agradecer", "call": "para_llamar", "report": "informe",
        "best": "mejores_ventas", "records": "records", "counts": "ventas_desde", "months": "meses",
        "clean": "ventas_limpias", "last_month": "ultimo_mes_completo", "closing": "cierre", "behind": "por_debajo",
        "to_check": "por_revisar",
        "l_valid": "Ventas válidas", "l_unique": "Sin ventas repetidas", "l_price": "Precio de cada unidad",
        "l_city": "Añadir la ciudad", "l_name": "Añadir el nombre", "l_total": "Total por ciudad",
        "l_sort": "De más a menos",
        "l_both": "Marzo y abril", "l_product": "Total por producto",
        "l_rules": "Reglas de las ventas", "l_short": "Lo que importa de cada una", "l_against": "Contra los cobros",
        "l_ready": "¿Está lista?",
        "l_minimum": "Desde el mínimo", "l_average": "Importe medio", "l_above": "Por encima de la media",
        "l_twice": "Desde el doble del mínimo", "l_customer": "Total por cliente", "l_reached": "¿Se llegó a la meta?",
        "l_thank": "Quienes más compraron", "l_call": "Quienes menos compraron", "l_which": "¿Qué informe?",
        "l_by_city": "Por ciudad", "l_by_product": "Por producto", "l_name_city": "Ciudad como grupo",
        "l_name_product": "Producto como grupo",
        "l_chosen": "El que se ejecutó", "l_each_city": "Cada ciudad", "l_top": "Importe más alto",
        "l_best": "Su mejor venta", "l_say": "Decir cómo fue", "l_each_from": "Cada mínimo",
        "l_from": "Desde ese importe", "l_count": "Cuántas hay", "l_each_month": "Cada mes", "l_sum": "Suma del mes",
        "l_enough": "¿Abril está completo?",
        "l_goal": "Añadir la meta", "l_percent": "Cuánto de la meta", "l_lowest": "Porcentaje más bajo",
        "l_all_met": "¿Llegaron todas?", "l_behind": "Las que no llegaron", "l_tell": "Una línea por ciudad",
        "p_clean": "Limpiar ventas",
        "r_rows": "Tiene filas", "r_unique": "Ninguna venta repetida", "r_positive": "Todo importe es mayor que cero",
        "r_enough": "Al menos 4 ventas",
        "says_city": "{ciudad}: {n} ventas, {total:,} en total",
        "says_goal": "{ciudad}: {total:,} de {meta:,} ({porcentaje:.0f} %)",
        "v_city": "ciudad", "v_minimum": "importe_desde", "v_month": "mes", "month_3": "Marzo", "month_4": "Abril",
        "d_minimum": "Las ventas menores no cuentan como grandes", "d_goal": "Lo que la tienda quiere vender",
        "d_by": "De qué trata el informe", "d_needed": "Porcentaje de la meta que basta",
        "needed": "necesario", "target": "objetivo",
        "by_city": "Ventas por ciudad",
        "by_city_note": "Cuántas ventas tiene cada ciudad.\n"
                        "«Empezar desde cero», en la guía, lo construye paso a paso.",
        "w_combine": "Limpiar y combinar", "w_checks": "Comprobar los datos", "w_values": "Parámetros y valores",
        "w_if": "If: la meta", "w_switch": "Switch: el informe", "w_loops": "Bucles", "w_reuse": "Reutilizar pasos",
        "w_backup": "Si un paso falla", "w_closing": "Cierre del mes",
        "n_combine": "A la izquierda, una tabla limpia y sus totales.\n"
        "A la derecha, dos archivos iguales, uno debajo del otro.",
        "n_checks": "Tres formas de comprobar las mismas ventas. Solo el Assert puede detener el workflow.",
        "n_values": "El mismo filtro tres veces. Cada uno toma su límite de un sitio distinto.",
        "n_if": "Cambia el parámetro «objetivo» a 400 y ejecútalo: va por la otra rama.",
        "n_switch": "Cambia el parámetro «por» a «producto» y ejecútalo: el informe es otro.",
        "n_loops": "Tres bucles: por grupos, por valores y por tablas.\nHaz doble clic en uno para verlo por dentro.",
        "n_reuse": "Un pipeline guardado y una función. La función no se ejecuta hasta que la revises.",
        "n_backup": "Abril tiene 3 ventas y la regla pide 4. Por eso se usa marzo.",
        "n_closing": "# Cierre del mes\n\nLimpia, comprueba, compara con los cobros y dice cómo fue cada ciudad.",
        "function": '"""Añadir el IVA\n\nUna columna con el importe y su IVA."""\n'
                    "import pandas as pd\nfrom databroom.custom import Column, NewColumn\n\n\n"
                    "def anadir_iva(df: pd.DataFrame, columna: Column, tasa: float = 0.19, "
                    'nombre: NewColumn = "con_iva") -> pd.DataFrame:\n'
                    '    """Args:\n        columna: la columna con el importe\n        tasa: el IVA, como 0.19\n'
                    '        nombre: la columna que se crea\n    """\n'
                    "    df[nombre] = (df[columna] * (1 + tasa)).round(2)\n    return df\n",
        "f_name": "anadir_iva", "f_column": "columna", "f_rate": "tasa",
    },
}

#: Two sales are twice (3 and 10) and one has an impossible amount (7): 14 rows, 12 sales, 11 that count.
SALES = [
    (1, "2026-01-05", 101, "coffee", 2, 30), (2, "2026-01-08", 102, "tea", 1, 12),
    (3, "2026-01-12", 103, "coffee", 5, 75), (3, "2026-01-12", 103, "coffee", 5, 75),
    (4, "2026-01-15", 101, "mug", 2, 24), (5, "2026-01-20", 104, "coffee", 1, 15),
    (6, "2026-01-27", 105, "tea", 3, 36), (7, "2026-02-02", 102, "mug", 1, -12),
    (8, "2026-02-06", 103, "tea", 2, 24), (9, "2026-02-11", 106, "coffee", 4, 60),
    (10, "2026-02-14", 101, "coffee", 1, 15), (10, "2026-02-14", 101, "coffee", 1, 15),
    (11, "2026-02-20", 104, "mug", 3, 36), (12, "2026-02-25", 105, "coffee", 2, 30),
]
CUSTOMERS = [
    (101, "Ana", "Cali", "person"), (102, "Luis", "Bogotá", "person"), (103, "Marta", "Cali", "company"),
    (104, "Pedro", "Medellín", "person"), (105, "Sofía", "Bogotá", "company"), (106, "Juan", "Cali", "person"),
]
GOALS = [("Cali", 200), ("Bogotá", 100), ("Medellín", 50)]
#: Sale 4 was paid with another amount, sale 9 was not, and there is a payment (20) of no sale.
PAYMENTS = [(1, 30), (2, 12), (3, 75), (4, 20), (5, 15), (6, 36), (8, 24), (10, 15), (11, 36), (12, 30), (20, 18)]
#: Two loose files. In March sale 14 is twice, and Data Cleaning takes it out; April has one column more.
MARCH = [(13, "2026-03-03", "coffee", 2, 30), (14, "2026-03-10", "mug", 1, 12), (14, "2026-03-10", "mug", 1, 12),
         (15, "2026-03-17", "tea", 4, 48), (16, "2026-03-26", "coffee", 3, 45)]
APRIL = [(17, "2026-04-02", "tea", 1, 12, 0), (18, "2026-04-15", "coffee", 6, 81, 9),
    (19, "2026-04-28", "mug", 2, 24, 0)]


def build(project: Project, language: str) -> None:
    t = TEXTS[language]

    def columns(*names):
        return [t[name] for name in names]

    project.table("sales", t["sales"], columns("sale", "date", "customer", "product", "units", "amount"),
                  [(*row[:3], t[row[3]], *row[4:]) for row in SALES])
    project.table("customers", t["customers"], columns("customer", "name", "city", "segment"),
                  [(*row[:3], t[row[3]]) for row in CUSTOMERS])
    project.table("goals", t["goals"], columns("city", "goal"), GOALS)
    project.table("payments", t["payments"], columns("sale", "amount"), PAYMENTS)
    project.table("march", t["march"], columns("sale", "date", "product", "units", "amount"),
                  [(*row[:2], t[row[2]], *row[3:]) for row in MARCH], steps=[("drop_duplicates", {})])
    project.table("april", t["april"], columns("sale", "date", "product", "units", "amount", "discount"),
                  [(*row[:2], t[row[2]], *row[3:]) for row in APRIL])
    project.pipeline(t["p_clean"], "sales", [("drop_duplicates", {}), ("filter_rows", {"where": f"{t['amount']} > 0"})])
    project.function(t["function"])
    for workflow in (_by_city, _combine, _checks, _values, _if, _switch, _loops, _reuse, _backup, _closing):
        workflow(project, t)


def _sum(t: dict, *by: str) -> dict:
    """The parameters of the total of the amounts by some columns."""
    return {"group_by": [t[name] for name in by],
            "aggs": [{"column": t["amount"], "func": "sum", "alias": t["total"]}]}


def _measure(measure: str, column: str = "", kind: str = "integer") -> dict:
    return {"measure": measure, **({"column": column} if column else {}), "type": kind}


def _by_city(project: Project, t: dict) -> None:
    """The one of the quick start: ``docs/wiki/pipeline-builder/*/quick-start.md`` builds the same graph."""
    sales, customers = source(t["sales"], (0, 0)), source(t["customers"], (1, 2))
    project.workflow("sales-by-city", t["by_city"], [
        sales, customers,
        step("unique", "drop_duplicates", (0, 1)),
        step("valid", "filter_rows", (0, 2), where=f"{t['amount']} > 0"),
        step("with_city", "join", (0.5, 3), on=[t["customer"]]),
        step("count", "value_counts", (0.5, 4), columns=[t["city"]]),
        node("out", "output", (0.5, 5), name=t["sales_by_city"]),
    ], [
        (sales["id"], "unique"), ("unique", "valid"), ("valid", "with_city:left"), (customers["id"], "with_city:right"),
        ("with_city", "count"), ("count", "out"),
    ], notes=[note("about", t["by_city_note"], (1, 0))])


def _combine(project: Project, t: dict) -> None:
    """``transform-and-combine.md``"""
    sales, customers = source(t["sales"], (0, 0)), source(t["customers"], (1, 3))
    march, april = source(t["march"], (2.5, 0)), source(t["april"], (3.5, 0))
    project.workflow("clean-and-combine", t["w_combine"], [
        sales, customers, march, april,
        step("unique", "drop_duplicates", (0, 1), t["l_unique"]),
        step("valid", "filter_rows", (0, 2), t["l_valid"], where=f"{t['amount']} > 0"),
        step("price", "derive", (0, 3), t["l_price"], expressions={t["price"]: f"{t['amount']} / {t['units']}"}),
        step("with_city", "join", (0.5, 4), t["l_city"], on=[t["customer"]], validate="m:1"),
        step("total", "aggregate", (0.5, 5), t["l_total"], **_sum(t, "city")),
        step("sorted", "sort_rows", (0.5, 6), t["l_sort"], by=[t["total"]], descending=True),
        node("out_city", "output", (0.5, 7), name=t["city_totals"]),
        step("both", "concat", (3, 1), t["l_both"], align="union"),
        step("by_product", "aggregate", (3, 2), t["l_product"], **_sum(t, "product")),
        node("out_spring", "output", (3, 3), name=t["spring"]),
    ], [
        (sales["id"], "unique"), ("unique", "valid"), ("valid", "price"), ("price", "with_city:left"),
        (customers["id"], "with_city:right"), ("with_city", "total"), ("total", "sorted"), ("sorted", "out_city"),
        (march["id"], "both:inputs"), (april["id"], "both:inputs"), ("both", "by_product"),
        ("by_product", "out_spring"),
    ], notes=[note("about", t["n_combine"], (1.25, 0), size=(260, 130))])


def _checks(project: Project, t: dict) -> None:
    """``checks.md``"""
    sales, payments = source(t["sales"], (0.5, 0)), source(t["payments"], (2, 1))
    unique = {"type": "unique", "columns": [t["sale"]], "name": t["r_unique"]}
    positive = {"type": "rule", "expr": f"{t['amount']} > 0", "name": t["r_positive"]}
    project.workflow("checks", t["w_checks"], [
        sales, payments,
        step("rules", "validate", (-0.5, 1), t["l_rules"], checks=[unique, positive], mode="summary"),
        step("short", "keep_columns", (-0.5, 2), t["l_short"], columns=["check", "n_rows", "n_failed", "passed"]),
        node("out_rules", "output", (-0.5, 3), name=t["rules"]),
        project.of_pipeline("clean", t["p_clean"], (0.5, 1)),
        step("against", "reconcile", (1.5, 2), t["l_against"], keys=[t["sale"]], compare=[t["amount"]],
            mode="mismatches"),
        node("out_differences", "output", (1.5, 3), name=t["differences"]),
        node("ready", "assert", (0.5, 2), t["l_ready"], checks=[
            {"type": "table", "name": t["r_rows"], "expr": "n_rows > 0", "severity": "critical"},
            {**unique, "limits": {"critical": 0}}, {**positive, "limits": {"critical": 0}},
        ], bindings={"n_rows": _measure("size")}),
        node("out_checked", "output", (0.5, 3), name=t["checked"]),
    ], [
        (sales["id"], "rules"), ("rules", "short"), ("short", "out_rules"), (sales["id"], "clean"),
        ("clean", "against:left"),
        (payments["id"], "against:right"), ("against", "out_differences"), ("clean", "ready"), ("ready", "out_checked"),
    ], notes=[note("about", t["n_checks"], (1.5, -0.2))])


def _values(project: Project, t: dict) -> None:
    """``parameters-and-values.md``"""
    sales = source(t["sales"], (1, 0))

    def filtered(node_id, where, label, name, origin):
        return step(node_id, "filter_rows", where, label, where=f"{t['amount']} >= {name}", bindings={name: origin})

    project.workflow("parameters", t["w_values"], [
        sales, project.of_pipeline("clean", t["p_clean"], (1, 1)),
        filtered("from_parameter", (0, 3), t["l_minimum"], t["minimum"], {"parameter": t["minimum"]}),
        filtered("from_expression", (1, 3), t["l_twice"], t["minimum"], {"expression": f"{t['minimum']} * 2"}),
        node("average", "value", (2.5, 2), t["l_average"], **_measure("mean", t["amount"], "float")),
        filtered("from_step", (2, 3), t["l_above"], t["average"], {"node": "average"}),
        node("out_big", "output", (0, 4.6), name=t["big"]), node("out_twice", "output", (1, 4.6), name=t["twice"]),
        node("out_above", "output", (2, 4.6), name=t["above"]),
    ], [
        (sales["id"], "clean"), ("clean", "from_parameter"), ("clean", "from_expression"), ("clean", "average"),
        ("clean", "from_step"), ("from_parameter", "out_big"), ("from_expression", "out_twice"),
        ("from_step", "out_above"),
    ], notes=[note("about", t["n_values"], (-0.25, 0))], parameters=[
        {"id": t["minimum"], "type": "float", "default": 30, "min": 0, "description": t["d_minimum"]}])


def _if(project: Project, t: dict) -> None:
    """``decisions.md``, If"""
    sales, customers = source(t["sales"], (0, 0)), source(t["customers"], (1, 1))
    project.workflow("if", t["w_if"], [
        sales, customers, project.of_pipeline("clean", t["p_clean"], (0, 1)),
        step("with_name", "join", (0.5, 2), t["l_name"], on=[t["customer"]]),
        step("total", "aggregate", (0.5, 3), t["l_customer"], **_sum(t, "name")),
        node("reached", "if", (0.5, 4), t["l_reached"], condition=f"{t['total']} >= {t['target']}", bindings={
            t["total"]: _measure("sum", t["total"]), t["target"]: {"parameter": t["target"]}}),
        step("most", "filter_rows", (0, 5.25), t["l_thank"], where=f"{t['total']} >= 60"),
        step("least", "filter_rows", (1, 5.25), t["l_call"], where=f"{t['total']} < 60"),
        node("out_thank", "output", (0, 6.25), name=t["thank"]), node("out_call", "output", (1, 6.25), name=t["call"]),
    ], [
        (sales["id"], "clean"), ("clean", "with_name:left"), (customers["id"], "with_name:right"),
        ("with_name", "total"),
        ("total", "reached"), ("reached:true", "most"), ("reached:false", "least"), ("most", "out_thank"),
        ("least", "out_call"),
    ], notes=[note("about", t["n_if"], (1.5, 3))], parameters=[
        {"id": t["target"], "type": "float", "default": 300, "min": 0, "description": t["d_goal"]}])


def _switch(project: Project, t: dict) -> None:
    """``decisions.md``, Switch and Select"""
    sales, customers = source(t["sales"], (0, 0)), source(t["customers"], (1, 1))
    ways = ("city", "product")
    project.workflow("switch", t["w_switch"], [
        sales, customers, project.of_pipeline("clean", t["p_clean"], (0, 1)),
        step("with_city", "join", (0.5, 2), t["l_city"], on=[t["customer"]]),
        node("which", "switch", (0.5, 3), t["l_which"], mode="value",
             cases=[{"id": way, "label": t[f"l_by_{way}"], "values": [t[way]]} for way in ways],
             bindings={"value": {"parameter": t["by"]}}),
        *(step(f"by_{way}", "aggregate", (at, 4.25), t[f"l_by_{way}"], **_sum(t, way)) for at, way in enumerate(ways)),
        *(step(f"name_{way}", "rename_column", (at, 5.25), t[f"l_name_{way}"], old=t[way], new=t["group"])
          for at, way in enumerate(ways)),
        node("chosen", "select", (0.5, 6.25), t["l_chosen"]), node("out", "output", (0.5, 7.25), name=t["report"]),
    ], [
        (sales["id"], "clean"), ("clean", "with_city:left"), (customers["id"], "with_city:right"),
        ("with_city", "which"),
        *((f"which:case:{way}", f"by_{way}") for way in ways), *((f"by_{way}", f"name_{way}") for way in ways),
        *((f"name_{way}", "chosen:inputs") for way in ways), ("chosen", "out"),
    ], notes=[note("about", t["n_switch"], (1.5, 2))], parameters=[
        {"id": t["by"], "type": "string", "default": t["city"], "choices": [t["city"], t["product"]],
         "description": t["d_by"]}])


def _loops(project: Project, t: dict) -> None:
    """``loops.md``"""
    sales, customers = source(t["sales"], (0, 0)), source(t["customers"], (1, 1))
    march, april = source(t["march"], (2.5, 1)), source(t["april"], (3.5, 1))
    amount, rows = t["amount"], node("round", "loop_input", (0, 0))
    each_city = loop("each_city", (0, 3), t["l_each_city"], {"kind": "groups", "column": t["city"], "type": "string"},
                     t["v_city"], [
        rows, node("top", "value", (2, 1), t["l_top"], **_measure("max", amount)),
        step("best", "filter_rows", (0, 2), t["l_best"], where=f"{amount} == {t['top']}",
            bindings={t["top"]: {"node": "top"}}),
        node("best_out", "output", (0, 3), name=t["best"]),
        node("records", "collection", (1, 2.8), **{"name": t["records"], "as": "dict", "type": "integer"},
             bindings={"value": {"node": "top"}}),
        node("say", "show", (-1, 1), t["l_say"], text=t["says_city"], bindings={
            t["v_city"]: {"parameter": t["v_city"]}, "n": _measure("size"), "total": _measure("sum", amount)}),
    ], [("round", "top"), ("round", "best"), ("best", "best_out"), ("round", "say")])
    each_from = loop("each_from", (1, 3), t["l_each_from"],
        {"kind": "values", "type": "integer", "values": [20, 40, 60]},
                     t["v_minimum"], [
        rows, step("from", "filter_rows", (0, 1), t["l_from"], where=f"{amount} >= {t['v_minimum']}",
                   bindings={t["v_minimum"]: {"parameter": t["v_minimum"]}}),
        step("count", "value_counts", (0, 2), t["l_count"], columns=[t["city"]]),
        node("count_out", "output", (0, 3), name=t["counts"], shape="columns", keys=[t["city"]], value="count"),
    ], [("round", "from"), ("from", "count"), ("count", "count_out")])
    each_month = loop("each_month", (3, 3), t["l_each_month"], {
        "kind": "tables", "names": {f"{march['id']}:dataset": t["month_3"], f"{april['id']}:dataset": t["month_4"]}},
        t["v_month"], [
        rows, step("sum", "aggregate", (0, 1), t["l_sum"], aggs=_sum(t)["aggs"]),
        node("sum_out", "output", (0, 2), name=t["months"], round_column=t["month"]),
    ], [("round", "sum"), ("sum", "sum_out")])
    project.workflow("loops", t["w_loops"], [
        sales, customers, march, april, project.of_pipeline("clean", t["p_clean"], (0, 1)),
        step("with_city", "join", (0.5, 2), t["l_city"], on=[t["customer"]]),
        each_city, each_from, each_month,
        node("out_best", "output", (0, 4.5), name=t["best"]), node("out_counts", "output", (1, 4.5), name=t["counts"]),
        node("out_months", "output", (3, 4.5), name=t["months"]),
    ], [
        (sales["id"], "clean"), ("clean", "with_city:left"), (customers["id"], "with_city:right"),
        ("with_city", "each_city"), ("with_city", "each_from"), ("each_city:out:best_out", "out_best"),
        ("each_from:out:count_out", "out_counts"), (march["id"], "each_month:inputs"),
        (april["id"], "each_month:inputs"),
        ("each_month:out:sum_out", "out_months"),
    ], notes=[note("about", t["n_loops"], (1.5, 0))])


def _reuse(project: Project, t: dict) -> None:
    """``reuse.md``"""
    sales = source(t["sales"], (0, 0))
    project.workflow("reuse", t["w_reuse"], [
        sales, project.of_pipeline("clean", t["p_clean"], (0, 1)),
        node("out_clean", "output", (-0.5, 2), name=t["clean"]),
        step("by_product", "aggregate", (0.5, 2), t["l_product"], **_sum(t, "product")),
        project.of_function("tax", t["f_name"], (0.5, 3), **{t["f_column"]: t["total"], t["f_rate"]: 0.1}),
        node("out_tax", "output", (0.5, 4.8), name=t["taxed"]),
    ], [
        (sales["id"], "clean"), ("clean", "out_clean"), ("clean", "by_product"), ("by_product", "tax"),
        ("tax", "out_tax"),
    ],
        notes=[note("about", t["n_reuse"], (1, 0))], error_policy="fail_branch")


def _backup(project: Project, t: dict) -> None:
    """``running.md``"""
    march, april = source(t["march"], (1, 0)), source(t["april"], (0, 0))
    project.workflow("backup", t["w_backup"], [
        march, april,
        node("enough", "assert", (0.5, 1), t["l_enough"], checks=[
            {"type": "table", "name": t["r_enough"], "expr": "n_rows >= 4", "severity": "critical"},
        ], bindings={"n_rows": _measure("size")}, on_error={"fallback": "connection"}),
        step("by_product", "aggregate", (0.5, 2.4), t["l_product"], **_sum(t, "product")),
        node("out", "output", (0.5, 3.4), name=t["last_month"]),
    ], [(april["id"], "enough"), (march["id"], "enough:fallback"), ("enough", "by_product"), ("by_product", "out")],
        notes=[note("about", t["n_backup"], (1.5, 1.2))])


def _closing(project: Project, t: dict) -> None:
    """``full-case.md``"""
    sales, payments = source(t["sales"], (0, 0)), source(t["payments"], (-1, 1.5))
    customers, goals = source(t["customers"], (1, 2.25)), source(t["goals"], (1, 4.25))
    each_city = loop("each_city", (1.25, 7.25), t["l_tell"], {"kind": "groups", "column": t["city"], "type": "string"},
                     t["v_city"], [
        node("round", "loop_input", (0, 0)),
        node("say", "show", (0, 1), t["l_say"], text=t["says_goal"], bindings={
            t["v_city"]: {"parameter": t["v_city"]}, "total": _measure("only", t["total"]),
            t["goal"]: _measure("only", t["goal"]), t["percent"]: _measure("only", t["percent"], "float")}),
    ], [("round", "say")])
    project.workflow("closing", t["w_closing"], [
        sales, payments, customers, goals, project.of_pipeline("clean", t["p_clean"], (0, 1)),
        node("ready", "assert", (0, 2), t["l_ready"], checks=[
            {"type": "table", "name": t["r_rows"], "expr": "n_rows > 0", "severity": "critical"},
            {"type": "unique", "columns": [t["sale"]], "name": t["r_unique"], "limits": {"critical": 0}},
        ], bindings={"n_rows": _measure("size")}),
        step("against", "reconcile", (-1.25, 3.25), t["l_against"], keys=[t["sale"]], compare=[t["amount"]],
            mode="mismatches"),
        node("out_check", "output", (-1.25, 4.25), name=t["to_check"]),
        step("with_city", "join", (0, 3.25), t["l_city"], on=[t["customer"]], validate="m:1"),
        step("total", "aggregate", (0, 4.25), t["l_total"], group_by=[t["city"]], aggs=[
            {"column": t["sale"], "func": "count", "alias": t["n_sales"]}, *_sum(t)["aggs"]]),
        step("with_goal", "join", (0, 5.25), t["l_goal"], on=[t["city"]], validate="1:1"),
        step("percent", "derive", (0, 6.25), t["l_percent"], expressions={
            t["percent"]: f"round({t['total']} / {t['goal']} * 100, 1)"}),
        node("out_closing", "output", (-1.25, 7.25), name=t["closing"]),
        node("all_met", "if", (0, 7.25), t["l_all_met"], condition=f"{t['percent']} >= {t['needed']}", bindings={
            t["percent"]: _measure("min", t["percent"], "float"), t["needed"]: {"parameter": t["needed"]}}),
        step("behind", "filter_rows", (0, 8.75), t["l_behind"], where=f"{t['percent']} < {t['needed']}",
             bindings={t["needed"]: {"parameter": t["needed"]}}),
        node("out_behind", "output", (0, 9.75), name=t["behind"]),
        each_city,
    ], [
        (sales["id"], "clean"), ("clean", "ready"), ("ready", "against:left"), (payments["id"], "against:right"),
        ("against", "out_check"), ("ready", "with_city:left"), (customers["id"], "with_city:right"),
        ("with_city", "total"),
        ("total", "with_goal:left"), (goals["id"], "with_goal:right"), ("with_goal", "percent"),
        ("percent", "out_closing"),
        ("percent", "all_met"), ("all_met:false", "behind"), ("behind", "out_behind"), ("percent", "each_city"),
    ], notes=[note("about", t["n_closing"], (1, 0), "markdown", (300, 150))], parameters=[
        {"id": t["needed"], "type": "float", "default": 100, "min": 0, "description": t["d_needed"]}])
