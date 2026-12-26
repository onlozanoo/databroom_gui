# El código

Todo lo que montas en el canvas se puede llevar como un script. Funciona sin la app: puedes leerlo, guardarlo, programarlo para que se ejecute
solo o dárselo a otra persona.

![El código de un paso, debajo del canvas](../images/es/code-light.webp)

<!-- example: clean-and-combine -->

<a id="see"></a>

## Verlo

Abre la pestaña **Código**, en el panel de abajo. No hace falta ejecutar antes. La primera lista dice qué parte ves:

- **Solo “Total por ciudad”**: las líneas del nodo seleccionado. Sirve para entender qué hace.
- **“Total por ciudad” y lo que necesita**: un script completo que llega hasta él.
- **“Total por ciudad”, lo que lo usa y lo que necesitan**: la rama entera.
- **Todo el workflow**: el script completo, con todas las salidas.

Cambia a la vez que el workflow.

<a id="languages"></a>

## En qué lenguaje

Elige en **Lenguaje**. No todos pueden hacer lo mismo:

| Lo que usa el workflow | Python | R | SQL Server |
|---|---|---|---|
| Pasos normales, cruces y sumas | Sí | Sí | Sí, casi todos |
| If, Switch y Select | Sí | Sí | No |
| Mostrar | Sí | Sí | No |
| Bucles | Sí | No | No |
| Assert y alternativas | Sí | No | No |
| Tus funciones | Sí | No | No |

En Python hay tres versiones: con Databroom, que es la más corta, con pandas y con Polars. Las dos últimas no necesitan Databroom.

Si algo no se puede escribir en un lenguaje, el script se detiene ahí y lo dice. Nunca hace otra cosa distinta en su lugar.

<a id="take"></a>

## Llevártelo

- **Copiar** lo pone en el portapapeles.
- **Guardar como script…** escribe un archivo, en el proyecto o en otra carpeta.
- **Exportar notebook…** hace un notebook de Jupyter con una celda por paso.
- **Abrir en Código** lo lleva al módulo Código, donde se puede editar y ejecutar. Lo que cambies allí no cambia el workflow.

El script lee tus archivos por su ruta completa. Si los mueves o lo ejecutas en otro equipo, cambia esas rutas, que están al principio.

<a id="order"></a>

## En qué orden se escriben los pasos

Cuando hay varias ramas, sus pasos se pueden escribir en más de un orden. **Orden…** lo decide:

- **Automático**: los pasos de una rama van juntos. Suele bastar.
- **Asistido**: eliges tú en los puntos donde podrían ir varios.
- **Manual**: arrastras cada paso a su sitio.

Un paso nunca va antes de lo que necesita. Esto cambia cómo se lee el script, no lo que calcula ni cómo se ejecuta el workflow.

<a id="differences"></a>

## Lo que el script hace de otra forma

Encima del código, unos avisos dicen en qué no es igual que el workflow. Los más frecuentes:

- Usa un solo motor para todo, aunque algún paso tenga el suyo.
- No reintenta un paso que falla, y se detiene si falla una rama.
- Si un paso está congelado, lee la tabla guardada.

<a id="mistakes"></a>

## Si algo no sale

- *El script se detiene en un paso.* Ese lenguaje no puede escribirlo. Prueba con uno de Python.
- *Pregunta antes de escribir el código.* Para algunos lenguajes hay que leer los datos, y son muchos. Pulsa **Escribir el código**.
- *El script no encuentra un archivo.* La ruta es la de tu equipo. Cámbiala al principio del script.
