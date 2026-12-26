import { FlaskConical } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { useOpenExample } from "../api/bundles";
import { useProject } from "../api/projects";
import { errorText } from "../i18n/errors";
import { useProjectActions } from "../projects/actions";
import buttons from "../ui/buttons.module.css";
import forms from "../ui/forms.module.css";
import { wikiOf, type Wiki } from "./pages";
import { useGuide } from "./store";
import styles from "./Wiki.module.css";

/**
 * Opens an example of a guide in its module: in the open project when it is the example project, else in a new one.
 * ``name``: without it, the project alone. The page being read stays open beside the module.
 */
export function ExampleButton({ module, name, page }: { module: string; name?: string; page?: string }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const project = useProject();
  const opening = useOpenExample();
  const { guarded } = useProjectActions();
  const show = useGuide((state) => state.show);
  const examples = wikiOf(module)?.examples ?? {};
  const example = name ? examples[name] : undefined;
  const inProject = ({ section, id }: Wiki["examples"][string]) => project.data?.manifest[section]?.find((item) => item.id === id);
  const here = example && inProject(example);

  const arrive = () => {
    if (page) show(module, { page });
    navigate(`/m/${module}`, { state: example?.state });
  };
  const open = () => here ? arrive() : guarded(async (discard) => {
    try {
      await opening.mutateAsync({ module, language: i18n.language, discard });
      arrive();
    } catch {
      // shown below
    }
  });
  if (!name && Object.values(examples).some(inProject)) return <p className={styles.isOpen}>{t("guide.projectIsOpen")}</p>;
  return (
    <div className={styles.example}>
      <button type="button" className={buttons.button} disabled={opening.isPending} onClick={() => void open()}>
        <FlaskConical size={14} aria-hidden="true" />
        {here ? t("guide.openExample", { name: here.name }) : t(opening.isPending ? "guide.openingProject" : "guide.openProject")}
      </button>
      {!here && <p className={forms.hint}>{t("guide.openProjectHint")}</p>}
      {opening.error && <p role="alert" className={forms.error}>{errorText(t, opening.error)}</p>}
    </div>
  );
}
