# Pipeline Builder

Un *workflow* es un dibujo de lo que haces con tus datos: de dónde salen, qué pasos siguen y qué resultados dan. Lo
montas una vez y lo ejecutas cuando quieras. Si cambian los datos, el resultado se calcula de nuevo con los mismos pasos.

## Por dónde empezar

- [Empezar desde cero](quick-start.md), si es tu primera vez. Montas un workflow pequeño, paso a paso, y guardas su resultado.
- [El canvas](canvas.md), si ya sabes moverte. Todo lo que puedes hacer al dibujar, con sus atajos.

## Cuándo usarlo

| Si quieres… | Usa |
|---|---|
| Limpiar una tabla y ver cada cambio | Data Cleaning |
| Juntar varias tablas y sacar uno o más resultados | Pipeline Builder |
| Repetir lo mismo cada mes con otros datos | Pipeline Builder |
| Llevarte los pasos como código | Los dos: el código sale de lo que hiciste |

No hay que elegir uno solo. Un workflow parte de las tablas del proyecto, también de las que limpiaste en Data Cleaning.

## Palabras que verás

- *Nodo*: cada caja del dibujo. Es una tabla, un paso o un resultado.
- *Origen*: un nodo que da una tabla del proyecto. Un workflow empieza en uno o varios.
- *Conexión*: la línea por la que una tabla pasa de un nodo al siguiente.
- *Salida*: un nodo que pone nombre a un resultado, para guardarlo.
- *Vista previa*: el resultado de un nodo con las primeras filas. Sale solo, mientras trabajas.
- *Ejecución*: el cálculo con todos los datos. Empieza cuando la pides.
