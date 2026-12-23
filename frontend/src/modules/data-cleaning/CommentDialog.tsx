import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { MAX_COMMENT, useStepComment } from "../../api/datasets";
import type { DatasetEntry, Step } from "../../api/types";
import { errorText } from "../../i18n/errors";
import { useStepTitle } from "../../operations/titles";
import buttons from "../../ui/buttons.module.css";
import { Dialog } from "../../ui/Dialog";
import forms from "../../ui/forms.module.css";
import { Markdown } from "../../ui/Markdown";
import styles from "./CommentDialog.module.css";
import tabs from "../../ui/Profile.module.css";

const VIEWS = ["write", "preview"] as const;

/** The description of a step, in Markdown: written in one tab, with its format in the other. Nothing runs when it is
 *  saved; without text the step has no description. */
export function CommentDialog({ dataset, step, onClose }: { dataset: DatasetEntry; step: Step; onClose: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const title = useStepTitle()(step);
  const describe = useStepComment();
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(step.comment ?? "");
  const [view, setView] = useState<(typeof VIEWS)[number]>("write");
  const position = dataset.steps.indexOf(step) + 1;

  const submit = async () => {
    if (describe.isPending) return;
    try {
      if (text !== (step.comment ?? "")) {
        await describe.mutateAsync({ datasetId: dataset.id, stepId: step.id, comment: text });
      }
      onClose();
    } catch {
      // shown below
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("steps.comment.dialogTitle", { n: position, title })}
      description={t("steps.comment.intro")}
      width={640}
      initialFocus={field}
      footer={
        <>
          <button type="button" className={buttons.button} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className={buttons.primary} disabled={describe.isPending} onClick={() => void submit()}>
            {t("steps.comment.save")}
          </button>
        </>
      }
    >
      <div className={tabs.tabs} role="tablist" aria-label={t("steps.comment.views")}>
        {VIEWS.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            id={`${id}-${item}`}
            aria-selected={item === view}
            aria-controls={`${id}-panel`}
            tabIndex={item === view ? 0 : -1}
            className={tabs.tab}
            onClick={() => setView(item)}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === "Home" ? "write" : event.key === "End" || item === "write" ? "preview" : "write";
              setView(next);
              document.getElementById(`${id}-${next}`)?.focus();
            }}
          >
            {t(`steps.comment.${item}`)}
          </button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${view}`} className={styles.panel}>
        {view === "write" ? (
          <>
            <textarea
              ref={field}
              className={`${forms.input} ${styles.text}`}
              value={text}
              maxLength={MAX_COMMENT}
              aria-label={t("steps.comment.title")}
              aria-describedby={`${id}-hint`}
              placeholder={t("steps.comment.placeholder")}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
                event.preventDefault();
                void submit();
              }}
            />
            <p id={`${id}-hint`} className={forms.hint}>
              {t("steps.comment.hint")}
            </p>
          </>
        ) : text.trim() ? (
          <div className={styles.preview} tabIndex={0} role="region" aria-label={t("steps.comment.preview")}>
            <Markdown text={text} />
          </div>
        ) : (
          <p className={styles.nothing}>{t("steps.comment.nothing")}</p>
        )}
      </div>
      {describe.isError && (
        <p role="alert" className={forms.error}>
          {errorText(t, describe.error)}
        </p>
      )}
    </Dialog>
  );
}
