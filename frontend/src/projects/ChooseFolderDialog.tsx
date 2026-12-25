import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { FolderListing } from "../api/types";
import buttons from "../ui/buttons.module.css";
import { Dialog } from "../ui/Dialog";
import { FolderBrowser } from "./FolderBrowser";

export function joinPath(parent: string, name: string): string {
  const separator = parent.includes("\\") ? "\\" : "/";
  return parent.endsWith(separator) ? parent + name : parent + separator + name;
}

/** Where to put something new. */
export function ChooseFolderDialog({
  initial,
  onCancel,
  onChoose,
}: {
  initial: string | null;
  onCancel: () => void;
  onChoose: (path: string) => void;
}) {
  const { t } = useTranslation();
  const [path, setPath] = useState<string | null>(initial);
  const [listing, setListing] = useState<FolderListing | null>(null);
  return (
    <Dialog
      open
      width={720}
      onOpenChange={(open) => !open && onCancel()}
      title={t("dialogs.chooseFolderTitle")}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={buttons.primary}
            disabled={!listing}
            onClick={() => listing && onChoose(listing.path)}
          >
            {t("dialogs.chooseFolder")}
          </button>
        </>
      }
    >
      <FolderBrowser path={path} onNavigate={setPath} mode="folder" onListing={setListing} />
    </Dialog>
  );
}
