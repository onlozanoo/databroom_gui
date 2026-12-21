import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { sendJson } from "../api/client";
import { projectKey, useProject } from "../api/projects";
import type { ProjectState } from "../api/types";
import { editorBackup, useCodeWorkspace } from "./store";

/** The text typed in the editor settles for this long before it is copied. */
const DELAY_MS = 800;

/**
 * Keeps the unsaved text of the Code module's tabs in the recovery copy of the open project (GUI 0.4.3), so it
 * survives an unexpected close and comes back with the project. When another project is opened, the scripts and
 * drafts of the previous one close and the text recovered with the new one opens. Rendered once by the app.
 */
export function EditorSync() {
  const queryClient = useQueryClient();
  const project = useProject().data;
  const session = project?.session ?? null;
  const projectId = project?.manifest.id ?? null;
  const seen = useRef<string | null | undefined>(undefined); // undefined: no project state seen yet
  const sent = useRef("");

  useEffect(() => {
    if (project === undefined || seen.current === session) return;
    const first = seen.current === undefined; // the page was loaded: what is open stays, what the copy has opens
    seen.current = session;
    const store = useCodeWorkspace.getState();
    store.switchProject(project?.editor, !first);
    sent.current = JSON.stringify(editorBackup(useCodeWorkspace.getState(), projectId));
  }, [project, session, projectId]);

  useEffect(() => {
    if (!session) return;
    let timer: number | undefined;
    const unsubscribe = useCodeWorkspace.subscribe((state) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const backup = editorBackup(state, projectId);
        const text = JSON.stringify(backup);
        if (text === sent.current) return;
        sent.current = text;
        sendJson<ProjectState | null>("PUT", "/project/editor", { session, ...backup }).then(
          // only what this answer is about: other answers may have changed the project meanwhile
          (next) => queryClient.setQueryData<ProjectState | null>(projectKey, (old) =>
            old && next && old.session === next.session ? { ...old, autosave: next.autosave, editor: next.editor } : old),
          () => {
            sent.current = ""; // sent again with the next change
          },
        );
      }, DELAY_MS);
    });
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [session, projectId, queryClient]);

  return null;
}
