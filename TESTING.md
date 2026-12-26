# Probar Databroom GUI en modo desarrollo

Esta guía explica cómo ejecutar la GUI **sin compilar el frontend React**: el backend FastAPI corre desde
el código fuente y Vite sirve la interfaz directamente desde `frontend/src`, con recarga en caliente (los
cambios en `.tsx`/`.css` se ven al guardar, sin `npm run build`).

```text
Navegador ──► http://localhost:5173  (Vite: React desde el código fuente)
                    │  /api/*  (proxy)
                    ▼
              http://127.0.0.1:8765  (FastAPI: databroom-gui --no-browser)
                    │
                    ▼
              databroom (Core, instalado en modo editable desde ../databroom_core)
```

## 1. Preparación (una sola vez)

Requisitos: Python ≥ 3.10 y Node.js ≥ 20. Los comandos se ejecutan desde la carpeta `databroom_gui/`.

PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -e ..\databroom_core -e ".[dev]"
cd frontend
npm install
cd ..
```

Git Bash / macOS / Linux (en macOS y Linux usa `.venv/bin/` en lugar de `.venv/Scripts/`):

```bash
python -m venv .venv
.venv/Scripts/python -m pip install -e ../databroom_core -e ".[dev]"
(cd frontend && npm install)
```

Core queda instalado en modo editable: los cambios en `../databroom_core/src` se usan al reiniciar el backend.

## 2. Ejecutar (dos terminales)

**Terminal 1: backend**

```powershell
.\.venv\Scripts\databroom-gui --no-browser
```

Escucha en `http://127.0.0.1:8765`. Si abres esa dirección directamente verás la app compilada o, si no
existe, una página que dice *"The frontend is not built"*: es lo esperado, en desarrollo no se usa.

**Terminal 2: frontend**

```powershell
cd frontend
npm run dev
```

Abre **http://localhost:5173**. Vite reenvía todas las llamadas `/api/*` al backend del puerto 8765.

Para detener: `Ctrl+C` en cada terminal. Si quedaban cambios sin guardar, se conservan en su copia de recuperación
y *Inicio* los ofrece al volver a arrancar; una sesión rápida sin cambios se borra.

### Cuándo reiniciar

| Cambio en | Qué hacer |
|---|---|
| `frontend/src/**` | Nada: Vite recarga solo. |
| `src/databroom_gui/**` (backend) | Reiniciar la terminal 1. |
| `../databroom_core/src/**` (Core) | Reiniciar la terminal 1. |
| `pyproject.toml` / `package.json` | Reinstalar (`pip install -e ...` / `npm install`) y reiniciar. |

## 3. Probar sin tocar tus carpetas reales (recomendado)

Por defecto los proyectos nuevos se proponen en `Documentos/Databroom` y la lista de recientes se guarda en
`%APPDATA%\databroom\recent.json`. Para una sesión de pruebas aislada, define estas variables **antes** de
arrancar el backend:

PowerShell:

```powershell
$env:DATABROOM_GUI_CONFIG_DIR = "$env:TEMP\databroom-dev\config"
$env:DATABROOM_GUI_PROJECTS_DIR = "$env:TEMP\databroom-dev\projects"
.\.venv\Scripts\databroom-gui --no-browser
```

Git Bash:

```bash
DATABROOM_GUI_CONFIG_DIR="$TEMP/databroom-dev/config" \
DATABROOM_GUI_PROJECTS_DIR="$TEMP/databroom-dev/projects" \
.venv/Scripts/databroom-gui --no-browser
```

Borra `databroom-dev` cuando termines para empezar desde cero.

## 4. Recorrido manual sugerido

1. Home → **Nuevo proyecto** → escribe un nombre → **Crear proyecto**: se abre *Elige un módulo* (0.4) con el
   último módulo usado preseleccionado; elige **Data Cleaning** → **Abrir módulo**. `Esc` cierra la ventana y te
   deja en Inicio con el proyecto cargado.
2. Clic en el nombre del proyecto (barra superior) → renómbralo: aparece **● Sin guardar**.
3. `Ctrl+S`: desaparece el indicador; revisa `project.broom.json` en la carpeta del proyecto.
4. **Inicio** → el proyecto aparece en **Recientes**.
5. **Abrir** → navega con el explorador de carpetas; las carpetas de proyecto llevan la etiqueta *Proyecto*.
6. **Sesión rápida** → **Guardar** → *Guardar sesión como proyecto*.
7. Con cambios sin guardar, intenta abrir otro proyecto: debe aparecer el diálogo *Cambios sin guardar*.
8. En Data Cleaning, **Importar datos** (o **+** junto a *Datasets*) → navega hasta un CSV, Excel, JSON o
   Parquet → **Siguiente** (o doble clic). La vista previa muestra las primeras 50 filas. En un CSV separado
   por `;` aparece *Parece separado por Punto y coma (;)* → **Usar**. Prueba *Otro…* con un símbolo como `~`
   (una letra no se acepta), la codificación (`cp1252` para archivos de Excel en español) y, en un Excel, la
   hoja. **Atrás** vuelve al explorador. **Importar**. Marca *Copiar el archivo al proyecto* para guardar una
   copia en `datasets/`; si no, el proyecto usa el archivo donde está.
