import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  AlertTriangle, FileInput, ListOrdered, MoreHorizontal, Plus, ShieldQuestion, SquareFunction,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { outdatedSteps, useCopyOperation, useOwnOperations, useRemoveOperation } from "../api/custom";
import { useActiveDataset, useDatasetPreview } from "../api/datasets";
import { useProject } from "../api/projects";
import type { OwnOperation, OwnScope } from "../api/types";
import { CODE_MODULE_ID, functionTab, sameFunction, useCodeWorkspace } from "../code/store";
import { newFunction } from "../code/template";
import { errorText } from "../i18n/errors";
import panel from "../shell/SidePanel.module.css";
import menu from "../ui/menu.module.css";
import { useWorkspaceDialogs } from "./store";
import styles from "./Workspace.module.css";

/**
 * The user's own operations: the ones of the project and the ones of the library on this computer. While the Code
 * module is open the functions open in its editor; elsewhere the list only shows them (this section never switches
 * modules). The macros open in a dialog.
 */
export function OperationsSection() {
  const { t, i18n } = useTranslation();
  const { moduleId } = useParams();
  const project = useProject();
  const own = useOwnOperations();
  const copy = useCopyOperation();
  const remove = useRemoveOperation();
  const show = useWorkspaceDialogs((state) => state.show);
  const openFunction = useCodeWorkspace((state) => state.openFunction);
  const closeFunction = useCodeWorkspace((state) => state.closeFunction);
  const functions = useCodeWorkspace((state) => state.functions);
  const active = useCodeWorkspace((state) => state.active);
  const engine = useDatasetPreview(useActiveDataset()?.id).data?.engine;
  const canOpen = moduleId === CODE_MODULE_ID;
  const projectId = project.data?.manifest.id ?? null;
  const openable = (item: OwnOperation) => (item.type === "macro" ? item.error === null : canOpen && item.source !== null);
  const lists = { project: own.data?.project ?? [], library: own.data?.library ?? [] };
  const error = own.error ?? copy.error ?? remove.error;

  const identity = (item: OwnOperation) => ({
    scope: item.scope, name: item.name, project: item.scope === "project" ? projectId : null,
  });
  const tabOf = (item: OwnOperation) => functions.find((fn) => sameFunction(fn, identity(item)));
  const open = (item: OwnOperation) => {
    if (item.type === "macro") {
      show({ kind: "editMacro", scope: item.scope, name: item.name });
      return;
    }
    const source = item.source ?? "";
    openFunction({ ...identity(item), code: source, saved: source, base: item.sha256 });
  };
  const copyTo = (item: OwnOperation, to: OwnScope) => {
    remove.reset();
    copy.mutate({ name: item.name, type: item.type, to });
  };
  const removeFromProject = (item: OwnOperation) => {
    copy.reset();
    const tab = item.type === "function" ? tabOf(item) : undefined;
    remove.mutate({ name: item.name, type: item.type, scope: "project" }, {
      onSuccess: () => tab && tab.code === tab.saved && closeFunction(tab.id),
    });
  };

  const actions = (item: OwnOperation) => {
    const usable = item.error === null;
    const outdated = item.scope === "project" ? outdatedSteps(project.data, own.data, item.name).length : 0;
    const inProject = lists.project.some((other) => other.name === item.name);
    return (
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          className={styles.smallIcon}
          aria-label={t("own.actionsOf", { name: item.title })}
          title={t("own.actions")}
        >
          <MoreHorizontal size={14} aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className={menu.menu} align="start" side="right" sideOffset={4}>
            <DropdownMenu.Item
              className={menu.item}
              disabled={!openable(item)}
              title={canOpen || item.type === "macro" ? undefined : t("own.openInCodeModule")}
              onSelect={() => open(item)}
            >
              {t(item.type === "macro" ? "own.macro.edit" : "own.edit")}
            </DropdownMenu.Item>
            {outdated > 0 && (
              <DropdownMenu.Item className={menu.item} onSelect={() => show({ kind: "updateSteps", name: item.name })}>
                {t("own.updateMenu", { count: outdated })}
              </DropdownMenu.Item>
            )}
            {item.scope === "project" && !item.library && (
              <DropdownMenu.Item className={menu.item} disabled={!usable} onSelect={() => copyTo(item, "library")}>
                {t("own.saveToLibrary")}
              </DropdownMenu.Item>
            )}
            {item.library === "different" && (
              <>
                <DropdownMenu.Item
                  className={menu.item}
                  onSelect={() => show({ kind: "ownConfirm", action: "replaceInLibrary", type: item.type, name: item.name })}
                >
                  {t("own.replaceInLibrary")}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={menu.item}
                  onSelect={() => show({ kind: "ownConfirm", action: "bringFromLibrary", type: item.type, name: item.name })}
                >
                  {t("own.bringFromLibrary")}
                </DropdownMenu.Item>
              </>
            )}
            {item.scope === "library" && !inProject && (
              <DropdownMenu.Item className={menu.item} disabled={!usable} onSelect={() => copyTo(item, "project")}>
                {t("own.copyToProject")}
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Separator className={menu.separator} />
            {item.scope === "project" ? (
              <DropdownMenu.Item className={menu.item} onSelect={() => removeFromProject(item)}>
                {t("own.removeFromProject")}
              </DropdownMenu.Item>
            ) : (
              <DropdownMenu.Item
                className={menu.item}
                onSelect={() => show({ kind: "ownConfirm", action: "deleteFromLibrary", type: item.type, name: item.name })}
              >
                {t("own.deleteFromLibrary")}
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    );
  };

  const list = (scope: OwnScope) => (
    <ul className={styles.list} aria-label={t(`own.group_${scope}`)}>
      {lists[scope].map((item) => {
        const macro = item.type === "macro";
        const tab = macro ? undefined : tabOf(item);
        const current = canOpen && tab !== undefined && active === functionTab(tab.id);
        const problem = item.error ? errorMessage(item) : null;
        return (
          <li key={`${item.type}-${item.name}`} className={`${styles.item} ${current ? styles.active : ""}`}>
            <button
              type="button"
              className={styles.itemButton}
              aria-label={t(macro ? "own.macro.editNamed" : "own.openNamed", { name: item.title })}
              aria-current={current ? "true" : undefined}
              title={canOpen || macro ? problem ?? item.path : t("own.openInCodeModule")}
              disabled={!openable(item)}
              onClick={() => open(item)}
            >
              {macro ? <ListOrdered size={14} aria-hidden="true" /> : <SquareFunction size={14} aria-hidden="true" />}
              <span className={styles.itemName}>{item.title}</span>
              {problem ? (
                <span className={styles.itemFlag} title={problem}>
                  <AlertTriangle size={14} aria-label={t("own.unusable")} />
                </span>
              ) : (
                !item.trusted && (
                  <span className={styles.itemFlag} title={t("own.notReviewed")}>
                    <ShieldQuestion size={14} aria-label={t("own.notReviewed")} />
                  </span>
                )
              )}
            </button>
            {actions(item)}
          </li>
        );
      })}
    </ul>
  );
  const errorMessage = (item: OwnOperation) =>
    item.error!.line
      ? t("own.problemLine", { line: item.error!.line, message: item.error!.message })
      : t("own.problem", { message: item.error!.message });

  return (
    <section className={panel.section} aria-labelledby="ws-operations">
      <div className={styles.headingRow}>
        <h2 id="ws-operations" className={panel.heading}>
          {t("own.section")}
        </h2>
        <span>
          <button
            type="button"
            className={styles.smallIcon}
            aria-label={t("own.import")}
            title={t("own.import")}
            onClick={() => show({ kind: "importFunction" })}
          >
            <FileInput size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.smallIcon}
            aria-label={t("own.new")}
            title={canOpen ? t("own.new") : t("own.openInCodeModule")}
            disabled={!canOpen}
            onClick={() => openFunction(newFunction(t, i18n.language, engine))}
          >
            <Plus size={14} aria-hidden="true" />
          </button>
        </span>
      </div>
      {lists.project.length === 0 && lists.library.length === 0 && <p className={panel.empty}>{t("workspace.empty")}</p>}
      {lists.project.length > 0 && list("project")}
      {lists.library.length > 0 && (
        <>
          <h3 className={styles.subheading}>{t("own.group_library")}</h3>
          {list("library")}
        </>
      )}
      {!canOpen && [...lists.project, ...lists.library].some((item) => item.type === "function") && (
        <p className={panel.empty}>{t("own.openInCodeModule")}</p>
      )}
      {error && (
        <p role="alert" className={styles.warning}>
          {errorText(t, error)}
        </p>
      )}
    </section>
  );
}
