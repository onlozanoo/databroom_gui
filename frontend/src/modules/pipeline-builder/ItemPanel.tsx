/** The settings of what only draws: groups and notes. */
import { useTranslation } from "react-i18next";

import type { CanvasAnnotation, CanvasGroup, WorkflowDocument } from "../../api/workflows";
import forms from "../../ui/forms.module.css";
import { groupBox, groupsOf, itemBoxes, newId, SIZE, type Box, type GraphEdit } from "./graphAdapter";
import styles from "./PipelineBuilder.module.css";
import { TextField } from "../../ui/TextField";

export const COLORS = ["gray", "blue", "green", "amber", "red", "violet"];

interface Props {
  document: WorkflowDocument;
  onEdit: (edit: GraphEdit) => void;
}

/** Width and height as numbers: the way to resize without a pointer. */
function Size({ id, box, smallest, onEdit }: { id: string; box: Box; smallest: { width: number; height: number } } & Pick<Props, "onEdit">) {
  const { t } = useTranslation();
  const field = (key: "width" | "height", label: string) => (
    <TextField
      key={`${id} ${key}`}
      label={label}
      value={String(Math.round(box[key]))}
      onCommit={(text) => {
        const number = Number(text);
        if (Number.isFinite(number)) onEdit({ type: "resize", id, box: { ...box, [key]: Math.max(number, smallest[key]) } });
      }}
    />
  );
  return (
    <div className={styles.size}>
      {field("width", t("pipeline.width"))}
      {field("height", t("pipeline.height"))}
    </div>
  );
}

function Color({ id, value, onEdit }: { id: string; value: string | undefined } & Pick<Props, "onEdit">) {
  const { t } = useTranslation();
  return (
    <label className={forms.field}>
      <span className={forms.label}>{t("pipeline.color")}</span>
      <select
        className={forms.input}
        value={COLORS.includes(value ?? "") ? value : "gray"}
        onChange={(event) => onEdit({ type: "update", id, change: { color: event.target.value } })}
      >
        {COLORS.map((color) => <option key={color} value={color}>{t(`pipeline.color_${color}`)}</option>)}
      </select>
    </label>
  );
}

/** Which group a node or a note is in. */
export function GroupChoice({ document, id, onEdit }: { id: string } & Props) {
  const { t } = useTranslation();
  const groups = groupsOf(document);
  if (!groups.length) return null;
  const current = groups.find((group) => group.nodes?.includes(id) || group.annotations?.includes(id));
  return (
    <label className={forms.field}>
      <span className={forms.label}>{t("pipeline.group")}</span>
      <select
        className={forms.input}
        value={current?.id ?? ""}
        onChange={(event) => onEdit({ type: "join", member: id, group: event.target.value || null })}
      >
        <option value="">{t("pipeline.noGroup")}</option>
        {groups.map((group, index) => (
          <option key={group.id} value={group.id}>{group.label || t("pipeline.groupNumber", { number: index + 1 })}</option>
        ))}
      </select>
    </label>
  );
}

export function Comment({ document, node, onEdit, text }: { node: string; text: string } & Props) {
  const { t } = useTranslation();
  return (
    <TextField
      key={`${document.id} ${node}`}
      multiline
      label={t("pipeline.comment")}
      value={text}
      onCommit={(value) => onEdit({ type: "comment", id: newId("a"), node, text: value })}
    />
  );
}

export function NoteSettings({ document, note, onEdit }: { note: CanvasAnnotation } & Props) {
  const { t } = useTranslation();
  const markdown = note.type === "markdown";
  return (
    <>
      <p className={forms.hint}>{t(markdown ? "pipeline.markdown" : "pipeline.note")}</p>
      <TextField
        key={note.id}
        multiline
        label={t(markdown ? "pipeline.markdownText" : "pipeline.noteText")}
        value={note.text ?? ""}
        onCommit={(text) => onEdit({ type: "update", id: note.id, change: { text } })}
      />
      <Color id={note.id} value={note.color} onEdit={onEdit} />
      <Size id={note.id} box={itemBoxes(document)[note.id]} smallest={SIZE.noteMin} onEdit={onEdit} />
      <GroupChoice document={document} id={note.id} onEdit={onEdit} />
    </>
  );
}

export function GroupSettings({ document, group, onEdit, describe }: { group: CanvasGroup; describe: (id: string) => string } & Props) {
  const { t } = useTranslation();
  const members = [...(group.nodes ?? []), ...(group.annotations ?? [])];
  return (
    <>
      <p className={forms.hint}>{t("pipeline.groupHint")}</p>
      <TextField
        key={group.id}
        label={t("pipeline.label")}
        value={group.label ?? ""}
        onCommit={(label) => onEdit({ type: "update", id: group.id, change: { label } })}
      />
      <Color id={group.id} value={group.color} onEdit={onEdit} />
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={Boolean(group.collapsed)}
          onChange={(event) => onEdit({ type: "update", id: group.id, change: { collapsed: event.target.checked } })}
        />
        {t("pipeline.collapsed")}
      </label>
      {!group.collapsed && <Size id={group.id} box={groupBox(document, group)} smallest={SIZE.groupMin} onEdit={onEdit} />}
      <span className={forms.label}>{t("pipeline.members")}</span>
      {members.length ? (
        <ul className={styles.members}>{members.map((id) => <li key={id}>{describe(id)}</li>)}</ul>
      ) : (
        <p className={forms.hint}>{t("pipeline.noMembers")}</p>
      )}
    </>
  );
}
