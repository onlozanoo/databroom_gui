# Reutilizar pasos

Si repites los mismos pasos en varios workflows, júntalos en un solo nodo. Y si ningún paso hace lo que necesitas, escríbelo tú.

![Un workflow con un pipeline guardado y una función propia](../images/es/reuse-light.webp)

<!-- example: reuse -->

<a id="subpipelines"></a>

## Subpipelines: varios pasos en un nodo

*Limpiar ventas* quita las ventas repetidas y las que no tienen importe. Está en casi todos los workflows del ejemplo. Un subpipeline se
puede hacer de tres formas:

- *Desde un pipeline guardado.* En Data Cleaning, **Guardar los pasos como pipeline…** los guarda con un nombre. Después sale en el menú **Subpipelines**.
- *Desde los pasos de una tabla.* En el mismo menú, elige **Pasos de marzo**, por ejemplo. Es una copia.
- *Desde lo que has dibujado.* Selecciona varios pasos seguidos y pulsa **Convertir en subpipeline**.

En su panel, **Pasos** dice cuáles tiene.

<a id="own"></a>

## Funciones y macros

El menú **Mis operaciones** tiene las tuyas, las del proyecto y las de tu biblioteca:

- *Una macro* son varios pasos con un formulario propio, donde dejas a la vista solo los campos que cambian. Se crea en Data Cleaning, con **Crear
  macro…**.
- *Una función* es código de Python escrito por ti. Se crea en el módulo Código, con **Nueva operación**.

En el ejemplo, `anadir_iva` es una función con tres campos: la columna, la tasa y el nombre de la columna nueva. Con una tasa de `0.1`:

<!-- result: reuse/con_iva -->

| producto | total | con_iva |
|---|---|---|
| Café | 225 | 247.5 |
| Té | 72 | 79.2 |
| Taza | 60 | 66 |

<a id="review"></a>

## Revisar el código antes de ejecutarlo

Una función que llega de fuera no se ejecuta sola. La del ejemplo también es así: al ejecutar, su nodo dice **Falló** y el resto del workflow sigue.

1. Selecciónala y pulsa **Revisar código**.
2. Lee lo que hace. Es un programa: puede leer, cambiar o borrar tus archivos y usar la red.
3. Si te fías, marca **He leído el código y confío en él** y pulsa **Permitir y ejecutar**.

Se recuerda en este equipo, para ese código exacto. Si cambia, se vuelve a preguntar. Lo que escribes tú no pide revisión.

<a id="versions"></a>

## Qué pasa si cambia el original

En el panel, **Versión** dice qué hace el nodo cuando cambias el pipeline, la macro o la función de la que salió:

| Opción | Qué hace | Cuándo usarla |
|---|---|---|
| **Versión fijada** | Se queda como está hasta que elijas otra | Casi siempre. Es la que viene puesta |
| **Siempre la última** | Cambia con el original | Si quieres corregir algo una vez para todos los workflows |
| **Copia independiente** | No sigue nada | Si vas a cambiarlo solo aquí |

El canvas marca los nodos que tienen otra versión disponible. **Versiones…** enseña qué cambiaría en cada una, y no se cambia nada hasta que
pulsas **Usar esta versión**.

<a id="mistakes"></a>

## Si algo no sale

- *No se puede convertir en subpipeline.* Los pasos tienen que ir en fila, cada uno conectado solo con el siguiente. Quita de la selección los
  que se separan.
- *Un paso toma un valor de otro sitio.* Un subpipeline no puede llevarlo dentro. Escribe antes el valor en el paso, o déjalo fuera.
- *La función falla con los datos completos.* La pestaña **Registro** dice en qué línea.
- *Has corregido el pipeline y el workflow sigue igual.* El nodo tiene una versión fijada. Pulsa **Versiones…** y elige la nueva.
