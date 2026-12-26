# Ejecutar

Mientras trabajas ves vistas previas, y cuando lo pides se calcula todo. Aquí ves cómo elegir qué se ejecuta y cuándo, y qué hacer si algo
falla.

<a id="preview"></a>

## Vista previa y ejecución

| | Vista previa | Ejecución |
|---|---|---|
| Qué datos usa | Las primeras filas de cada tabla | Todos |
| Cuándo empieza | Sola, al seleccionar o cambiar un nodo | Cuando pulsas **Ejecutar** |
| Para qué sirve | Ver si el paso hace lo que esperas | Tener el resultado, y guardarlo |

Cuántas filas usa la vista previa se cambia en la lista **Muestra: 1000**, en el panel de abajo.

<a id="modes"></a>

## Cuándo se ejecuta

En el menú que hay junto a **Ejecutar**:

- **Manual**: solo cuando lo pides. Útil si los datos tardan mucho en leerse.
- **Híbrido**: el nodo seleccionado se previsualiza solo. Es lo normal.
- **Reactivo**: además, tras cada cambio se ejecuta con todos los datos. Útil con tablas pequeñas.

Lo que empieza solo no se hace con archivos muy grandes y se cancela si tarda. Siempre puedes pedirlo tú.

<a id="part"></a>

## Ejecutar una parte

En el mismo menú, con un nodo seleccionado:

- **Ejecutar hasta “Total por ciudad”** calcula ese nodo y lo que necesita.
- **Ejecutar “Total por ciudad” y lo que sigue** calcula también lo que depende de él.

Nada se calcula dos veces si no ha cambiado, así que ejecutar todo también suele ser rápido.

<a id="states"></a>

## Qué dice cada nodo

| Estado | Qué significa |
|---|---|
| **Sin configurar** | Le falta una conexión o un campo |
| **Listo** | Se puede ejecutar |
| **Hecho** | Terminó bien. Dice cuántas filas dio |
| **Hecho, con avisos** | Terminó, pero hay algo que mirar en el **Registro** o en las **Reglas** |
| **Antiguo** | Algo cambió después de ejecutarlo |
| **Falló** | El motivo está en el panel de abajo |
| **Bloqueado** | No se ejecutó porque falló algo anterior |
| **Rama no elegida** | Una [decisión](decisions.md) eligió otra rama |
| **Falló: se usó la alternativa** | Falló, y la ejecución siguió con otra cosa |
| **Hecho en parte** | Un [bucle](loops.md) terminó, pero alguna vuelta falló |

<a id="failures"></a>

## Si un paso falla

En el menú de **Ejecutar** eliges qué pasa con el resto:

- **Detener todo**: no hay resultados que guardar. Es lo normal.
- **Seguir con las otras ramas**: solo se omite lo que viene después del fallo. Puedes guardar los demás resultados.

<a id="alternative"></a>

## Tener una alternativa

![Un Assert que falla y usa la tabla de marzo en su lugar](../images/es/running-light.webp)

<!-- example: backup -->

*¿Abril está completo?* pide al menos 4 ventas. `abril` tiene 3, así que falla, pero tiene una alternativa: `marzo`. La línea discontinua es
esa conexión. El informe se hace con el último mes completo:

<!-- result: backup/ultimo_mes_completo -->

| producto | total |
|---|---|
| Café | 75 |
| Taza | 12 |
| Té | 48 |

Se configura en **Si falla**, en el panel del nodo. **Qué se usa en su lugar** puede ser nada, su propia entrada sin cambios o el resultado de
otro nodo.

En **Reintentos** dices cuántas veces se intenta de nuevo. Solo sirve para lo que puede arreglarse solo, como un archivo ocupado o una red que no
responde: un error en los datos daría lo mismo otra vez.

<a id="freeze"></a>

## Congelar un resultado

**Congelar el resultado**, en el panel de un nodo, guarda la tabla que da ahora y la da siempre desde entonces, cambie lo que cambie antes. Úsalo
para trabajar sin repetir un paso lento, o para que un informe no se mueva.

El nodo avisa cuando la tabla guardada está desactualizada. **Tomarlo de nuevo** la renueva y **Descongelar** vuelve a calcular.

<a id="engine"></a>

## Motor

El motor es la librería que hace los cálculos: pandas o Polars. El resultado es el mismo. Polars es más rápido con archivos grandes.

Pulsa **Motor: Automático**, en la barra, para elegir el del workflow o el del proyecto. En el panel de un nodo se elige el suyo. Con
**Automático**, cada paso sigue en el de los datos que recibe.

<a id="memory"></a>

## Memoria y resultados guardados

Los resultados se conservan para no repetir cálculos, y los que tardan se guardan también en la carpeta del proyecto. Los límites generales están
en **Inicio**, en **Ajustes**. Los de un workflow, en **Memoria y pasos a la vez…**, en el menú de **Ejecutar**.

Un paso cuyo resultado cambia sin que cambien sus datos, como uno que mira la hora, necesita **No se conserva: siempre se calcula**, en su panel.

<a id="history"></a>

## Historial

La pestaña **Historial** tiene las últimas 100 ejecuciones completas: cuándo fueron, con qué valores, qué archivos leyeron y escribieron, y qué falló. No
guarda datos de tus tablas.

<a id="mistakes"></a>

## Si algo no sale

- *Todo aparece como antiguo.* Cambió una tabla de origen o un paso del principio. Pulsa **Ejecutar**.
- *La vista previa no empieza.* El archivo es grande o el modo es manual. Pulsa **Previsualizar con una muestra**.
- *Las filas de un paso ya no se conservan.* Dejaron sitio a otras. Pulsa **Calcular de nuevo**.
