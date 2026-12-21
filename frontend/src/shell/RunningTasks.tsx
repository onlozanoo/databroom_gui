import { useQueryClient } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cancelTask, tasksKey, useTasks } from "../api/tasks";
import styles from "../code/Code.module.css";
import buttons from "../ui/buttons.module.css";

/** Long requests running on the server (importing, processing every row, exporting...), for how long, and Cancel. */
export function RunningTasks() {
  const { t, i18n } = useTranslation();
  const tasks = useTasks();
  const queryClient = useQueryClient();
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 0 });
  const cancel = (taskId: string) =>
    void cancelTask(taskId)
      .then(() => queryClient.invalidateQueries({ queryKey: tasksKey }))
      .catch(() => undefined);
  return (
    <span className={styles.runningList} data-testid="running-tasks">
      {tasks.map((task) => {
        const label = t(`tasks.kind_${task.kind}`, { name: task.name });
        const cancelling = task.status === "cancelling";
        return (
          <span key={task.id} className={styles.running}>
            <LoaderCircle size={14} aria-hidden="true" className={styles.spin} />
            {t(cancelling ? "tasks.cancelling" : "tasks.running", { label, seconds: number.format(task.elapsed) })}
            <button
              type="button"
              className={`${buttons.button} ${styles.small}`}
              aria-label={t("tasks.cancelNamed", { label })}
              disabled={cancelling}
              onClick={() => cancel(task.id)}
            >
              {t("common.cancel")}
            </button>
          </span>
        );
      })}
    </span>
  );
}
