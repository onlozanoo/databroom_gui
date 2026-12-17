import type { Messages } from "./es";

const en: Messages = {
  app: {
    tagline: "Tidy your data without losing the trail.",
  },
  topbar: {
    home: "Home",
    homeSoon: "Home will be available soon",
    project: "Project",
    unsavedSession: "Unsaved session",
    save: "Save",
    saveSoon: "Save will be available with projects",
    modules: "Modules",
    settings: "Settings",
  },
  settings: {
    theme: "Theme",
    themeLight: "Light",
    themeDark: "Dark",
    themeSystem: "Follow system",
    language: "Language",
  },
  workspace: {
    label: "Workspace",
    datasets: "Datasets",
    pipelines: "Pipelines",
    scripts: "Scripts",
    snapshots: "Snapshots",
    empty: "No items",
  },
  status: {
    label: "Status bar",
    engine: "Engine",
    rows: "Rows",
    columns: "Columns",
    tasks: "Tasks",
    none: "—",
    connected: "Connected",
    disconnected: "No connection to the server",
    connecting: "Connecting…",
    core: "Core {{version}}",
  },
  modules: {
    notFound: "Module “{{id}}” does not exist.",
    dataCleaning: {
      title: "Data Cleaning",
      steps: "Steps",
      noSteps: "Import a dataset to start.",
      previewTitle: "Available operations",
      previewIntro:
        "Module preview: these operations come from the Databroom Core registry. The table, import and modals arrive in the next versions.",
      count: "{{count}} operations",
      loading: "Loading operations…",
      error: "Could not load the operations: {{message}}",
    },
  },
};

export default en;
