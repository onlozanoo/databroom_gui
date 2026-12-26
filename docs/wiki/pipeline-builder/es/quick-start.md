# Empezar desde cero

Vas a contar cuántas ventas tiene cada ciudad, a partir de dos tablas con errores. No necesitas saber programar.

![El workflow terminado, con su resultado debajo](../images/es/quick-start-light.webp)

<a id="project"></a>

## 1. Abre el proyecto de ejemplo

<!-- example -->

Es una copia tuya: puedes cambiar lo que quieras. Trae dos tablas:

- `ventas`: 14 filas. Dos ventas están repetidas y una tiene un importe imposible, `-12`.
- `clientes`: 6 clientes, cada uno con su ciudad.

También trae el workflow `Ventas por ciudad`, que es el de esta página ya terminado. Te servirá para comparar.

<a id="new"></a>

## 2. Crea un workflow

1. Pulsa **Nuevo**, encima del canvas.
2. Escribe un nombre, como `Mi primer workflow`, y pulsa **Crear**.

El canvas es la zona donde vas a dibujar. Los datos bajan de un nodo al siguiente.

<a id="source"></a>

## 3. Pon las ventas

Abre **Orígenes**, en los menús del canvas, y elige `ventas`.

Aparece el primer nodo. Debajo, en **Resultados**, están sus 14 filas.

<a id="duplicates"></a>

## 4. Quita las ventas repetidas

1. Escribe `duplicados` en **Buscar nodos** y elige *Eliminar duplicados* (`drop_duplicates`).
2. En el panel de la derecha, en **Entrada**, elige `ventas`.

Una línea une los dos nodos. Quedan 12 filas: las dos repetidas ya no están.

> También puedes unirlos con el ratón: arrastra desde el punto de debajo de `ventas` hasta el punto de encima del otro nodo. Si un
> nodo queda fuera de la vista, pulsa **Ver todo el grafo**.

<a id="filter"></a>

## 5. Quita la venta imposible

1. Busca `filtrar` y elige *Filtrar observaciones* (`filter_rows`).
2. En **Entrada**, elige *Eliminar duplicados*.
3. En el campo `where`, escribe `importe > 0` y pulsa Tab.

Quedan 11 filas.

<a id="join"></a>

## 6. Añade la ciudad de cada cliente

La ciudad está en la otra tabla. Las dos tienen la columna `cliente`, y por ella se cruzan.

1. Abre **Orígenes** y elige `clientes`.
2. Abre **Combinar** y elige *Cruzar conjuntos de datos* (`join`). Tiene dos entradas.
3. En **Entrada “izquierda”**, elige *Filtrar observaciones*. En **Entrada “derecha”**, elige `clientes`.
4. En el campo `on`, marca `cliente`.

Cada venta tiene ahora el nombre, la ciudad y el segmento de su cliente.

<a id="count"></a>

## 7. Cuenta las ventas de cada ciudad

1. Busca `frecuencias` y elige *Frecuencias* (`value_counts`).
2. En **Entrada**, elige *Cruzar conjuntos de datos*.
3. En el campo `columns`, marca `ciudad`.

<a id="run"></a>

## 8. Ponle nombre y ejecuta

1. Abre **Salida** y elige **Salida**.
2. En **Entrada**, elige *Frecuencias*.
3. En **Nombre del resultado**, escribe `ventas_por_ciudad` y pulsa Tab.
4. Pulsa **Ejecutar**.

Hasta ahora veías vistas previas, hechas con las primeras filas. **Ejecutar** usa todos los datos. Con la salida
seleccionada, el resultado sale abajo:

<!-- result: sales-by-city/ventas_por_ciudad -->

| ciudad | count |
|---|---|
| Cali | 6 |
| Bogotá | 3 |
| Medellín | 2 |

<a id="save"></a>

## 9. Guarda el resultado

1. Pulsa **Guardar resultados…**, en el panel de abajo.
2. Elige una carpeta y pulsa **Guardar**.

Ya tienes un archivo CSV con el recuento. Para conservar el workflow, pulsa **Guardar** en la barra superior: se queda en el proyecto.

<a id="help"></a>

## Si algo no sale

- *Un nodo dice* **Sin configurar**. Le falta una conexión o un campo. Pulsa el aviso de problemas, arriba a la derecha, y te lleva a él.
- *Te equivocaste.* Pulsa **Deshacer**, o Ctrl+Z.
- *No da lo mismo.* Compáralo con el que ya está hecho:

<!-- example: sales-by-city -->

<a id="yours"></a>

## Ahora, con tus archivos

1. Vuelve a **Inicio** y pulsa **Nuevo proyecto**.
2. Abre el Pipeline Builder y pulsa **Mostrar el panel del espacio de trabajo**, en el borde izquierdo.
3. Pulsa **Importar datos** y elige un archivo CSV, Excel, JSON o Parquet. Repítelo con cada tabla.
4. Crea un workflow: tus tablas están en **Orígenes**.

Sigue con [El canvas](canvas.md), para sacarle partido al dibujo.
