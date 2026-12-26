# Parámetros y valores

Un *parámetro* es un valor con nombre, como un importe mínimo. Se escribe una vez, lo usan los pasos que quieras y se cambia en un solo
sitio. También puedes sacar un valor de una tabla, como su media, y usarlo en otro paso.

![El mismo filtro tres veces, con el límite de tres sitios distintos](../images/es/parameters-light.webp)

<!-- example: parameters -->

<a id="create"></a>

## Crear un parámetro

1. Pulsa **Parámetros: 1**, en la barra. El número dice cuántos hay.
2. Pulsa **Nuevo parámetro**.
3. Escribe su nombre y elige su tipo: número, número entero, texto, sí o no, o fecha.
4. Escribe su valor y pulsa **Guardar parámetro**.

En **Reglas de su valor** puedes poner un mínimo y un máximo, o la lista de los valores permitidos. Así nadie escribe uno que no sirve.

<a id="use"></a>

## Usarlo en un paso

*Dentro de una condición o una fórmula.* El filtro *Desde el mínimo* dice `importe >= minimo`. En una expresión, los nombres son columnas
mientras no digas otra cosa:

1. Escribe la condición con el nombre del parámetro y sal del campo.
2. Debajo, en **Nombres de sus expresiones**, se dice que `minimo` también es un parámetro. Pulsa **Usar el parámetro**.

*En lugar de un campo entero.* Pulsa el botón que hay junto al campo, elige **Un parámetro** y cuál.

El nodo muestra lo que vale: `minimo = 30`. Con él, `ventas_grandes` tiene 6 ventas.

<a id="expression"></a>

## Calcular con parámetros

*Desde el doble del mínimo* usa la misma condición, pero su `minimo` sale de **Una expresión con parámetros**: `minimo * 2`. Quedan las
ventas de 60 o más:

<!-- result: parameters/el_doble_del_minimo -->

| venta | fecha | cliente | producto | unidades | importe |
|---|---|---|---|---|---|
| 3 | 2026-01-12 | 103 | Café | 5 | 75 |
| 9 | 2026-02-11 | 106 | Café | 4 | 60 |

<a id="values"></a>

## Sacar un valor de una tabla

El menú **Valores** tiene nodos que toman un solo valor de la tabla que reciben: el más alto o el más bajo de una columna, la suma, la media, la
mediana, cuántas filas hay y otros.

*Importe medio* toma la media de `importe`, 32,45. *Por encima de la media* la usa y deja 4 ventas. Una línea de puntos va del valor a cada
paso que lo usa.

1. Añade el valor y elige su columna.
2. En el otro paso, escribe la condición con un nombre, como `importe >= media`.
3. Pulsa **Dar un valor a un nombre…**, elige **El valor de otro paso** y cuál.

<a id="other"></a>

## Ejecutar con otros valores

Para probar sin cambiar el workflow, abre el menú que hay junto a **Ejecutar** y elige **Ejecutar con otros valores…**. Con `60` en `minimo`,
`ventas_grandes` pasa de 6 ventas a 2.

Los resultados y el historial dicen con qué valores se hicieron. El workflow sigue teniendo 30.

<a id="levels"></a>

## De quién es un parámetro

| Dónde está | Para qué sirve |
|---|---|
| **De este workflow** | Lo que solo le importa a él |
| **Del proyecto** | Lo mismo para todos sus workflows, como el año en curso |
| **Parámetros de este equipo** | Lo que cambia de un ordenador a otro. No viaja con el proyecto |

Un parámetro del workflow puede no tener valor propio: entonces toma el del proyecto y, si no lo hay, el de este equipo. Si nadie lo tiene, se
te pide al ejecutar.

<a id="mistakes"></a>

## Si algo no sale

- *El paso dice que no hay una columna con el nombre del parámetro.* Falta decirle que lo es. Pulsa **Usar el parámetro**.
- *Tu parámetro no sale en la lista.* Es de otro tipo: un campo de número no admite un texto.
- *Has escrito `media`, pero no pasa nada al cambiar la tabla.* Mira que el nombre salga de **El valor de otro paso** y no de **Un valor escrito aquí**.
- *Una vista previa da otra media.* La calcula con las primeras filas. La buena es la de una ejecución completa.
