import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router";

import { DEFAULT_MODULE_ID } from "../modules/registry";
import { AppShell } from "../shell/AppShell";
import { initTheme } from "../theme/theme";

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to={`/m/${DEFAULT_MODULE_ID}`} replace />} />
      <Route path="/m/:moduleId" element={<AppShell />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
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
