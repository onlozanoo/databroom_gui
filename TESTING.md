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

Para detener: `Ctrl+C` en cada terminal. Al detener el backend se borra la carpeta temporal de una sesión
rápida que siguiera abierta.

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

1. Home → **Nuevo proyecto** → escribe un nombre → **Crear proyecto**: entras en Data Cleaning.
2. Clic en el nombre del proyecto (barra superior) → renómbralo: aparece **● Sin guardar**.
3. `Ctrl+S`: desaparece el indicador; revisa `project.broom.json` en la carpeta del proyecto.
4. **Inicio** → el proyecto aparece en **Recientes**.
5. **Abrir** → navega con el explorador de carpetas; las carpetas de proyecto llevan la etiqueta *Proyecto*.
6. **Sesión rápida** → **Guardar** → *Guardar sesión como proyecto*.
7. Con cambios sin guardar, intenta abrir otro proyecto: debe aparecer el diálogo *Cambios sin guardar*.
8. **Ajustes** / **Preferencias**: tema claro/oscuro/sistema e idioma español/inglés.

La documentación interactiva de la API está en `http://127.0.0.1:8765/api/docs`. Las llamadas que escriben
(POST/PATCH) necesitan la cabecera `X-Databroom-Client: 1`; sin ella el backend responde 403 a propósito.

## 5. Pruebas automáticas

```powershell
.\.venv\Scripts\python -m pytest          # backend (FastAPI, proyectos, explorador)
cd frontend
npm run typecheck                         # TypeScript
npm test                                  # Vitest + Testing Library (backend simulado)
```

## 6. Problemas frecuentes

| Síntoma | Causa y solución |
|---|---|
| Barra de estado: *Sin conexión con el servidor* | El backend (terminal 1) no está corriendo o no está en el puerto 8765. |
| `Port 5173 is in use` | Otra instancia de Vite sigue abierta; ciérrala o usa `npm run dev -- --port 5174`. |
| El backend ocupa otro puerto | Si lo arrancas con `--port 9000`, inicia Vite con `DATABROOM_API_URL=http://127.0.0.1:9000` (`$env:DATABROOM_API_URL = "http://127.0.0.1:9000"` en PowerShell). |
| 403 `forbidden_host` | Accediste con un nombre de host distinto de `localhost`/`127.0.0.1`; el backend solo acepta direcciones locales. |
| Aparece una carpeta `logs/` | La crea el logger de Databroom Core en el directorio desde donde arrancas el backend; está ignorada por git. |

## 7. Versión compilada (opcional)

Para probar exactamente lo que se distribuirá (sin Vite):

```powershell
cd frontend
npm run build          # escribe src/databroom_gui/static/
cd ..
.\.venv\Scripts\databroom-gui   # abre http://127.0.0.1:8765/
```
