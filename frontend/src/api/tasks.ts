import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { getJson, onTaskStarted, ownTasks, sendJson, type TaskSummary } from "./client";
import { datasetsKey, projectKey } from "./projects";

export const tasksKey = ["tasks"] as const;
const NO_TASKS: TaskSummary[] = [];
const active = (task: TaskSummary) => task.status === "running" || task.status === "cancelling";

/**
 * The long requests running on the server, also the ones started before this window opened; asked every second while
 * one runs. When one that this window did not start ends, the project and its tables are read again: it may have
 * changed them (an import, other rows).
 */
export function useTasks(): TaskSummary[] {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: tasksKey,
    queryFn: () => getJson<TaskSummary[]>("/tasks"),
    refetchInterval: (current) => ((current.state.data ?? NO_TASKS).some(active) ? 1000 : false),
    retry: false,
  });
  useEffect(() => onTaskStarted(() => void queryClient.invalidateQueries({ queryKey: tasksKey })), [queryClient]);
  const tasks = query.data ?? NO_TASKS;
  const running = useRef(new Set<string>());
  useEffect(() => {
    const ended = tasks.filter((task) => !active(task) && running.current.has(task.id) && !ownTasks.has(task.id));
    running.current = new Set(tasks.filter(active).map((task) => task.id));
    if (ended.some((task) => task.status === "done")) {
      void queryClient.invalidateQueries({ queryKey: projectKey });
      void queryClient.invalidateQueries({ queryKey: datasetsKey });
    }
  }, [tasks, queryClient]);
  return tasks.filter(active);
}

/** Cancels a task: it stops as soon as it can; whoever waits for it gets ``task_cancelled`` and nothing changed. */
export async function cancelTask(taskId: string): Promise<void> {
  await sendJson("POST", `/tasks/${encodeURIComponent(taskId)}/cancel`);
}
