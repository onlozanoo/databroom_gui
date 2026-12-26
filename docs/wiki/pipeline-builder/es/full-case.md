# Un caso completo

La tienda cierra el mes. Hay que limpiar las ventas, asegurarse de que están bien, compararlas con los cobros y ver si cada ciudad llegó a su
meta. Este workflow lo hace todo, y el mes que viene basta con cambiar los datos.

![El workflow del cierre del mes](../images/es/full-case-light.webp)

<!-- example: closing -->

Ábrelo al lado de esta página y pulsa **Ejecutar**. Cada apartado explica una parte y enlaza a la página que la cuenta entera.

<a id="clean"></a>

## 1. Limpiar

*Limpiar ventas* es un [subpipeline](reuse.md#subpipelines): quita las ventas repetidas y las que tienen un importe imposible. De 14 filas quedan 11.
Como sale de un pipeline guardado, el mismo nodo está en los demás workflows del ejemplo.

<a id="check"></a>

## 2. Comprobar

*¿Está lista?* es un [Assert](checks.md#assert) con dos reglas: la tabla tiene filas y ninguna venta está repetida. Si una no se cumple, nada
sigue. Así no se envía un cierre hecho con un archivo vacío.

<a id="compare"></a>

## 3. Comparar con los cobros

*Contra los cobros* [concilia](checks.md#compare) las ventas con la tabla `cobros`. El resultado `por_revisar` tiene tres casos: una venta cobrada de menos, una
sin cobrar y un cobro que no es de ninguna venta. Es la lista para quien lleva las cuentas.

<a id="sum"></a>

## 4. Sumar y comparar con la meta

Cuatro pasos seguidos:

1. *Añadir la ciudad* [cruza](transform-and-combine.md#join) con `clientes`. Con `validate` en `m:1`, un cliente repetido no puede inflar el total.
2. *Total por ciudad* cuenta las ventas y suma sus importes.
3. *Añadir la meta* cruza con `metas`.
4. *Cuánto de la meta* calcula el porcentaje con una [fórmula](transform-and-combine.md#expressions): `round(total / meta * 100, 1)`.

<!-- result: closing/cierre -->

| ciudad | n_ventas | total | meta | porcentaje |
|---|---|---|---|---|
| Cali | 6 | 228 | 200 | 114 |
| Bogotá | 3 | 78 | 100 | 78 |
| Medellín | 2 | 51 | 50 | 102 |

<a id="decide"></a>

## 5. Decidir si hay que avisar

*¿Llegaron todas?* es un [If](decisions.md#if): mira si el porcentaje más bajo llega al parámetro `necesario`, que vale 100. No llega, así que la
tabla sale por **No** y se prepara la lista de las ciudades que se quedaron cortas:

<!-- result: closing/por_debajo -->

| ciudad | n_ventas | total | meta | porcentaje |
|---|---|---|---|---|
| Bogotá | 3 | 78 | 100 | 78 |

Prueba [con otro valor](parameters-and-values.md#other): con `75`, todas llegan y esa lista no se hace.

<a id="tell"></a>

## 6. Contarlo

*Una línea por ciudad* es un [bucle](loops.md#show) que muestra una frase por cada una. Están en la pestaña **Vueltas**. La primera:

```
Cali: 228 de 200 (114 %)
```

<a id="next"></a>

## El mes que viene

1. Cambia los datos: elige otra tabla en **Dataset**, en el panel de `ventas` y en el de `cobros`.
2. Pulsa **Ejecutar**.
3. Pulsa **Guardar resultados…**, o guarda el cierre una vez como tabla [vinculada](sources-and-results.md#datasets) y actualízala cada mes.

<a id="yours"></a>

## Hazlo tuyo

Tres cambios para practicar:

- Añade al Assert una regla: que `importe` esté **Dentro de unos límites**.
- Cambia *Una línea por ciudad* para que diga también cuántas ventas hubo.
- Conecta una **Salida** más, con el total por producto.
