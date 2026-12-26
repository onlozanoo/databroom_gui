# Decisiones

Una decisión mira los datos o un parámetro y elige por qué rama sigue la tabla. La tabla entera va por una sola: no se reparte. Para
quedarte con parte de sus filas, usa *Filtrar observaciones* (`filter_rows`).

Todo está en el menú **Control**.

| Si quieres… | Usa |
|---|---|
| Elegir entre dos caminos | **If: sí o no** |
| Un camino para cada valor de un dato | **Switch por valor** |
| Un camino para cada condición, en orden | **Switch por condiciones** |
| Volver a un solo camino | **Select: la rama que se ejecutó** |

<a id="if"></a>

## If: sí o no

![Un If con sus dos ramas: solo una se ejecutó](../images/es/if-light.webp)

<!-- example: if -->

*¿Se llegó a la meta?* compara el total de las ventas con el parámetro `objetivo`. Su **Condición** es `total >= objetivo`. El total es 357 y el
objetivo, 300, así que la tabla sale por **Sí**, y se obtiene la lista de quienes más compraron:

<!-- result: if/para_agradecer -->

| nombre | total |
|---|---|
| Ana | 69 |
| Marta | 99 |
| Sofía | 66 |
| Juan | 60 |

Pruébalo con otro valor: en el menú junto a **Ejecutar**, elige **Ejecutar con otros valores…** y escribe `400`. Ahora sale por **No** y el
resultado es `para_llamar`, con Luis y Pedro.

Para hacer uno:

1. Añade **If: sí o no** y conéctale la tabla.
2. Escribe la **Condición**. Sus nombres no son columnas, porque se comprueba una vez para toda la tabla.
3. En **De dónde salen sus valores**, pulsa **Elegir…** en cada nombre: un parámetro, el valor de otro paso o una medida de la tabla, como
   la suma de una columna.
4. Conecta cada salida con lo que tiene que pasar. Una puede quedarse sin conectar.

<a id="switch"></a>

## Switch por valor

![Un Switch con dos informes, y un Select que recoge el que se hizo](../images/es/switch-light.webp)

<!-- example: switch -->

*¿Qué informe?* mira el parámetro `por`. Con `ciudad` suma por ciudad, y con `producto`, por producto. El resultado se llama siempre `informe`:

<!-- result: switch/informe -->

| grupo | total |
|---|---|
| Cali | 228 |
| Bogotá | 78 |
| Medellín | 51 |

- El **Dato** es lo que se compara. Sirve un texto, un número entero, una fecha o un sí o no.
- Cada caso tiene uno o varios valores, uno en cada línea.
- Por **Otro** sale la tabla si ningún caso coincide. Si no lo conectas y hace falta, el paso falla y lo dice.

Si el dato es un parámetro con una lista de valores permitidos, el panel avisa de los que no tienen caso y los añade por ti.

<a id="conditions"></a>

## Switch por condiciones

Cada caso tiene una condición, como `total >= 1000`. Se comprueban en orden y gana la primera que se cumple, así que el orden importa: pon
primero la más exigente. Arrastra un caso para moverlo.

Úsalo para rangos y decimales. En **Cómo elige** puedes pasar de un modo al otro: el canvas los dibuja distintos, para que se vea cuál es.

<a id="select"></a>

## Select: reunir las ramas

Tras una decisión hay varias ramas y solo una se ejecuta. *El que se ejecutó* da la tabla de esa, y lo que viene después ya no tiene que
saber cuál fue.

- **Completar columnas** hace que el resultado tenga siempre las mismas columnas. Las que falten en una rama quedan vacías.
- **Opcional** hace que el paso se omita, en vez de fallar, si no se ejecutó ninguna.

Para juntar las tablas de varias ramas, y no elegir una, usa *Concatenar conjuntos de datos* (`concat`) y marca **Admitir ramas omitidas**.

<a id="skipped"></a>

## Las ramas que no se eligen

Sus nodos dicen **Rama no elegida**. No es un error: no hacía falta calcularlos.

- Sus resultados no se guardan. Si ya existía un archivo de otra vez, se queda como estaba.
- Puedes trabajar en ella igualmente. Selecciona un nodo y pulsa **Verla de todos modos con una muestra**.

<a id="mistakes"></a>

## Si algo no sale

- *La vista previa elige otra rama.* Decide con las primeras filas. La que vale es la de la ejecución completa.
- *Un nombre no tiene valor.* En una decisión, los nombres no son columnas. Elige de dónde sale en **De dónde salen sus valores**.
- *El Switch falla y dice que ningún caso coincide.* Añade un caso con ese valor o conecta **Otro**.
- *Un paso que recibe dos ramas no se ejecuta.* Le falta la de la rama que no se eligió. Pon antes un **Select**.
