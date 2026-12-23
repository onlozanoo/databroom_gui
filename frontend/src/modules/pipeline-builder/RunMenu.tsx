/** Run the workflow, all of it or a part, and when it runs by itself. */
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, Play, Square } from "lucide-react";
import { useTranslation } from "react-i18next";

import buttons from "../../ui/buttons.module.css";
import menu from "../../ui/menu.module.css";
import { EXECUTION_MODES, type Execution, type ExecutionMode } from "./execution";
import styles from "./Results.module.css";

interface RunMenuProps {
  execution: Execution;
  /** The nodes selected, and the name of the only one. */
  selected: string[];
  name: string;
  onMode: (mode: ExecutionMode) => void;
}

export function RunMenu({ execution, selected, name, onMode }: RunMenuProps) {
  const { t } = useTranslation();
  const { start, cancel, running, mode, runnable } = execution;
  const one = selected.length === 1;
  const can = selected.length > 0 && selected.every((id) => runnable.has(id));
  const all = () => void start({ mode: "full", scope: "all", targets: [] });
  const item = (label: string, onSelect: () => void, enabled = true) => (
    <DropdownMenu.Item className={menu.item} disabled={!enabled} onSelect={onSelect}>{label}</DropdownMenu.Item>
  );
  return (
    <span className={styles.run}>
      {running.full ? (
        <button type="button" className={buttons.button} onClick={() => cancel("full")}>
          <Square size={14} aria-hidden="true" />
          {t("pipeline.cancelRun")}
        </button>
      ) : (
        <button type="button" className={buttons.primary} title={t("pipeline.runHint")} onClick={all}>
          <Play size={14} aria-hidden="true" />
          {t("pipeline.run")}
        </button>
      )}
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger className={buttons.icon} aria-label={t("pipeline.runOptions")} title={t("pipeline.runOptions")}>
          <ChevronDown size={14} aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className={menu.menu} align="start" sideOffset={4} collisionPadding={8}>
            {item(t("pipeline.runAll"), all)}
            {item(one ? t("pipeline.runUntil", { name }) : t("pipeline.runSelection"),
              () => void start({ mode: "full", scope: one ? "until" : "selection", targets: selected }), can)}
            {item(one ? t("pipeline.runBranch", { name }) : t("pipeline.runBranches"),
              () => void start({ mode: "full", scope: "branch", targets: selected }), can)}
            {item(one ? t("pipeline.runPreview", { name }) : t("pipeline.runPreviews"),
              () => void start({ mode: "preview", scope: one ? "until" : "selection", targets: selected }), can)}
            <DropdownMenu.Separator className={menu.separator} />
            <DropdownMenu.Label className={styles.menuLabel}>{t("pipeline.modeLabel")}</DropdownMenu.Label>
            <DropdownMenu.RadioGroup value={mode} onValueChange={(value) => onMode(value as ExecutionMode)}>
              {EXECUTION_MODES.map((option) => (
                <DropdownMenu.RadioItem key={option} value={option} className={`${menu.item} ${styles.mode}`}>
                  <span className={styles.check}>
                    <DropdownMenu.ItemIndicator><Check size={14} aria-hidden="true" /></DropdownMenu.ItemIndicator>
                  </span>
                  <span>
                    {t(`pipeline.mode_${option}`)}
                    <small>{t(`pipeline.modeHelp_${option}`)}</small>
                  </span>
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </span>
  );
}