9. La tabla muestra todo el dataset (*N filas · M columnas*): desplázate hasta el final y a la derecha; las
   filas se cargan por bloques al hacer scroll (gris mientras llegan). Cada encabezado indica el tipo y los
   nulos (número y %) calculados sobre todos los datos. La barra de estado muestra motor, filas y columnas.
    Selección (0.3): haz clic en una celda y Mayús+clic en otra, o arrastra; la línea sobre la tabla indica
    el tamaño (*3 × 2 (6 celdas)*). Clic en un encabezado o en un número de fila selecciona la columna o la
    fila entera; `Ctrl+A`, todo. Con el teclado: flechas, Mayús+flechas, `Ctrl+Fin` (la tabla se desplaza a la
    última fila), `Ctrl+Inicio`, `Esc`. `Ctrl+C` y pega en Excel o en un editor: valores separados por
    tabuladores; `Ctrl+Mayús+C` añade los nombres de columna. Copiar una columna entera incluye filas que no
    se han cargado.
    Edición (0.3): selecciona una celda y escribe un valor (o `F2`, `Intro` o doble clic); `Intro` guarda y baja.
    En una columna numérica escribe `abc`: aparece el aviso y no se guarda; `Esc` cancela. En el panel de
    pasos aparece *Editar celdas a mano* con *N celdas · columnas*; edita otra celda: el mismo paso crece.
    `Ctrl+Z` deshace la última edición. Copia en Excel un bloque de 2 × 2, selecciona una celda y `Ctrl+V`;
    pégalo en la última fila: aviso de que no cabe y no cambia nada. `Supr` vacía la selección. Clic derecho
    en una celda, en un encabezado o en un número de fila (o `Mayús+F10`): copiar, pegar, editar, vaciar y
    operaciones ya rellenadas (filtrar por el valor, ordenar, renombrar…) que se revisan antes de aplicar.
    Mientras ves un paso anterior la tabla es de solo lectura.
10. Menús **Limpiar** y **Transformar**: las operaciones de Core agrupadas por categoría. Abre varias: el
    formulario se genera desde el esquema de parámetros (ayuda traducida de Core debajo de cada campo).
    **Aplicar paso** sin rellenar un obligatorio marca el campo y lleva el foco a él. Aplica un paso: aparece en
    *Pasos* y el proyecto queda *Sin guardar*. Prueba un paso inválido (filtrar por una columna que no
    existe): el diálogo queda abierto con el mensaje de Core.
    La columna **Vista previa** se actualiza al dejar de escribir: con un dataset de más de 1 000 filas indica
    *Aproximado: muestra de 1 000 de N filas*; con *Ordenar observaciones* aparece además el aviso de que la
    operación depende de todas las filas. Un parámetro inválido muestra el error de Core en la vista previa y
    cerrar el diálogo no registra ningún paso.
    Combinar (0.3): importa un segundo archivo (p. ej. clientes) en el mismo proyecto. En el primero,
    **Combinar → Cruzar conjuntos de datos**: *other* lista el otro dataset (estado actual) y los snapshots;
    al elegirlo, *right_on* ofrece también sus columnas y la vista previa ya muestra las columnas unidas.
    **Aplicar paso**: en *Snapshots* aparece el snapshot (*De clientes · filas × columnas · Lo usa …*) y en
    `snapshots/` un `.parquet`. Cambia el dataset de clientes (un paso cualquiera): el snapshot pasa a
    *Desactualizado* y el primer dataset no cambia; **Actualizar snapshot** cambia sus datos y el botón de
    deshacer lo devuelve. La papelera está desactivada mientras un paso lo use. Guarda el pipeline del primer
    dataset en otra carpeta: el diálogo avisa de que depende de snapshots y deja `<nombre>_snapshots/`.
    Guarda, cierra y vuelve a abrir: el manifiesto es versión 2 y el join se reproduce.
11. Historial: en *Pasos*, haz clic en un paso intermedio o en *Origen*: la tabla muestra ese estado y aparece
    *Viendo paso k de n · Volver al final*; Deshacer y Rehacer quedan desactivados.
    **Volver al final**. Pulsa **Deshacer** (o `Ctrl+Z` fuera de un campo de texto): desaparece el último paso
    y el proyecto queda *Sin guardar*; **Rehacer** (`Ctrl+Y` o `Ctrl+Shift+Z`) lo recupera. Aplicar un paso
    nuevo después de deshacer descarta lo deshecho.
    Desde ese estado (0.3), abre una operación de Limpiar o Transformar: arriba del modal elige
    **Insertar como paso k+1** (la vista pasa al paso nuevo), **Reemplazar los pasos siguientes** (el primer clic
    nombra los pasos que se quitarán; *Sí, reemplazar* lo confirma y `Ctrl+Z` lo deshace) o **Crear un dataset
    nuevo** (elige el nombre: aparece en *Datasets* con los pasos 1..k y el paso nuevo, y el original no cambia).
    **Nuevo dataset desde aquí…** en el aviso, o **Nuevo dataset hasta este paso…** en el menú **⋯** de un paso,
    crea el dataset sin paso nuevo.
12. Gestión de pasos (0.3): con tres o más pasos, abre el menú **⋯** de un paso → **Editar…**: el modal se abre
    con sus parámetros y la vista previa usa el estado anterior al paso. Debajo indica si los pasos siguientes
    siguen funcionando. Cambia un parámetro para romper un paso posterior (p. ej. desactiva *snake_case* en el
    paso que limpia los nombres de columna cuando un filtro posterior usa el nombre ya limpio, como `amount`): el modal avisa *Con este cambio fallará el paso
    k…*; **Guardar cambios** lo acepta, el paso queda marcado (*Falla:*), los siguientes *no ejecutado*, la
    tabla muestra el estado anterior y Limpiar / Transformar quedan desactivados. `Ctrl+Z` lo deshace.
    Arrastra un paso por su asa (⋮⋮) a otra posición, o enfoca el asa y usa Espacio, flechas y Espacio.
    **Desactivar** tacha el paso (*desactivado*) y la tabla cambia; **Activar** lo recupera. **Subir / Bajar**
    y **Eliminar**. Cada cambio se deshace con **Deshacer** y se rehace con **Rehacer**; tras guardar y reabrir
    el proyecto, el orden y los pasos desactivados se conservan.
