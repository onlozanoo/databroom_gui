"""The example project of the guide of the Pipeline Builder: a small shop, the same in each language."""

from kit import Project, node, note, source, step

NAME = {"en": "Pipeline Builder example", "es": "Ejemplo del Pipeline Builder"}

TEXTS = {
    "en": {
        "sales": "sales", "customers": "customers",
        "sale": "sale", "date": "date", "customer": "customer", "product": "product", "units": "units",
        "amount": "amount", "name": "name", "city": "city", "segment": "segment",
        "coffee": "Coffee", "tea": "Tea", "mug": "Mug", "person": "Person", "company": "Company",
        "by_city": "Sales by city", "sales_by_city": "sales_by_city",
        "by_city_note": "How many sales each city has.\n"
                        "“Start from the beginning”, in the guide, builds it step by step.",
    },
    "es": {
        "sales": "ventas", "customers": "clientes",
        "sale": "venta", "date": "fecha", "customer": "cliente", "product": "producto", "units": "unidades",
        "amount": "importe", "name": "nombre", "city": "ciudad", "segment": "segmento",
        "coffee": "Café", "tea": "Té", "mug": "Taza", "person": "Particular", "company": "Empresa",
        "by_city": "Ventas por ciudad", "sales_by_city": "ventas_por_ciudad",
        "by_city_note": "Cuántas ventas tiene cada ciudad.\n"
                        "«Empezar desde cero», en la guía, lo construye paso a paso.",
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


def build(project: Project, language: str) -> None:
    t = TEXTS[language]
    project.table("sales", t["sales"], [t[key] for key in ("sale", "date", "customer", "product", "units", "amount")],
                  [(*row[:3], t[row[3]], *row[4:]) for row in SALES])
    project.table("customers", t["customers"], [t[key] for key in ("customer", "name", "city", "segment")],
                  [(*row[:3], t[row[3]]) for row in CUSTOMERS])
    _by_city(project, t)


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
