import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useDatasetProfile } from "../../api/datasets";
import type { DatasetPreview, DatasetProfile, SampleStatus } from "../../api/types";
import { errorText } from "../../i18n/errors";
import buttons from "../../ui/buttons.module.css";
import styles from "../../ui/Profile.module.css";
import { ProfileTables, SchemaTable } from "../../ui/ProfileTables";
import { useSampleText } from "../../workspace/sampleDraft";

interface ViewProps {
  preview: DatasetPreview;
  /** Identifies the state shown (the preview's fetch time), like the table's row windows. */
  revision: number;
  /** The dataset works on these rows of its file: the figures are approximate. */
  sample?: SampleStatus | null;
}

/** Asks for the profile of the state shown and says on how many rows it was computed: all the rows loaded, which are
 *  some of the file's in a dataset that works on a sample. */
function WithProfile({ preview, revision, sample, children }: ViewProps & { children: (profile: DatasetProfile) => ReactNode }) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const describe = useSampleText();
  const profile = useDatasetProfile(preview, revision);
  if (profile.isError) {
    return (
      <div role="alert" className={styles.problem}>
        <p className={styles.problemTitle}>{t("profile.error")}</p>
        <p>{errorText(t, profile.error)}</p>
        <button type="button" className={buttons.button} onClick={() => void profile.refetch()}>
          {t("profile.retry")}
        </button>
      </div>
    );
  }
  if (!profile.data) {
    return (
      <p role="status" className={styles.state}>
        <LoaderCircle size={14} aria-hidden="true" />
        {t("profile.computing", { count: preview.total_rows, total: number.format(preview.total_rows) })}
      </p>
    );
  }
  return (
    <>
      <p className={styles.basis}>
        {sample
          ? t("profile.basisSample", {
              count: profile.data.rows, total: number.format(profile.data.rows), sample: describe(sample),
            })
          : t("profile.basis", { count: profile.data.rows, total: number.format(profile.data.rows) })}
      </p>
      {children(profile.data)}
    </>
  );
}

/** Profile tab: figures of the whole dataset and basic statistics of each column. */
export const ProfileView = (props: ViewProps) => (
  <WithProfile {...props}>{(profile) => <ProfileTables profile={profile} />}</WithProfile>
);

/** Schema tab: position, name, type, missing and distinct values of each column. */
export const SchemaView = (props: ViewProps) => (
  <WithProfile {...props}>{(profile) => <SchemaTable profile={profile} />}</WithProfile>
);
