import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router";

import { useProject } from "../api/projects";
import { HomeLayout } from "../home/HomeLayout";
import { ModulesPage } from "../home/ModulesPage";
import { ProjectsPage } from "../home/ProjectsPage";
import { SettingsPage } from "../home/SettingsPage";
import { ProjectDialogs } from "../projects/ProjectDialogs";
import { AppShell } from "../shell/AppShell";
import { initTheme } from "../theme/theme";

/** Browser warning before closing the tab with unsaved changes. */
function UnsavedChangesGuard() {
  const dirty = useProject().data?.dirty ?? false;
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);
  return null;
}

export function AppRoutes() {
  return (
    <>
      <Routes>
        <Route element={<HomeLayout />}>
          <Route index element={<ProjectsPage />} />
          <Route path="modules" element={<ModulesPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        <Route path="/m/:moduleId" element={<AppShell />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <ProjectDialogs />
      <UnsavedChangesGuard />
    </>
  );
}

export function App() {
  const [queryClient] = useState(() => new QueryClient());
  useEffect(() => initTheme(), []);
  return (
    <QueryClientProvider client={queryClient}>
      <AppRoutes />
    </QueryClientProvider>
  );
}
