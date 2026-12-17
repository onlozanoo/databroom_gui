const es = {
  app: {
    tagline: "Ordena tus datos sin perder el rastro.",
  },
  topbar: {
    home: "Inicio",
    homeSoon: "Inicio estará disponible próximamente",
    project: "Proyecto",
    unsavedSession: "Sesión sin guardar",
    save: "Guardar",
    saveSoon: "Guardar estará disponible con los proyectos",
    modules: "Módulos",
    settings: "Ajustes",
  },
  settings: {
    theme: "Tema",
    themeLight: "Claro",
    themeDark: "Oscuro",
    themeSystem: "Seguir el sistema",
    language: "Idioma",
  },
  workspace: {
    label: "Espacio de trabajo",
    datasets: "Datasets",
    pipelines: "Pipelines",
    scripts: "Scripts",
    snapshots: "Snapshots",
    empty: "Sin elementos",
  },
  status: {
    label: "Barra de estado",
    engine: "Motor",
    rows: "Filas",
    columns: "Columnas",
    tasks: "Tareas",
    none: "—",
    connected: "Conectado",
    disconnected: "Sin conexión con el servidor",
    connecting: "Conectando…",
    core: "Core {{version}}",
  },
  modules: {
    notFound: "El módulo «{{id}}» no existe.",
    dataCleaning: {
      title: "Data Cleaning",
      steps: "Pasos",
      noSteps: "Importa un dataset para empezar.",
      previewTitle: "Operaciones disponibles",
      previewIntro:
        "Vista previa del módulo: estas operaciones vienen del registro de Databroom Core. La tabla, la importación y los modales llegarán en las próximas versiones.",
      count: "{{count}} operaciones",
      loading: "Cargando operaciones…",
      error: "No se pudieron cargar las operaciones: {{message}}",
    },
  },
};

export type Messages = typeof es;
export default es;