13. Pipelines: **Exportar → Pasos como pipeline…** → *En el proyecto*: aparece en *Pipelines* con su número de
    pasos y el archivo queda en `pipelines/`. Repite con el mismo nombre: pide confirmación para reemplazar.
    Exporta otra vez eligiendo *Exportar a otra carpeta*. Importa un segundo dataset y aplica el pipeline (clic
    en él en el panel, o **Importar → Pipeline…** y elige el `.json` exportado): sus pasos se añaden y la tabla
    cambia. Un pipeline con un paso que no aplica (p. ej. renombrar una columna inexistente) muestra
    *No se añadió ningún paso. Step k (…)* y el dataset queda igual.
14. Exportar datos: **Exportar → Datos…**, elige carpeta, nombre y formato (CSV, Excel, JSON o Parquet) y pulsa
    **Exportar**: indica filas y columnas escritas y la ruta. Repite con el mismo nombre: pide confirmación para
    reemplazar. Intenta exportar con el nombre y la carpeta del archivo de origen: no se permite. Haz clic en un
    paso anterior y exporta: el diálogo dice qué paso se exporta. El proyecto no queda *Sin guardar*.
15. `Ctrl+S`, detén el backend, arráncalo de nuevo y abre el proyecto desde **Recientes**: cada dataset se
    reconstruye leyendo su origen y reaplicando sus pasos.
16. **Ajustes** / **Preferencias**: tema claro/oscuro/sistema, idioma español/inglés, (0.4.2) motor al importar y (0.4)
    límite de tiempo de los scripts (10 minutos por defecto).
17. Módulo Código (0.4): con un dataset con pasos, abre **Código** en el menú de módulos de la barra superior (o Inicio → Módulos → **Abrir**
    en la tarjeta *Código*). Columnas *Pasos | código | Vista previa*: elige otro lenguaje (pandas, polars, R, T-SQL); haz clic
    en un paso: el código llega hasta ese paso, sus líneas quedan marcadas y la frase sobre el editor dice cuáles;
    la vista previa muestra los datos de ese estado. Edita el código en el estado actual: aparece *Editado a mano…* y
    **Regenerar** lo descarta. Data Cleaning no tiene vista de código ni enlace a este módulo.
18. **Guardar como script…** → *En el proyecto*: aparece en *Scripts* y se abre en su pestaña; **Exportar
    notebook…** escribe `<nombre>.ipynb` (no para T-SQL). Ábrelo en Jupyter: una celda por paso.
19. Ejecutar (0.4): en la pestaña de un script Python, **Ejecutar**: la primera vez pide confirmar que confías en
    el script (la casilla es obligatoria). La consola bajo las columnas muestra la salida y cómo terminó; la barra
    de estado dice qué script se ejecuta. Prueba uno largo (`import time; time.sleep(60)`) y **Cancelar
    ejecución**. Edita el archivo fuera de la app y ejecútalo otra vez: vuelve a pedir confirmación. Los scripts
    de SQL Server no se ejecutan desde la app (lo dice la pestaña); los de R, solo con R instalado.
20. Código de un pipeline (0.4): guarda los pasos de un dataset como pipeline *En el proyecto*, importa otro
    dataset y, en Código, elige el pipeline en **Origen del código** y el dataset en **Aplicado a**: el código,
    los pasos y la vista previa son los del pipeline aplicado al archivo de ese dataset; el dataset no cambia.

21. Recuperar cambios (0.4.2): con un proyecto guardado, aplica un paso más y **no guardes**. Detén el backend (`Ctrl+C`,
    o mata el proceso) y arráncalo otra vez: *Inicio* muestra **Cambios sin guardar** con la hora de la última copia.
    **Recuperar** abre el proyecto con el paso y *Sin guardar*; `project.broom.json` no cambia hasta que guardes.
    Repite y abre el proyecto desde *Recientes*: pregunta entre **Recuperar cambios** y **Abrir sin esos cambios**.
    Haz lo mismo con una **Sesión rápida**: se conserva con los archivos copiados hasta **Descartar…**.
22. Continuar (0.4.2): deja activo el segundo dataset y la pestaña *Perfil*, guarda y reinicia el backend: *Inicio*
    ofrece **Último proyecto → Continuar** y Data Cleaning se abre en ese dataset y esa pestaña.
23. Dos ventanas (0.4.2): arranca otro backend en otro puerto con la misma configuración y abre el mismo proyecto. Al
    cambiar algo en la segunda, la barra superior dice *sin copia de recuperación*.
24. Operación propia (0.4.2): en Código, **+** en la sección *Operaciones*. Cambia la plantilla y mira cómo cambia *Su
    formulario*; **Probar** la ejecuta sobre 1.000 filas. Escribe un error a propósito: marca la línea. **Guardar en el
    proyecto** y aplícala en Data Cleaning → **Mis operaciones**. Vuelve a Código, cámbiala y guarda: ofrece actualizar
    el paso. Prueba también `while True: pass` y **Cancelar** (Probar se detiene sola a los 30 s).
25. Código ajeno (0.4.2): guarda el proyecto, ciérralo y borra `trusted_functions.json` de la carpeta de configuración de
    pruebas. Al abrirlo, la tabla llega hasta el paso anterior y ofrece **Revisar código**. Con **No ejecutar** no cambia
    nada; al permitirlo, el paso se ejecuta.
26. Macro (0.4.2): con varios pasos hechos, **Mis operaciones → Crear macro…** (o el icono junto a *Pasos*). Deja fuera
    uno, marca qué pregunta y ponle nombre. Aplícala a otro dataset: es un solo paso, y *Qué hace* muestra los de dentro.
    Una edición de celdas sale desactivada con el motivo. Edítala desde la sección *Operaciones*: ofrece actualizar el
    paso. Guárdala en tu biblioteca y úsala desde otro proyecto.
