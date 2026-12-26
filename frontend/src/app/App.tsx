import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";

import { useProject } from "../api/projects";
import { EditorSync } from "../code/EditorSync";
import { ReviewDialog } from "../code/ReviewDialog";
import { useCodeWorkspace } from "../code/store";
import { HomeLayout } from "../home/HomeLayout";
import { ModulesPage } from "../home/ModulesPage";
import { ProjectsPage } from "../home/ProjectsPage";
import { SettingsPage } from "../home/SettingsPage";
import { ProjectDialogs } from "../projects/ProjectDialogs";
import { AppShell } from "../shell/AppShell";
import { initScale } from "../theme/scale";
import { initTheme } from "../theme/theme";
import { GuideRoute, GuidesRoute } from "../wiki/Guide";

/** Browser warning before closing the tab with unsaved changes, in the project or in the editor of the Code module. A
 *  guide is read in a tab of its own: closing it loses nothing of the project. */
function UnsavedChangesGuard() {
  const writing = useCodeWorkspace((state) => [...state.scripts, ...state.functions].some((item) => item.code !== item.saved));
  const reading = useLocation().pathname.startsWith("/guide");
  const dirty = ((useProject().data?.dirty ?? false) && !reading) || writing;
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
          <Route path="guide" element={<GuidesRoute />} />
          <Route path="guide/:moduleId/:page?" element={<GuideRoute />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        <Route path="/m/:moduleId" element={<AppShell />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <ProjectDialogs />
      <ReviewDialog />
      <UnsavedChangesGuard />
      <EditorSync />
    </>
  );
}

export function App() {
  const [queryClient] = useState(() => new QueryClient());
  useEffect(() => initTheme(), []);
  useEffect(() => initScale(), []);
  return (
    <QueryClientProvider client={queryClient}>
      <AppRoutes />
    </QueryClientProvider>
  );
}
