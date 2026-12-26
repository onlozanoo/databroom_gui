# Bucles

Un bucle repite los mismos pasos varias veces y junta lo que da cada una. Cada repetición se llama *vuelta*. Se hace con un solo nodo,
**For Each: repetir por grupos**, del menú **Control**.

![Tres bucles: por grupos, por valores y por tablas](../images/es/loops-light.webp)

| Si quieres repetir… | En **Qué recorre**, elige |
|---|---|
| Por cada ciudad, cliente o mes de una columna | **Los grupos de una columna** |
| Por cada valor de una lista tuya | **Una lista de valores** |
| Por cada tabla conectada | **Varias tablas** |

> Antes de hacer un bucle, piensa si te basta con *Agrupar y resumir* (`aggregate`). Para sumar por ciudad no hace falta repetir nada.

<a id="groups"></a>

## Por grupos

<!-- example: loop-groups -->

*Cada ciudad* da una vuelta por ciudad. Cada vuelta recibe solo sus filas y se queda con su mejor venta. El bucle las pone una detrás de
otra:

<!-- result: loop-groups/mejores_ventas -->

| venta | fecha | cliente | producto | unidades | importe | nombre | ciudad | segmento |
|---|---|---|---|---|---|---|---|---|
| 3 | 2026-01-12 | 103 | Café | 5 | 75 | Marta | Cali | Empresa |
| 6 | 2026-01-27 | 105 | Té | 3 | 36 | Sofía | Bogotá | Empresa |
| 11 | 2026-02-20 | 104 | Taza | 3 | 36 | Pedro | Medellín | Particular |

<a id="inside"></a>

## Por dentro

![El interior del bucle de las ciudades](../images/es/loop-inside-light.webp)

Haz doble clic en el bucle, o pulsa **Abrir su interior** en su panel. Se abre otro canvas, donde se dibuja lo que hace una vuelta:

- **Datos de la vuelta** es el origen: las filas de esa ciudad.
- El valor de la vuelta se usa como un parámetro. Aquí se llama `ciudad`, y su nombre se cambia en **Nombre del valor de la vuelta**.
- Lo que pongas en una **Salida** es lo que el bucle da fuera. Puede haber varias.
- **Vuelta que se ve**, encima del canvas, elige con qué ciudad trabajas. **Ejecutar** hace solo esa vuelta.

Para salir, pulsa el nombre del workflow, encima del canvas.

Un bucle no puede tener otro dentro ni tablas propias. Si todas las vueltas necesitan otra tabla, como una de precios, conéctala al bucle con
**Añadir una tabla fija**.

<a id="values"></a>

## Por valores

<!-- example: loop-values -->

*Cada mínimo* recorre una lista escrita a mano: 20, 40 y 60. Cada vuelta recibe la tabla entera y cuenta las ventas desde ese importe. Su salida
usa **Una columna por vuelta**:

<!-- result: loop-values/ventas_desde -->

| ciudad | 20 | 40 | 60 |
|---|---|---|---|
| Cali | 5 | 2 | 2 |
| Bogotá | 2 | null | null |
| Medellín | 1 | null | null |

<a id="tables"></a>

## Por tablas

<!-- example: loop-tables -->

*Cada mes* recorre las tablas conectadas, `marzo` y `abril`, y suma cada una. En **Nombre de cada vuelta** se dice cómo se llama cada tabla. La
salida guarda ese nombre en una columna, `mes`:

<!-- result: loop-tables/meses -->

| mes | total |
|---|---|
| Marzo | 135 |
| Abril | 117 |

<a id="gives"></a>

## Qué puede dar un bucle

- *Una tabla por cada salida.* En **Cómo se juntan las vueltas** eliges filas o columnas. En **Columna con el valor de la vuelta (opcional)**, el
  nombre de una columna que diga de qué vuelta es cada fila.
- *Una* **Colección de valores**. Reúne un valor de cada vuelta en una lista, una tupla, un set o un diccionario, para usarlo en un campo de
  otro paso. En el ejemplo, `records` guarda el importe más alto de cada ciudad.
- *Un resumen.* La salida **Resumen** tiene una fila por vuelta, con cómo fue.

<a id="show"></a>

## Mostrar un texto

El nodo **Mostrar** escribe un texto con valores. En el ejemplo, `{ciudad}: {n} ventas, {total:,} en total` da en la primera vuelta:

```
Cali: 6 ventas, 228 en total
```

Entre llaves va un nombre, y en el panel eliges de dónde sale. Tras los dos puntos, el formato: `,` separa los miles, `.2f` pone dos decimales
y `.0%` un porcentaje. También puede mostrar las primeras filas de su tabla. Sirve igual fuera de un bucle.

<a id="rounds"></a>

## Mirar cada vuelta

Selecciona el bucle y abre la pestaña **Vueltas**. Dice cuántas filas dio cada una, qué mostró y si falló. **Ver por dentro** abre el interior con
esa vuelta.

En **Si una vuelta falla** decides si se detiene todo o sigue con las demás. Si sigue, la ejecución queda hecha en parte, y al guardar
los resultados se te pide que lo confirmes.

<a id="mistakes"></a>

## Si algo no sale

- *El bucle dice que no da nada.* Falta una **Salida**, una colección o un **Mostrar** dentro.
- *La vista previa enseña una sola vuelta.* Es así para que sea rápida. **Ejecutar** las hace todas.
- *Dice que hay demasiadas vueltas y no empieza.* Quizá la columna tiene un valor distinto en cada fila. Si es lo que quieres, sube **Máximo de
  vueltas**.
- *Una vuelta tiene columnas distintas.* En **Columnas de las vueltas**, elige **Todas, con las que falten vacías**.
