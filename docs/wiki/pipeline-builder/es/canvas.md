# El canvas

Aquí se dibuja el workflow. Todo lo que se hace con el ratón se puede hacer también con el teclado o desde el panel de la derecha.

<!-- example: sales-by-city -->

<a id="add"></a>

## Añadir nodos

Los nodos están en los menús de encima del canvas, por familias. Cada menú explica para qué sirve al pasar el ratón por encima.

- Pulsa un nodo y aparece debajo del que tengas seleccionado.
- Arrástralo para ponerlo donde quieras.
- Escribe en **Buscar nodos** para encontrarlo por su nombre.
- Haz clic derecho en el canvas para abrir los mismos menús ahí mismo.

<a id="connect"></a>

## Conectar

Arrastra desde el punto de debajo de un nodo hasta el punto de encima de otro. También puedes elegir de dónde vienen los datos en el
panel, en **Entrada**.

- Una conexión que no puede ser no se hace, y se dice por qué. Por ejemplo, si formaría un círculo.
- De un nodo pueden salir varias conexiones: sus datos van a todos.
- Una entrada recibe una sola conexión. Para cambiarla, quita antes la que tiene o elige otra en el panel.
- Al concatenar se conectan varias tablas a la misma entrada, y su orden se cambia en **Entradas, en orden**.

<a id="panel"></a>

## El panel de la derecha

Muestra lo que tienes seleccionado. Lo que escribes en un campo se guarda al salir de él, por ejemplo con Tab.

- **Etiqueta** da al nodo un nombre tuyo. No cambia lo que se calcula.
- **Configurar…** abre todos los campos en una ventana, con más sitio. Los campos que son listas se editan ahí.
- Un valor que no sirve no se guarda: el campo dice qué pasa y conserva lo que escribiste.

Arrastra su borde para ensancharlo. **Ocultar el panel de la selección** lo pliega.

<a id="tidy"></a>

## Ordenar y explicar

Está en **Documentación**. Nada de esto cambia lo que se calcula.

- **Nota adhesiva**: un texto corto.
- **Texto Markdown**: un texto con títulos, listas y enlaces.
- **Grupo**: un marco alrededor de varios nodos. Se mueven juntos y se puede plegar.

Para agrupar lo que ya está dibujado, selecciónalo y pulsa **Agrupar**. Cada nodo puede llevar también un **Comentario**, en su panel.

<a id="undo"></a>

## Deshacer

**Deshacer** y **Rehacer** están en la barra. Cada gesto es un paso atrás. Al pasar el ratón, el botón dice si ese paso cambia lo que se
calcula o solo el dibujo.

<a id="problems"></a>

## Problemas

La barra dice cuántos problemas tiene el workflow. Púlsalo para ver la lista: cada uno te lleva a su nodo.

<a id="keys"></a>

## Atajos

En macOS, usa Cmd en lugar de Ctrl.

| Tecla | Qué hace |
|---|---|
| Ctrl+clic | Añade a la selección |
| Mayús+arrastrar | Selecciona lo que quede dentro |
| Flechas | Mueven lo seleccionado |
| Supr | Elimina lo seleccionado |
| Ctrl+Z, Ctrl+Y | Deshace, rehace |
| Ctrl+C, Ctrl+V | Copia, pega |
| Ctrl+D | Duplica |
| Ctrl+A | Selecciona todo |
| Ctrl+G, Ctrl+Mayús+G | Agrupa, desagrupa |
| Ctrl+S | Guarda el proyecto |

Los atajos del canvas funcionan con el foco en él. No actúan mientras escribes en un campo.

<a id="view"></a>

## Moverte por el dibujo

- Arrastra el fondo para desplazarte y usa la rueda para acercarte.
- **Ver todo el grafo** encaja el dibujo entero en la pantalla.
- **Centrar en la selección** te lleva a lo seleccionado.
- El panel de abajo se puede bajar con **Ocultar los resultados**, para tener más sitio.
