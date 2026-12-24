import { useTranslation } from "react-i18next";

import { useRemoveDataset } from "../api/datasets";
import { useProject } from "../api/projects";
import { errorText } from "../i18n/errors";
import { ExportDataDialog } from "./ExportDataDialog";
import { ImportDialog } from "./ImportDialog";
import { CreateMacroDialog, EditMacroDialog } from "./MacroDialog";
import { ImportFunctionDialog, OwnConfirmDialog, UpdateStepsDialog } from "./OwnDialogs";
import { ApplyPipelineDialog, SavePipelineDialog } from "./PipelineDialogs";
import { ReadOptionsDialog } from "./ReadOptionsDialog";
import { SampleDialog } from "./SampleDialog";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import forms from "../ui/forms.module.css";
import { useWorkspaceDialogs } from "./store";

/** Workspace dialogs (import, read options, remove, pipelines, export, rows to work on, own operations), rendered once
 *  by the shell. */
export function WorkspaceDialogs() {
  const { dialog, show } = useWorkspaceDialogs();
  const close = () => show(null);
  if (dialog?.kind === "import") return <ImportDialog onClose={close} />;
  if (dialog?.kind === "remove") return <RemoveDialog datasetId={dialog.datasetId} name={dialog.name} onClose={close} />;
  if (dialog?.kind === "savePipeline") return <SavePipelineDialog datasetId={dialog.datasetId} onClose={close} />;
  if (dialog?.kind === "applyPipeline") {
    return <ApplyPipelineDialog datasetId={dialog.datasetId} pipeline={dialog.pipeline} onClose={close} />;
  }
  if (dialog?.kind === "exportData") return <ExportDataDialog datasetId={dialog.datasetId} at={dialog.at} onClose={close} />;
  if (dialog?.kind === "sample") return <SampleDialog datasetId={dialog.datasetId} onClose={close} />;
  if (dialog?.kind === "readOptions") return <ReadOptionsDialog datasetId={dialog.datasetId} onClose={close} />;
  if (dialog?.kind === "importFunction") return <ImportFunctionDialog onClose={close} />;
  if (dialog?.kind === "updateSteps") return <UpdateStepsDialog name={dialog.name} onClose={close} />;
  if (dialog?.kind === "ownConfirm") {
    return <OwnConfirmDialog action={dialog.action} type={dialog.type} name={dialog.name} onClose={close} />;
  }
  if (dialog?.kind === "createMacro") return <CreateMacroDialog datasetId={dialog.datasetId} onClose={close} />;
  if (dialog?.kind === "editMacro") return <EditMacroDialog scope={dialog.scope} name={dialog.name} onClose={close} />;
  return null;
}

function RemoveDialog({ datasetId, name, onClose }: { datasetId: string; name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const removeDataset = useRemoveDataset();
  const manifest = useProject().data?.manifest;
  const source = manifest?.sources[manifest.datasets.find((item) => item.id === datasetId)?.source ?? ""];
  // the project deletes these files by itself, linked or not any more
  const managed = source?.storage === "copied" && source.path.startsWith("datasets/published/");
  const submit = async () => {
    try {
      await removeDataset.remove(datasetId);
      onClose();
    } catch {
      // shown below
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("datasets.removeTitle")}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className={buttons.danger} disabled={removeDataset.isPending} onClick={() => void submit()}>
            {t("datasets.remove")}
          </button>
        </>
      }
    >
      <p>{t(managed ? "datasets.removeManagedBody" : "datasets.removeBody", { name })}</p>
      {removeDataset.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, removeDataset.error)}
        </p>
      )}
    </Dialog>
  );
}
