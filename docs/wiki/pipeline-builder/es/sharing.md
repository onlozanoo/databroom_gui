# Compartir

Puedes enviar un workflow o un proyecto entero en un solo archivo. Tú eliges si lleva los datos.

![La ventana para exportar un workflow](../images/es/sharing-light.webp)

<!-- example: closing -->

<a id="which"></a>

## Qué enviar

| Si quieres… | Usa |
|---|---|
| Que otra persona use tu workflow en su proyecto | **Exportar…**, como **Paquete (.broomflow)** |
| Pasar todo a otro equipo, o guardar una copia | **Exportar el proyecto** |
| Ejecutarlo en este equipo sin abrir la app | **Exportar…**, como **Workflow (.json)** |
| Que alguien sin Databroom repita los cálculos | [El código](code.md), con pandas, Polars, R o SQL |

El `.json` dice dónde están tus archivos en este equipo. Para enviarlo a alguien, usa el paquete, que no lo dice.

<a id="export"></a>

## Exportar un workflow

1. Pulsa **Exportar…**, en la barra.
2. Elige **Paquete (.broomflow)**.
3. En **Qué incluye**, marca lo que quieras: los datos de sus orígenes, los de sus snapshots o el historial. Al lado se ve cuánto ocupa cada cosa.
4. Elige la carpeta y pulsa **Exportar**.

Al terminar se dice qué va a necesitar quien lo abra, como un archivo que no has incluido.

<a id="import"></a>

## Importar un workflow

1. Pulsa **Importar…**, en la barra, y elige el archivo.
2. Mira lo que trae. Todavía no se ha escrito ni ejecutado nada.
3. En **Qué leen sus orígenes**, elige de dónde sale cada tabla: el archivo que viene dentro, una tabla de tu proyecto u otro archivo.
4. Pulsa **Importar**.

Así se usa un workflow de otra persona con tus propios datos. Las tablas tienen que tener las columnas que usan sus pasos.

<a id="project"></a>

## Un proyecto entero

Se hace desde **Inicio**. En la tarjeta del proyecto está **Exportar el proyecto**, y junto a **Nuevo proyecto**, **Importar un proyecto**. Al importarlo se crea
uno nuevo en su propia carpeta: nunca se mezcla con otro.

<a id="stays"></a>

## Lo que no viaja

- Los datos, los snapshots y el historial, si no los marcas.
- Los valores de los parámetros de este equipo. En un workflow puedes marcarlos; en un proyecto no van nunca.
- El permiso para ejecutar tus funciones. Quien lo reciba tendrá que [revisar su código](reuse.md#review).
- Los archivos pickle, porque pueden ejecutar código al abrirse.

<a id="mistakes"></a>

## Si algo no sale

- *El paquete tiene un proyecto, no un workflow.* Impórtalo desde **Inicio**. Y al revés: un workflow se importa desde el Pipeline Builder.
- *Los pasos dan error tras importar.* La tabla que elegiste no tiene sus columnas. Cambia el origen o los nombres de tus columnas con *Renombrar
  variables* (`rename_columns`).
- *Usa una librería que no tienes.* La app dice cuál, pero no la instala. Instálala tú antes de ejecutarlo.
