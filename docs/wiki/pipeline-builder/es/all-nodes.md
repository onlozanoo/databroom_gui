# Todos los nodos

Una lista para encontrar cada nodo y la página que lo explica. Están en el mismo orden que los menús del canvas.

<a id="source"></a>

## Orígenes

| Nodo | Para qué sirve |
|---|---|
| Una tabla del proyecto | [Empezar con sus datos](sources-and-results.md#sources) |
| **Snapshot** | [Empezar con una copia que no cambia](sources-and-results.md#sources) |

<a id="operation"></a>

## Transformar

Todas las operaciones de Data Cleaning que cambian una tabla. Las más usadas están en [Elegir un paso](transform-and-combine.md#choose).

<a id="combine"></a>

## Combinar

| Nodo | Para qué sirve |
|---|---|
| *Cruzar conjuntos de datos* (`join`) | [Añadir columnas de otra tabla](transform-and-combine.md#join) |
| *Concatenar conjuntos de datos* (`concat`) | [Poner una tabla debajo de otra](transform-and-combine.md#concat) |

<a id="validation"></a>

## Validar

| Nodo | Para qué sirve |
|---|---|
| *Validar reglas de calidad* (`validate`) | [Un informe de lo que no se cumple](checks.md#report) |
| *Conciliar con otra fuente* (`reconcile`) | [Las diferencias entre dos tablas](checks.md#compare) |

<a id="custom"></a>

## Mis operaciones

| Nodo | Para qué sirve |
|---|---|
| Una función tuya | [Hacer lo que ningún paso hace](reuse.md#own) |
| Una macro tuya | [Varios pasos con su propio formulario](reuse.md#own) |

<a id="subpipeline"></a>

## Subpipelines

| Nodo | Para qué sirve |
|---|---|
| Un pipeline guardado | [Los mismos pasos en varios workflows](reuse.md#subpipelines) |
| **Pasos de marzo**, por ejemplo | [Una copia de los pasos de una tabla](reuse.md#subpipelines) |

<a id="value"></a>

## Valores

Cada uno toma [un valor de una tabla](parameters-and-values.md#values), para usarlo en otro paso:

| Nodo | Qué toma |
|---|---|
| **El único valor** | El de una tabla de una fila |
| **Valor más bajo**, **Valor más alto** | El mínimo o el máximo de una columna |
| **Suma**, **Media**, **Mediana** | Los de una columna |
| **Desviación estándar**, **Varianza** | Cuánto se separan sus valores |
| **Primer valor**, **Último valor** | En el orden de las filas, sin contar los vacíos |
| **Cuántos valores**, **Cuántos valores distintos** | Cuántos hay en una columna |
| **Cuántas filas** | Las de la tabla |

<a id="decision"></a>

## Control

| Nodo | Para qué sirve |
|---|---|
| **If: sí o no** | [Elegir entre dos caminos](decisions.md#if) |
| **Switch por valor** | [Un camino por cada valor de un dato](decisions.md#switch) |
| **Switch por condiciones** | [Un camino por cada condición](decisions.md#conditions) |
| **Select: la rama que se ejecutó** | [Reunir las ramas](decisions.md#select) |
| **Assert: comprobar la tabla** | [Detener el workflow si los datos están mal](checks.md#assert) |
| **For Each: repetir por grupos** | [Repetir los mismos pasos](loops.md) |

<a id="output"></a>

## Salida

| Nodo | Para qué sirve |
|---|---|
| **Salida** | [Poner nombre a un resultado](sources-and-results.md#outputs) |
| **Mostrar** | [Escribir un texto con valores](loops.md#show) |
| **Colección de valores** | [Reunir un valor de cada vuelta](loops.md#gives). Solo dentro de un bucle |

<a id="document"></a>

## Documentación

| Nodo | Para qué sirve |
|---|---|
| **Nota adhesiva** | [Un texto corto](canvas.md#tidy) |
| **Texto Markdown** | [Un texto con títulos, listas y enlaces](canvas.md#tidy) |
| **Grupo** | [Un marco alrededor de varios nodos](canvas.md#tidy) |