27. Pickle (0.4.2): crea uno con `python -c "import pandas as pd; pd.DataFrame({'a': [1, 2], 'b': [1, 'x']}).to_pickle('prueba.pkl')"`
    e impórtalo. No se lee nada hasta marcar **Confío en este archivo**; entonces sale la vista previa, con el aviso de
    que `b` se guarda como texto. Impórtalo, guarda, borra el `.pkl` y reabre el proyecto: todo sigue ahí, en
    `datasets/prueba.parquet`.
28. Motor (0.4.2): en **Ajustes → Motor al importar** elige *Polars*. Al importar un archivo ya sale elegido; la barra de
    estado dice *Motor: Polars*. Importa el mismo archivo con *pandas*: cada dataset conserva el suyo al reabrir.
29. Opciones de lectura (0.4.3): importa un CSV separado por `;` dejando el separador automático (sale una sola
    columna) y añade un paso que use una columna. **Importar → Opciones de lectura…** abre el formulario con los valores
    actuales; elige *Punto y coma (;)*: la vista previa cambia. **Aplicar**: el paso se conserva y ahora funciona.
    **Deshacer** vuelve a la lectura anterior y **Rehacer** a la nueva. Con *Nuevo dataset desde aquí* y otra
    codificación en el segundo, el primero no cambia.
30. Aviso de Polars (0.4.3): crea un CSV cuya columna tenga números hasta la fila 12.000 y después un texto, por ejemplo
    `python -c "import pandas as pd; pd.DataFrame({'code': [str(i % 7) for i in range(12000)] + ['n/d'] * 100}).to_csv('codigos.csv', index=False)"`,
    e impórtalo con el motor *Polars*. En la pestaña con una *i* del borde derecho, Data Cleaning dice *Polars no pudo leer
    este archivo directamente* con el motivo, y Código → *Archivo de origen* también. **Guardar una copia Parquet en el proyecto**: el aviso desaparece, el origen
    es `datasets/codigos.parquet` y los datos no cambian. **Deshacer** vuelve al CSV.
31. Recuperación completa (0.4.3): en un proyecto guardado, abre un script en Código y escribe algo sin guardarlo;
    en Data Cleaning añade dos pasos y pulsa **Deshacer**. Cierra la terminal del servidor sin guardar (o termina el
    proceso). Al arrancar de nuevo, **Inicio → Recuperar**: el script vuelve con su texto sin guardar (con el punto en
    la pestaña) y **Rehacer** devuelve el paso deshecho. Después, **Nuevo proyecto**: el diálogo nombra el script con
    texto sin guardar y, al descartar, sus pestañas se cierran.
32. Tamaño de la interfaz (1.0.1): en una pantalla de 720 px de alto (o con la resolución de Windows a 1280 × 720) la app
    sale al 80 % y cabe lo mismo que en 1080 sin hacer zoom; entre 801 y 960 px, al 90 %. **Ajustes → Tamaño de la
    interfaz** lo fija en 100, 90 u 80 %. Cámbialo con la tabla desplazada y una celda seleccionada: la selección sigue en
    su celda. Los menús se abren junto a su botón y los pasos se arrastran igual.
33. Ancho del panel izquierdo (1.0.1): arrastra su borde derecho; doble clic vuelve al ancho inicial. Con el teclado,
    lleva el foco al borde y usa las flechas, `Inicio` y `Fin`. El ancho se conserva al recargar y al cambiar de módulo.
34. Menú de módulos (1.0.1): el botón de la barra superior tiene el icono y el nombre del módulo en uso. Al pulsarlo baja
    la lista sobre la pantalla, sin mover el contenido; al pasar el cursor por un módulo (o llegar con las flechas), su
    descripción sale al pie.
35. Avisos al borde (1.0.1): importa un archivo eligiendo solo algunas filas. La tabla ocupa todo su sitio y a la
    derecha, a la altura de *Datos | Perfil | Esquema*, queda una pestaña con el icono de base de datos. Con el cursor
    encima sobresale un poco; con un clic abre el aviso sobre la tabla, que se cierra al sacar el cursor, con `Esc` o al
    pulsar fuera. Pulsa **Procesar todo** y saca el cursor: la pestaña marca cómo termina. El aviso de Polars (punto 30)
    funciona igual, debajo.
36. Importar una carpeta (1.0.1): prepara una carpeta con varios CSV (uno separado por `;`), un Excel y una subcarpeta con
    otro archivo. En el primer paso de **Importar**, **Importar toda la carpeta…** lista los archivos que se pueden
    importar; marca *Incluir subcarpetas* y desmarca alguno. Configura la lectura una vez para todos los CSV y aparte la
    del archivo separado de otra forma, que sale señalado. Al importar, cada archivo es un dataset; si uno no se puede
    leer, los demás se importan y el error dice cuál fue.
37. Eliminar filas (1.0.1): haz clic en el número de una fila y `Ctrl` + clic en otras no seguidas; el resumen dice cuántas
    hay. Elimínalas con el menú contextual o con `Ctrl+Supr`: queda un paso con sus posiciones. Elimina otra más: se une
    al mismo paso. **Deshacer** las devuelve. Después desactiva o cambia un paso anterior: el paso avisa de que revises las
    filas, y en su menú está **Las filas son correctas**.
38. Descripción de un paso (1.0.1): en el menú de un paso, **Añadir descripción…**; escribe Markdown (una lista, negrita)
    y mira *Vista previa*. El paso muestra la primera línea y, al desplegarla, el texto con formato. En **Código** sale
    como comentario encima del código del paso y, en el notebook exportado, en una celda de texto entre el título y el
    código. Guarda y reabre el proyecto: sigue ahí.

