import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Markdown } from "../ui/Markdown";
import styles from "./StepComment.module.css";

/** The first line of a description without the marks of its format, to show it in one line. */
export function firstLine(comment: string): string {
  const lines = comment.split("\n").map((line) =>
    line
      .replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+|```.*$)/, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|`)(.+?)\1/g, "$2")
      .replace(/(^|\W)[*_](\S(?:.*?\S)?)[*_](?=\W|$)/g, "$1$2")
      .trim(),
  );
  return lines.find((line) => /[^\s*_=-]/.test(line)) ?? comment.trim();
}

/** The description of a step in the lists of steps: its first line, and all of it with its format when it is opened. */
export function StepComment({ comment, step }: { comment: string; step: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <div className={styles.comment}>
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={open}
        aria-label={t("steps.comment.of", { title: step, text: firstLine(comment) })}
        title={t(open ? "steps.comment.collapse" : "steps.comment.expand")}
        onClick={() => setOpen(!open)}
      >
        <Icon size={12} className={styles.icon} aria-hidden="true" />
        <span className={styles.line}>{open ? t("steps.comment.title") : firstLine(comment)}</span>
      </button>
      {open && (
        <div className={styles.text}>
          <Markdown text={comment} />
        </div>
      )}
    </div>
  );
}
