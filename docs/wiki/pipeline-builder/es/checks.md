# Comprobar los datos

Un workflow puede dar un resultado equivocado sin que nada falle, solo porque los datos venían mal. Estos nodos lo detectan.

![Tres comprobaciones de las mismas ventas](../images/es/checks-light.webp)

<!-- example: checks -->

<a id="which"></a>

## Cuál usar

| Si quieres… | Usa | Qué da |
|---|---|---|
| Un informe de lo que no se cumple | *Validar reglas de calidad* (`validate`) | Una tabla con lo que encontró |
| Saber en qué se diferencian dos tablas | *Conciliar con otra fuente* (`reconcile`) | Una tabla con las diferencias |
| Que nada siga si los datos están mal | **Assert: comprobar la tabla** | La misma tabla, si cumple las reglas |

Los dos primeros están en el menú **Validar**. El último, en **Control**. Solo él puede detener el workflow.

<a id="report"></a>

## Un informe: validar

*Reglas de las ventas* comprueba la tabla sin limpiar:

<!-- result: checks/reglas -->

| check | n_rows | n_failed | passed |
|---|---|---|---|
| Ninguna venta repetida | 14 | 4 | false |
| Todo importe es mayor que cero | 14 | 1 | false |

Hay dos ventas repetidas, y se cuentan sus cuatro filas. El workflow sigue adelante: esto solo informa.

El campo `mode` decide qué tabla da:

- `summary`: una fila por regla, como en el ejemplo.
- `failures`: las filas que no cumplen.
- `flag`: todas las filas, con una columna por regla que dice si la cumple.

<a id="compare"></a>

## Comparar dos tablas: conciliar

*Contra los cobros* busca cada venta en `cobros` y compara su importe. `keys` es la columna que las empareja y `compare`, lo que se compara:

<!-- result: checks/diferencias -->

| venta | _status | importe_left | importe_right | importe_diff | importe_match | _match |
|---|---|---|---|---|---|---|
| 4 | both | 24 | 20 | 4 | false | false |
| 9 | left_only | 60 | null | null | false | false |
| 20 | right_only | null | 18 | null | false | false |

- La venta 4 está en las dos, pero se cobraron 4 menos.
- La venta 9 no se cobró.
- El cobro 20 no es de ninguna venta.

Con `mode` en `mismatches` salen solo las diferencias, con `detail` todas las filas y con `summary` cuántas hay de cada tipo. `tolerance`
admite diferencias pequeñas, como las de un redondeo.

<a id="assert"></a>

## Detener el workflow: Assert

*¿Está lista?* tiene tres reglas. Las ventas ya limpias las cumplen, así que sus 11 filas pasan. Prueba qué ocurre si no:

1. Selecciona *¿Está lista?* y, en **Entrada**, elige `ventas`, la tabla sin limpiar.
2. Pulsa **Ejecutar**.

El nodo falla y no da ninguna tabla. En la pestaña **Reglas** ves que no se cumplen 2 de 3, y **Ver las filas que fallan** las enseña.
Pulsa **Deshacer** para dejarlo como estaba.

<a id="rules"></a>

## Las reglas

Son las mismas al validar y en el Assert. Pulsa **Añadir una regla** y elige en **Qué comprueba**:

| Regla | Se cumple si… |
|---|---|
| **Sin valores vacíos** | La columna siempre tiene un valor |
| **Porcentaje mínimo de valores** | Los vacíos no pasan de lo que admites |
| **Sin repetidos** | Ninguna fila repite los valores de esas columnas |
| **Valores permitidos** | Cada valor está en tu lista |
| **Dentro de unos límites** | Está entre un mínimo y un máximo |
| **Con un formato** | El texto sigue un patrón, como el de un código postal |
| **Tipo de la columna** | Es un número, un texto, una fecha… |
| **Una condición en cada fila** | Se cumple lo que escribas, como `importe > 0` |
| **Una fecha antes que otra** | El inicio no es posterior al fin |
| **Siempre en orden** | Los valores solo suben, o solo bajan |
| **Dos columnas iguales** | Coinciden en cada fila |
| **Existe en otra tabla** | El valor está en otra tabla, que se conecta al nodo |
| **Una condición de toda la tabla** | Se cumple una vez para toda ella, como `n_rows > 1000`. Solo en el Assert |

Ponle un **Nombre de la regla** que se entienda sin mirar el detalle: es lo que saldrá en el informe.

<a id="severity"></a>

## Avisar o detener

En un Assert, cada regla dice qué pasa si no se cumple:

- **Detener**: el nodo falla y su tabla no sigue.
- **Avisar y seguir**: la tabla sigue, y la ejecución termina con avisos.
- **Avisar y, si es peor, detener**: tiene dos límites. Por ejemplo, avisa si falla más del 1 % y detiene si falla más del 5 %.
- **Solo anotarlo**: no avisa. Queda escrito en la pestaña **Reglas**.

El límite es un porcentaje de las filas. Con 0, basta con que falle una.

<a id="mistakes"></a>

## Si algo no sale

- *La vista previa sigue aunque una regla no se cumple.* Es así para que puedas trabajar. La ejecución completa sí se detiene.
- *Una regla de toda la tabla pide un valor.* Sus nombres no son columnas: hay que decir de dónde sale cada uno. `n_rows`, por ejemplo, de
  **Cuántas filas**.
- *Quieres usar otra tabla cuando una no cumple.* El Assert puede tener una alternativa: está en [Ejecutar](running.md#alternative).