De aquí en adelante, el **Pipeline Builder** (1.0.2). Su guía ([docs/wiki/pipeline-builder/es](docs/wiki/pipeline-builder/es/README.md))
dice paso a paso cómo se hace cada cosa y qué debe salir. Lo más rápido es seguirla en la app:

39. Guía y ejemplo: abre el módulo sin ningún workflow. La pantalla vacía ofrece la guía y el proyecto de ejemplo. Sigue
    [Empezar desde cero](docs/wiki/pipeline-builder/es/quick-start.md): Cali 6, Bogotá 3 y Medellín 2. El «?» de los menús, del panel y de
    las ventanas abre la guía en su apartado. Cambia de idioma y de tema: cambian los textos y las capturas.
40. Un caso completo: en el proyecto de ejemplo, ejecuta el workflow de
    [Un caso completo](docs/wiki/pipeline-builder/es/full-case.md) y compara sus cifras. Congela un paso, cambia algo anterior y ejecuta: el
    paso da lo mismo y dice que está desactualizado.
41. Decisiones y bucles: en los ejemplos de [Decisiones](docs/wiki/pipeline-builder/es/decisions.md) y
    [Bucles](docs/wiki/pipeline-builder/es/loops.md), cambia la condición de un If para que elija la otra rama (los pasos de la que no
    se elige quedan en *Rama no elegida*) y abre el interior de un For Each para ver una vuelta.
42. Datasets de un workflow: en **Guardar resultados…**, elige **Datasets del proyecto** y guarda uno **Vinculado** y otro
    **Independiente**. Cambia el workflow y ejecútalo: en Data Cleaning, el vinculado avisa y se actualiza sin perder sus
    pasos; el independiente no cambia.
43. Código y versiones: en la pestaña *Código* de los resultados sale el script del workflow. Cambia un pipeline o una función que use:
    el nodo sigue en su **Versión fijada** hasta que elijas otra en **Versiones…**.
44. Compartir: exporta un workflow como paquete e impórtalo en otro proyecto; exporta un proyecto entero desde su tarjeta de
    **Inicio** e impórtalo en otra carpeta. Los datos solo van si los marcas, y el código propio no se ejecuta hasta revisarlo.
45. Un proyecto de la 1.0.1: ábrelo, guárdalo y compruébalo todo igual. Su carpeta sigue abriéndose con la 1.0.1.

La documentación interactiva de la API está en `http://127.0.0.1:8765/api/docs`. Las llamadas que escriben
(POST/PUT/PATCH/DELETE) necesitan la cabecera `X-Databroom-Client: 1`; sin ella el backend responde 403 a propósito.

## 5. Pruebas automáticas

```powershell
.\.venv\Scripts\python -m pytest          # backend (FastAPI, proyectos, explorador)
cd frontend
npm run typecheck                         # TypeScript
npm test                                  # Vitest + Testing Library (backend simulado)
npm run e2e                               # Playwright: la app compilada contra el servidor real
cd ..
python -m flake8                          # estilo, con la configuración de .flake8 (la de databroom_core)
```

`tests/test_core_contract.py` comprueba que la GUI usa Core solo por su API pública (`docs/public-api.md` de Core):
solo `services/core_adapter.py` y `services/function_worker.py` importan Core, cada nombre que usan está en el
`__all__` de un módulo público y de un `Broom` solo leen miembros públicos. Si hace falta algo interno de Core, se
pide en Core un nombre público en vez de usarlo.

`tests/test_workflows.py` cubre los workflows del proyecto: cambios sin guardar y recuperación, revisiones, archivos
de una versión más nueva o perdidos (nunca se reescriben), importación y exportación, rutas fuera de `workflows/`,
el catálogo de nodos y los problemas de un grafo, y deshacer y rehacer (también tras recuperar).
`tests/test_components.py`: nodos hechos de un pipeline guardado, una función o una macro: fijados a su versión o siempre
en la última, qué cuenta como otra versión, las que se conservan al reemplazarlas (también sus datos), lo que cambiaría
en un nodo con otra, resultados que quedan antiguos, originales que faltan o no se leen, y exportar sin seguir nada.
`tests/test_subpipelines.py`: subpipelines desde pipelines e historiales con sus snapshots, una cadena de nodos como
uno, y el código de un workflow, que solo se ejecuta tras confirmarlo. `tests/test_workflow_runs.py`: ejecución con los datasets del
proyecto como fuentes, preview frente a completa, filas por nodo, resultados antiguos, publicación protegida,
funciones no confiables y cancelación como tarea, y las columnas que llegan a un nodo (sin guardar ninguna
ejecución, ni correr código no confiable). `tests/test_workflow_execution.py`: qué nodos quedan antiguos tras un
cambio, el progreso de una ejecución, la vista previa nueva que cancela a la anterior, el perfil de un nodo y los
límites de lo que se ejecuta sin pedirlo. `tests/test_workflow_snapshots.py`: nodos congelados (tomar, comprobar si
están al día, archivos que faltan o cambian, los que se borran al cerrar, exportar e importar con sus datos), fuentes
que se quedan en un paso y snapshots del proyecto como fuente. `tests/test_workflow_history.py`: lo que sigue cuando un paso falla,
guardar una ejecución hecha en parte, un archivo que falta o vuelve cambiado, y el registro de ejecuciones (aparte del
proyecto, con límite, sin datos y sin detener nunca una ejecución).

`tests/test_old_projects.py` abre los proyectos que guardó cada versión publicada (`tests/fixtures/projects/`). Al
publicar una versión, añade su tag a `TAGS` en `tools/project_fixtures.py` y genera sus proyectos con un entorno
desechable: `python tools/project_fixtures.py --python <entorno>\Scripts\python.exe --tags databroom-gui-vX.Y.Z`. Antes
de crear el tag, `--rev HEAD` toma la versión del commit (y `--core-rev`, la de Core). Desde la 1.0.2 cada proyecto trae
también un workflow, que tiene que dar lo mismo, y el proyecto en un solo archivo.

