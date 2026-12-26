# Transformar y combinar

Los pasos cambian una tabla o juntan varias. Aquí ves cómo elegir el que necesitas, rellenar sus campos y escribir condiciones y fórmulas.

![Un workflow que limpia ventas, les añade la ciudad y las suma](../images/es/combine-light.webp)

<!-- example: clean-and-combine -->

<a id="choose"></a>

## Elegir un paso

Los que cambian una tabla están en **Transformar**, y los que juntan varias, en **Combinar**. Son los mismos de Data Cleaning.

| Si quieres… | Usa |
|---|---|
| Quedarte con algunas filas | *Filtrar observaciones* (`filter_rows`) |
| Quitar filas repetidas | *Eliminar duplicados* (`drop_duplicates`) |
| Rellenar o quitar vacíos | *Tratar valores faltantes* (`handle_missing`) |
| Unificar textos escritos de varias formas | *Normalizar texto* (`transform_text`) |
| Cambiar unos valores por otros | *Sustituir o recodificar valores* (`replace_values`) |
| Pasar un texto a número o a fecha | *Convertir tipos de datos* (`cast_types`) |
| Quedarte con algunas columnas | *Conservar columnas* (`keep_columns`) |
| Calcular una columna nueva | *Crear variables con fórmulas* (`derive`) |
| Sumar, contar o promediar por grupos | *Agrupar y resumir* (`aggregate`) |
| Contar cuántas veces sale cada valor | *Frecuencias* (`value_counts`) |
| Ordenar las filas | *Ordenar observaciones* (`sort_rows`) |
| Añadir columnas de otra tabla | *Cruzar conjuntos de datos* (`join`) |
| Poner una tabla debajo de otra | *Concatenar conjuntos de datos* (`concat`) |

<a id="fields"></a>

## Rellenar sus campos

Los campos están en tres sitios y tienen siempre los mismos valores. Usa el que te venga mejor:

- *En el nodo*: uno o dos, los más importantes.
- *En el panel de la derecha*: casi todos, con su explicación.
- *En* **Configurar…**: todos, con más sitio. Las listas y las parejas de valores se editan aquí.

Los nombres de los campos, como `where` u `on`, son los mismos que verás en el código.

<a id="expressions"></a>

## Escribir condiciones y fórmulas

En el ejemplo, *Ventas válidas* usa una condición y *Precio de cada unidad*, una fórmula. Se escriben con los nombres de las columnas:

| Escribe | Significa |
|---|---|
| `importe > 0` | El importe es mayor que cero |
| `producto == 'Té'` | El producto es `Té`. Los textos van entre comillas |
| `producto in ['Té', 'Taza']` | Es uno de la lista |
| `importe > 0 and producto == 'Té'` | Se cumplen las dos. Con `or`, basta con una |
| `not (producto == 'Té')` | Lo contrario |
| `is_null(fecha)` | La fecha está vacía |
| `round(importe / unidades, 2)` | Una división, con dos decimales |
| `if_else(importe >= 60, 'grande', 'normal')` | Un valor si se cumple, y otro si no |
| `col('Importe total') > 1` | Una columna con espacios en su nombre |

> Para comparar se escriben dos signos: `==`. Con uno solo, el campo dice que la expresión no vale y no la guarda.

Una condición puede usar también un valor que cambia, como un mínimo. Está en [Parámetros y valores](parameters-and-values.md).

<a id="join"></a>

## Cruzar dos tablas

*Añadir la ciudad* pone en cada venta los datos de su cliente. La tabla principal, `ventas`, entra por la izquierda, y la que añade
columnas, `clientes`, por la derecha. En `on` se dice qué columna tienen en común.

`how` decide qué filas quedan:

| `how` | Qué filas quedan |
|---|---|
| `left` | Todas las de la izquierda. Sin pareja, sus columnas nuevas quedan vacías. Es lo habitual |
| `inner` | Solo las que tienen pareja |
| `right` | Todas las de la derecha |
| `outer` | Todas las de las dos |
| `semi` | Las de la izquierda que tienen pareja, sin añadirles columnas |
| `anti` | Las de la izquierda que no tienen pareja |
| `cross` | Cada fila de una con todas las de la otra |

`validate` evita que un cruce multiplique filas sin que lo notes. El ejemplo usa `m:1`: un cliente puede tener muchas ventas, pero está
una sola vez en `clientes`. Si estuviera dos, el paso fallaría en lugar de contar sus ventas dobles.

Después se suma por ciudad y se ordena:

<!-- result: clean-and-combine/total_por_ciudad -->

| ciudad | total |
|---|---|
| Cali | 228 |
| Bogotá | 78 |
| Medellín | 51 |

<a id="concat"></a>

## Poner una tabla debajo de otra

*Marzo y abril* junta dos archivos del mismo tipo. `abril` tiene una columna más, `descuento`, y `align` decide qué pasa entonces:

- `strict`: las dos tienen que tener las mismas columnas. Si no, el paso falla.
- `union`: quedan todas, y las que falten en una tabla se dejan vacías. Es lo que usa el ejemplo.

El total por producto de los dos meses:

<!-- result: clean-and-combine/primavera -->

| producto | total |
|---|---|
| Café | 156 |
| Taza | 36 |
| Té | 60 |

El orden de las tablas se cambia en **Entradas, en orden**, en el panel.

<a id="mistakes"></a>

## Si algo no sale

- *Tras un cruce hay más filas que antes.* La otra tabla repite la columna común. Pon `validate` en `m:1` y quita antes sus duplicados.
- *Las columnas nuevas están vacías.* La columna común no está escrita igual en las dos tablas. *Homologar identificadores* (`normalize_keys`) la
  unifica.
- *Una fórmula con fechas falla.* La fecha es un texto. Conviértela antes con *Convertir tipos de datos* (`cast_types`).
- *Un campo no se guarda.* Debajo dice por qué. Corrígelo y sal del campo con Tab.
