# Pipeline Builder

Un *workflow* es un dibujo de lo que haces con tus datos: de dónde salen, qué pasos siguen y qué resultados dan. Lo
montas una vez y lo ejecutas cuando quieras. Si cambian los datos, el resultado se calcula de nuevo con los mismos pasos.

## Por dónde empezar

- [Empezar desde cero](quick-start.md), si es tu primera vez. Montas un workflow pequeño, paso a paso, y guardas su resultado.
- [Un caso completo](full-case.md), si quieres ver de qué es capaz. Un cierre de mes que usa casi todo.
- [Problemas y soluciones](troubleshooting.md), si algo no sale.

En la app, el «?» de los menús, del panel y de las ventanas abre esta guía donde se explica. El buscador está en el índice de la guía.

## Qué quieres hacer

| Si quieres… | Lee |
|---|---|
| Dibujar con soltura | [El canvas](canvas.md) |
| Elegir los datos, y guardar lo que sale | [Orígenes y resultados](sources-and-results.md) |
| Limpiar, calcular y juntar tablas | [Transformar y combinar](transform-and-combine.md) |
| Asegurarte de que los datos están bien | [Comprobar los datos](checks.md) |
| Cambiar un número en un solo sitio | [Parámetros y valores](parameters-and-values.md) |
| Hacer una cosa u otra según los datos | [Decisiones](decisions.md) |
| Repetir lo mismo por ciudad, mes o archivo | [Bucles](loops.md) |
| Usar los mismos pasos en varios workflows, o los tuyos | [Reutilizar pasos](reuse.md) |
| Decidir qué se ejecuta, cuándo y qué pasa si falla | [Ejecutar](running.md) |
| Llevarte un script | [El código](code.md) |
| Enviarlo a otra persona | [Compartir](sharing.md) |
| Encontrar un nodo | [Todos los nodos](all-nodes.md) |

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
- *Rama*: un camino del dibujo. De un nodo pueden salir varias.
- *Salida*: un nodo que pone nombre a un resultado, para guardarlo.
- *Vista previa*: el resultado de un nodo con las primeras filas. Sale solo, mientras trabajas.
- *Ejecución*: el cálculo con todos los datos. Empieza cuando la pides.