### Pruebas end-to-end (Playwright)

`npm run e2e` compila la app en `frontend/e2e/.app` y recorre la interfaz en Chromium contra el servidor de verdad.
La primera vez hay que descargar el navegador; basta el de sin ventana: `npx playwright install --only-shell chromium`
(en Linux, con `--with-deps`).

- **Siete recorridos** (`frontend/e2e/*.spec.ts`): proyecto nuevo con CSV, hoja de Excel y pickle, pasos, deshacer,
  rehacer, guardar y reabrir; opciones de lectura y el aviso de Polars con su copia Parquet; el módulo Código (código
  en varios lenguajes, notebook y un script guardado que se ejecuta); una macro y una función propia escrita en
  Código; recuperar los cambios de un servidor que se cerró de golpe; un archivo de 1,2 millones de filas con una
  muestra, Procesar todo y la exportación completa; y uno **solo con teclado** (crear el proyecto, importar, aplicar
  un paso y guardar con Ctrl+S), que además exige que cada elemento por el que pasa el foco lo muestre.
- **Pipeline Builder** (`workflow.spec.ts`): crear un workflow, añadir nodos (teclado, clic y arrastre), conectar,
  rechazar una conexión, mover, desplazar, centrar, selección múltiple, guardar, reabrir y borrar. En Vitest, el
  adaptador (`graphAdapter.test.ts`) y el canvas (`Canvas.test.tsx`, con `test/flow.ts` para lo que jsdom no tiene).
- **Documentar un workflow** (`canvas.spec.ts`): grupo, comentario, nota y Markdown, redimensionar, arrastrar al
  grupo, moverlo, deshacer y rehacer, copiar y duplicar, colapsar, guardar y reabrir. En Vitest,
  `canvasDocument.test.ts` (grupos, notas y copiar/pegar sobre el documento) y `Documentation.test.tsx`.
- **Menús de nodos y panel colapsado** (`workflow.spec.ts`): el panel del espacio de trabajo empieza colapsado en
  Pipeline Builder, la ayuda de cada menú, los paneles bajo su botón y dentro de una ventana de 1024 px (solo iconos).
  En Vitest, `Palette.test.tsx` y `SidePanelCollapse.test.tsx`.
  También, un nombre largo sin espacios: parte en los `_` dentro de su caja y del marco de un grupo.
- **Menú contextual del canvas** (`canvas-menu.spec.ts`): insertar donde se abre, con ratón y teclado, dentro de un
  grupo, y el menú del navegador sobre un nodo y sus campos; también en una ventana de 1024 px. En Vitest,
  `CanvasMenu.test.tsx`.
- **Reutilizar pasos** (`subpipelines.spec.ts`): un grupo convertido en subpipeline que da las mismas filas y se
  deshace de una vez, una selección que no puede serlo, los nodos de un pipeline guardado y de los pasos de un dataset que
  no cambian con el original, una validación, y un workflow importado cuyo código no se ejecuta hasta revisarlo. En
  Vitest, `Reuse.test.tsx`. Las pruebas que abren el módulo importan `canvasTests.ts`, que lo carga antes de empezar.
- **Versiones** (`components.spec.ts`): un pipeline guardado que se queda en su versión aunque cambie el original,
  comparar y usar otra, deshacerlo, seguir siempre la última y revisarla, y lo que pasa cuando falta el archivo; y una
  función cuya versión nueva se escribe en el módulo Code, con el campo que pierde su valor. En Vitest,
  `Components.test.tsx`; en Python, `test_components.py`.
- **Configurar un paso** (`node-config.spec.ts`): los mismos parámetros desde el nodo, el panel y el diálogo (este
  solo con teclado), un valor que Core rechaza sin guardar ni ejecutar, las columnas que llegan al nodo, y el ancho y
  colapso del panel. En Vitest, `Configuration.test.tsx`.
- **El caso completo del Pipeline Builder** (`mvp.spec.ts`): préstamos y clientes limpiados por separado (uno con un
  pipeline guardado, otro con el historial de su dataset), unidos y con dos resultados, dibujado y documentado en el
  canvas; se guarda en dos archivos, uno se abre en Data Cleaning, el proyecto se reabre igual, y el workflow exportado
  da lo mismo en un proceso con solo Core.
- **Ejecutar un workflow** (`execution.spec.ts`): vista previa al seleccionar, ejecución completa, las cuatro vistas
  del resultado, lo que queda antiguo tras un cambio, el modo reactivo y un paso que falla. En Vitest,
  `Execution.test.tsx` (los tres modos, respuestas que llegan tarde, cancelar, páginas y guardar resultados).
- **Si un paso falla** (`error-policies.spec.ts`): detener todo, seguir con la otra rama y guardarla tras confirmarlo,
  usar otro nodo en su lugar, un archivo que desaparece y vuelve mientras el nodo espera, y el historial. En Vitest,
  `Failure.test.tsx`.
- **Memoria y caché** (`memory-cache.spec.ts`): un workflow sin memoria para sus resultados, el que ya no se conserva y se
  calcula de nuevo sin perder los demás, otro que está en disco al reabrir el proyecto, y en Ajustes, los límites
  generales y vaciar la caché. En Vitest, `Resources.test.tsx` y `ResourceSettings.test.tsx`; en Python,
  `test_workflow_cache.py`.
- **Parámetros** (`parameters.spec.ts`): un parámetro del workflow dado a un nombre de una expresión, el valor más alto de
  una columna sacado por otro paso, ejecutar con otros valores (y uno fuera de sus límites), el historial, un parámetro sin
  valor que se pide al ejecutar y luego sale de este equipo, exportar y los de Ajustes. En Vitest,
  `WorkflowParameters.test.tsx`, `ComputerParameters.test.tsx` y `parameters/values.test.ts`; en Python,
  `test_workflow_parameters.py`.
