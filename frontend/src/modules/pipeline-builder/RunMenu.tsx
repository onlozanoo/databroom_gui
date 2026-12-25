/** Run the workflow, all of it or a part, when it runs by itself and what happens when a step fails. */
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, Play, Square } from "lucide-react";
import { useTranslation } from "react-i18next";

import buttons from "../../ui/buttons.module.css";
import menu from "../../ui/menu.module.css";
import { ERROR_POLICIES, EXECUTION_MODES, type ErrorPolicy, type Execution, type ExecutionMode } from "./execution";
import styles from "./Results.module.css";

interface RunMenuProps {
  execution: Execution;
  /** The nodes selected, and the name of the only one. */
  selected: string[];
  name: string;
  onMode: (mode: ExecutionMode) => void;
  policy: ErrorPolicy;
  onPolicy: (policy: ErrorPolicy) => void;
  /** Open what it may use of this computer. */
  onResources: () => void;
  /** Ask for values of its parameters only for a run, when it has any. */
  onOther?: () => void;
  /** What is on screen is the inside of a loop: one of its rounds runs. */
  inside: boolean;
}

export function RunMenu({ execution, selected, name, onMode, policy, onPolicy, onResources, onOther, inside }: RunMenuProps) {
  const { t } = useTranslation();
  const { start, cancel, running, mode, runnable } = execution;
  const one = selected.length === 1;
  const can = selected.length > 0 && selected.every((id) => runnable.has(id));
  const all = () => void start({ mode: "full", scope: "all", targets: [] });
  const item = (label: string, onSelect: () => void, enabled = true) => (
    <DropdownMenu.Item className={menu.item} disabled={!enabled} onSelect={onSelect}>{label}</DropdownMenu.Item>
  );
  const choice = (name: "mode" | "policy", options: readonly string[], value: string, onChange: (value: string) => void) => (
    <>
      <DropdownMenu.Separator className={menu.separator} />
      <DropdownMenu.Label className={styles.menuLabel}>{t(`pipeline.${name}Label`)}</DropdownMenu.Label>
      <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
        {options.map((option) => (
          <DropdownMenu.RadioItem key={option} value={option} className={`${menu.item} ${styles.mode}`}>
            <span className={styles.check}>
              <DropdownMenu.ItemIndicator><Check size={14} aria-hidden="true" /></DropdownMenu.ItemIndicator>
            </span>
            <span>
              {t(`pipeline.${name}_${option}`)}
              <small>{t(`pipeline.${name}Help_${option}`)}</small>
            </span>
          </DropdownMenu.RadioItem>
        ))}
      </DropdownMenu.RadioGroup>
    </>
  );
  return (
    <span className={styles.run}>
      {running.full ? (
        <button type="button" className={buttons.button} onClick={() => cancel("full")}>
          <Square size={14} aria-hidden="true" />
          {t("pipeline.cancelRun")}
        </button>
      ) : (
        // the bar has no room for more words: what it runs inside a loop is in its name and in its hint
        <button
          type="button"
          className={buttons.primary}
          aria-label={inside ? t("loops.run") : undefined}
          title={t(inside ? "loops.runHint" : "pipeline.runHint")}
          onClick={all}
        >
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
            {item(t(inside ? "loops.runAll" : "pipeline.runAll"), all)}
            {onOther && item(t("parameters.runItem"), onOther)}
            {item(one ? t("pipeline.runUntil", { name }) : t("pipeline.runSelection"),
              () => void start({ mode: "full", scope: one ? "until" : "selection", targets: selected }), can)}
            {!inside && item(one ? t("pipeline.runBranch", { name }) : t("pipeline.runBranches"),
              () => void start({ mode: "full", scope: "branch", targets: selected }), can)}
            {item(one ? t("pipeline.runPreview", { name }) : t("pipeline.runPreviews"),
              () => void start({ mode: "preview", scope: one ? "until" : "selection", targets: selected }), can)}
            {choice("mode", EXECUTION_MODES, mode, (value) => onMode(value as ExecutionMode))}
            {choice("policy", ERROR_POLICIES, policy, (value) => onPolicy(value as ErrorPolicy))}
            <DropdownMenu.Separator className={menu.separator} />
            {item(t("pipeline.resourcesItem"), onResources)}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </span>
  );
}
