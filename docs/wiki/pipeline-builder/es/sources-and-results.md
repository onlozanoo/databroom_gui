# Orígenes y resultados

Un workflow empieza en las tablas del proyecto y termina en resultados con nombre. Aquí ves qué datos da un origen, cómo mirar
un resultado y las dos formas de guardarlo.

<!-- example: clean-and-combine -->

<a id="sources"></a>

## Orígenes

Las tablas del proyecto están en el menú **Orígenes**. Una misma tabla puede estar en varios workflows, y también varias veces en uno.

- Si falta una, abre el panel de la izquierda y pulsa **Importar datos**.
- En el mismo menú salen los *snapshots* que guardó Data Cleaning. Un snapshot es la copia de una tabla en un momento: ya no cambia.
- Para cambiar la tabla de un origen, elige otra en **Dataset**, en su panel. Sus conexiones se quedan.

<a id="state"></a>

## Qué datos da un origen

Una tabla puede tener pasos hechos en Data Cleaning. En el panel, **Qué datos da** dice hasta dónde los sigue el origen:

| Opción | Qué da |
|---|---|
| **Los datos actuales** | La tabla como está ahora, con todos sus pasos. Es lo habitual |
| **El archivo tal cual, sin los pasos** | Lo que hay en el archivo |
| Tras un paso concreto | La tabla hasta ese paso. Lo que añadas después en Data Cleaning no cuenta |

En el ejemplo, `marzo` tiene un paso que quita las ventas repetidas. Con los datos actuales da 4 filas. Con el archivo tal cual da 5,
porque la venta 14 está dos veces.

<a id="outputs"></a>

## Salidas

Una salida pone nombre a un resultado.

1. Abre el menú **Salida** y elige **Salida**.
2. Conéctala al paso que da el resultado.
3. Escribe **Nombre del resultado**.

Un workflow puede tener varias, cada una con un nombre distinto. El ejemplo tiene dos: `total_por_ciudad` y `primavera`.

Lo que no tiene salida también se calcula y se puede mirar. Las salidas sirven para guardar y para saber qué entrega el workflow.

<a id="look"></a>

## Mirar un resultado

Selecciona un nodo y mira el panel de abajo:

| Pestaña | Qué enseña |
|---|---|
| **Vista previa** | Las filas, de 100 en 100 |
| **Esquema** | Las columnas y su tipo |
| **Perfil** | Los vacíos, los valores más frecuentes y otras medidas de cada columna |
| **Código** | El script que hace lo mismo. Está explicado en [El código](code.md) |
| **Registro** | Qué hizo cada nodo, cuánto tardó y con qué motor |
| **Historial** | Las ejecuciones completas anteriores |

Una marca dice con qué datos se calcularon las filas:

- **Completo**: con todos.
- **Todas las filas**: es una vista previa, pero las tablas son tan pequeñas que entraron enteras.
- **Muestra: primeras 1.000 filas**: solo con las primeras de cada tabla.
- **Aproximado: primeras 1.000 filas**: igual, y además algún paso necesita las demás, como una suma. El resultado completo será otro.

<a id="files"></a>

## Guardar en archivos

![La ventana para guardar resultados, con dos salidas](../images/es/save-results-light.webp)

1. Pulsa **Ejecutar**. Solo se guardan resultados completos y actuales.
2. Pulsa **Guardar resultados…**, en el panel de abajo.
3. En **Guardar en**, deja **Archivos** y elige la carpeta.
4. Elige el nombre y el formato de cada uno: CSV, Excel, JSON o Parquet.
5. Pulsa **Guardar**.

Si un archivo ya existe, se avisa y el botón pasa a ser **Reemplazar**. Los archivos de los que salen tus datos no se pueden reemplazar.

<a id="datasets"></a>

## Guardar como tabla del proyecto

En la misma ventana, elige **Datasets del proyecto**. El resultado pasa a ser una tabla más: puedes seguir limpiándola en Data Cleaning
o empezar otro workflow con ella. Decide qué relación guarda con el workflow:

- **Vinculado**: avisa cuando el workflow daría otros datos, y cambia solo cuando pulsas **Actualizar desde el workflow**. Sirve para lo que
  se renueva, como un informe mensual.
- **Independiente**: una copia de lo que es ahora. Sirve para conservar cómo quedó algo.

Los pasos que hagas después sobre una tabla vinculada se conservan: al actualizarla, se ejecutan sobre los datos nuevos. **Desvincular** la
convierte en independiente.

<a id="mistakes"></a>

## Si algo no sale

- *No puedes pulsar* **Guardar resultados…**. Falta ejecutar, o algo cambió desde la última ejecución. Pulsa **Ejecutar**.
- *Un origen dice que el proyecto no tiene su tabla.* Se quitó o vino de otro proyecto. Elige otra en **Dataset**.
- *Un dataset saldría de sí mismo.* El workflow lee la misma tabla que quieres crear. Guárdala como **Independiente**.