- **Decisiones** (`decisions.spec.ts`): un Switch que elige por valor y por condiciones, el cambio de modo y lo que
  perdería, el orden de los casos con teclado y ratón, la rama que no se ejecuta (en el canvas, en los resultados, en una
  vista previa y al guardar), el Select con sus columnas, y un Assert con reglas hechas con el formulario y como JSON, que
  detiene, enseña las filas que no cumplen o solo avisa. En Vitest, `Deciding.test.tsx`, `Checking.test.tsx`,
  `decisionLogic.test.ts` y `operations/rules/rules.test.ts`; en Python, `test_workflow_branches.py`.
- **Snapshots** (`snapshots.spec.ts`): congelar un paso, que dé lo mismo aunque cambie lo anterior y diga que está
  desactualizado, tomarlo de nuevo, descongelarlo y deshacer, reabrir el proyecto con él, una fuente que se queda en un
  paso de su dataset y un snapshot de Data Cleaning como fuente. En Vitest, `Snapshots.test.tsx`; en Python,
  `test_workflow_snapshots.py`.
- **Datasets publicados** (`published.spec.ts`): guardar un resultado y un paso como datasets, vinculado e independiente;
  que el vinculado avise al cambiar su origen, se actualice con sus propios pasos y se deshaga; ir a su nodo, el problema
  de un dataset que sale de sí mismo, reabrir el proyecto, desvincular y los archivos que se borran al cerrar. En Vitest,
  `Published.test.tsx`; en Python, `test_published_datasets.py`.
- **El espacio de trabajo** (`layout.spec.ts`, 5 recorridos): el tamaño de la interfaz en una pantalla de 1280×720 y su
  ajuste, el ancho del panel (ratón y teclado), el menú de módulos y los avisos del borde derecho, que se abren sin
  mover la tabla.
- **Accesibilidad** (criterios de `DESIGN_GUIDE.md` §9): en cada pantalla de los recorridos, axe revisa las reglas
  WCAG 2.1 A y AA (`e2e/a11y.ts`) y comprueba que nada es más ancho que la ventana, de 1280 px. El contraste de los
  tokens de los dos temas (texto 4.5:1; controles y foco 3:1, también sobre la selección de la tabla) lo comprueba
  `src/theme/contrast.test.ts` con Vitest, que además impide atenuar texto con `opacity` (solo en controles
  deshabilitados): para atenuar texto se usa `--muted`.
- **En los dos idiomas y los dos temas**: cada recorrido corre cuatro veces (`en-light`, `en-dark`, `es-light`,
  `es-dark`), con el idioma y el esquema de color del navegador. Los textos salen de `src/i18n/locales`, así que
  las pruebas leen lo mismo que el usuario.
- **Un servidor por worker** (`e2e/server.py`, en un puerto libre), con su configuración, proyectos y carpeta
  temporal propios: nunca toca tus carpetas ni la GUI que tengas abierta. `e2e/data.py` escribe una vez los archivos
  que importan los recorridos en `frontend/e2e/.data`.
- Fallan si la página lanza un error o el servidor responde con un 5xx.
- Opciones: `DATABROOM_E2E_PYTHON` (el intérprete con la GUI y Core; por defecto `.venv`),
  `DATABROOM_E2E_WORKERS` (3 por defecto). Un solo recorrido: `npx playwright test e2e/code.spec.ts --project es-dark`
  (tras `npm run e2e`, que compila). Si uno falla, `frontend/e2e/.results` guarda la captura y la traza
  (`npx playwright show-trace <traza.zip>`).

Con 5 workers (`DATABROOM_E2E_WORKERS=5`) los 188 recorridos tardan unos 5 minutos.

### Guías de los módulos

Las páginas de `docs/wiki` se comprueban solas, también las de un módulo nuevo (reglas en `docs/wiki/README.md`):

- `frontend/src/wiki/pages.test.ts`: mismas páginas y apartados en los dos idiomas, textos en negrita que existen en la interfaz,
  enlaces e imágenes.
- `tests/test_wiki.py`: los proyectos de ejemplo se abren, son lo que construye `tools/wiki_examples` y dan las cifras que dicen
  las páginas; las operaciones se llaman como en Core.
- `frontend/e2e/wiki/`: `guide.spec.ts` lee cualquier guía, y `<módulo>.spec.ts` sigue su primera página tal como está escrita.

Si cambias un ejemplo, `python tools/wiki_examples` lo vuelve a escribir. Las capturas se hacen con `npm run wiki:shots`, o con
`npm run wiki:shots -- pipeline-builder` las de un solo módulo.

### Rendimiento con un millón de filas

`npm run perf` compila la app y mide (`frontend/e2e/million.perf.ts`, fuera de `npm run e2e`) lo que cuesta un CSV de
1.000.000 filas y 7 columnas de varios tipos (54 MB, `e2e/.data/millon.csv`, que `data.py --million` escribe la
primera vez). Con cada motor, en un servidor recién arrancado y un solo worker: abrir el archivo en el diálogo
(contar sus filas y mostrar las primeras), importarlo entero, desplazar la tabla a la mitad y al final, aplicar un
paso a todas las filas («Quitar duplicados»: quedan 990.000), el Perfil de todos los datos, el módulo Código abierto
por primera vez (con CodeMirror), guardar, y reabrir el proyecto desde Home después de reiniciar la app (se lee el
archivo y se aplica el paso). Falla si algo pasa de los límites aceptados.

Medido el 2026-12-25 con la 1.0.2 (mediana de 3 ejecuciones; AMD Ryzen 5 5600G, 16 GB, Windows 11, datos en un disco duro;
Python 3.11, pandas 3.1.2, polars 2.2.0, pyarrow 26.0.1; Chromium de Playwright a 1280×800):

| Segundos | pandas | polars | Límite aceptado |
|---|---|---|---|
| Abrir el archivo en el diálogo | 0,6 | 0,6 | 10 |
| Importarlo | 0,2 | 0,2 | 10 |
| Desplazar la tabla a la mitad / al final | 0,2 / 0,1 | 0,2 / 0,1 | 2 / 2 |
| Aplicar un paso a todas las filas | 1,0 | 0,3 | 15 |
| Perfil de todos los datos | 0,9 | 0,4 | 15 |
| Código, abierto por primera vez | 1,1 | 1,1 | 10 |
| Guardar | 0,1 | menos de 0,1 | 5 |
| Reabrir tras reiniciar la app | 1,0 | 0,5 | 15 |

La primera vez que se abre el archivo después de tiempo sin leerlo puede tardar unos 3 segundos: lo que tarda el disco.

Los límites son unas diez veces lo medido o más, para que un equipo más lento también pase. La memoria del servidor (MB,
el proceso y los que cuelgan de él; arranca en 135):

| MB | pandas | polars |
|---|---|---|
| Tras importar (pico hasta ahí) | 232 (335) | 276 (276) |
| Tras el paso | 337 | 542 |
| Tras el Perfil (pico de la sesión) | 321 (404) | 594 (635) |
| Reabierto tras reiniciar | 316 | 528 |

El límite aceptado es un pico de 1 GB por millón de filas. Con polars el servidor ocupa más memoria y los pasos y el
Perfil son más rápidos. Como reabrir un proyecto así tarda un segundo, los datasets no van a la caché en disco:
solo la usan los resultados de los workflows.

**Lo que carga la página.** CodeMirror (429 kB), el Pipeline Builder (491 kB), el módulo Código (25 kB), el lector de Markdown de las
descripciones (117 kB) y las guías (47 kB, y cada página al abrirla) se cargan la primera vez que hacen falta
(`ui/CodeEditor.tsx`, `modules/*/index.ts`, `ui/Markdown.tsx`, `wiki/`); mientras tanto el código y la descripción se ven como texto, en su sitio. Las librerías de la primera pantalla van en dos
bloques propios (`react` y `libs`, en `vite.config.ts`). Al abrir la app se cargan 1.169 kB de JavaScript (352 kB
comprimidos) de unos 2.450 kB, y ningún bloque pasa de 500 kB.

### Integración continua

`.github/workflows/tests.yml` se ejecuta en cada push y pull request: pytest en Linux (Python 3.10 a 3.13) y en
Windows, `npm run typecheck` y Vitest, los recorridos de Playwright (si uno falla, guarda el informe y las trazas como
artefacto `playwright-report`) y flake8. Instala Core desde su repositorio con `.github/install_core.sh`: la rama que
se llama como la de la GUI (o como el destino del pull request) si existe allí, si no `main`. `publish.yml`, que
publica desde `main`, instala Core desde PyPI.

## 6. Problemas frecuentes

| Síntoma | Causa y solución |
|---|---|
| Barra de estado: *Sin conexión con el servidor* | El backend (terminal 1) no está corriendo o no está en el puerto 8765. |
| `Port 5173 is in use` | Otra instancia de Vite sigue abierta; ciérrala o usa `npm run dev -- --port 5174`. |
| El backend ocupa otro puerto | Si lo arrancas con `--port 9000`, inicia Vite con `DATABROOM_API_URL=http://127.0.0.1:9000` (`$env:DATABROOM_API_URL = "http://127.0.0.1:9000"` en PowerShell). |
| 403 `forbidden_host` | Accediste con un nombre de host distinto de `localhost`/`127.0.0.1`; el backend solo acepta direcciones locales. |
| *No se encuentra el archivo de origen del dataset* | El archivo enlazado se movió o se borró; la ruta esperada aparece en el aviso. |
| Quiero el log de depuración de Core | Arranca el backend con `DATABROOM_DEBUG=1` (Core ≥ 0.7); se escribe en `logs/` del directorio actual o en `DATABROOM_LOG_DIR`. |

## 7. Versión compilada (opcional)

Para probar exactamente lo que se distribuirá (sin Vite):

```powershell
cd frontend
npm run build          # escribe src/databroom_gui/static/
cd ..
.\.venv\Scripts\databroom-gui   # abre http://127.0.0.1:8765/
```

## 8. Paquete instalable (como lo recibe un usuario)

`tools/build_dist.py` compila el frontend (`npm ci` + `npm run build`), genera sdist y wheel en `dist/` y
falla si el wheel no contiene `static/index.html`, los assets que referencia, los proyectos de ejemplo y los avisos de copyright
de las librerías que lleva la página (`static/third-party-notices.txt`, que escribe `frontend/thirdPartyNotices.ts` al compilar):

```powershell
.\.venv\Scripts\python tools\build_dist.py
```

Para probarlo en un entorno limpio (sin Node ni código fuente), con el wheel de Core construido desde
`../databroom_core` mientras esa versión no esté publicada en PyPI. `--find-links` deja que pip tome los dos wheels
locales, también para el extra `databroom[gui]` de Core, que instala la GUI:

```powershell
.\.venv\Scripts\python -m build --wheel --outdir $env:TEMP\databroom-wheels ..\databroom_core
copy dist\*.whl $env:TEMP\databroom-wheels\
python -m venv $env:TEMP\databroom-clean
& "$env:TEMP\databroom-clean\Scripts\python" -m pip install --find-links $env:TEMP\databroom-wheels "databroom[gui]==1.0.2"
& "$env:TEMP\databroom-clean\Scripts\databroom" gui    # abre la GUI en http://127.0.0.1:8765/ (o databroom-gui)
```
