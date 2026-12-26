import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router";

import home from "../home/Home.module.css";
import { MODULES } from "../modules/registry";
import { addressOf, INDEX, orderOf, wikiOf, type Place } from "./pages";
import { Article, Contents } from "./Reader";
import styles from "./Wiki.module.css";

/** The guides there are: one for each module that has it. */
export function GuidesPage() {
  const { t } = useTranslation();
  return (
    <div className={home.page}>
      <h1 className={home.title}>{t("guide.title")}</h1>
      <p className={home.muted}>{t("guide.intro")}</p>
      <ul className={styles.guides}>
        {MODULES.flatMap((module) => {
          const wiki = wikiOf(module.id);
          return wiki ? [(
            <li key={module.id}>
              <module.icon size={20} aria-hidden="true" />
              <div>
                <h2><Link to={addressOf(module.id, { page: INDEX })}>{t(module.titleKey)}</Link></h2>
                <p>{t(module.descriptionKey)}</p>
                <Link to={addressOf(module.id, { page: wiki.start })}>{t("guide.start")}</Link>
              </div>
            </li>
          )] : [];
        })}
      </ul>
    </div>
  );
}

/** A guide on its own: it needs no project. */
export function GuidePage() {
  const { moduleId, page = INDEX } = useParams();
  const { hash, key } = useLocation();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const module = MODULES.find((item) => item.id === moduleId);
  const wiki = wikiOf(moduleId);
  if (!module || !wiki || !orderOf(wiki).includes(page)) return <Navigate to="/guide" replace />;
  const reader = {
    module: module.id, wiki, place: { page, anchor: hash.slice(1) || undefined },
    onGo: (place: Place) => void navigate(addressOf(module.id, place)),
  };
  return (
    <div className={styles.whole}>
      <aside className={styles.side}>
        <Contents {...reader} search={search} onSearch={setSearch} />
      </aside>
      {/* the first one is "default": it was not asked for from here, unless it names a part of the page */}
      <Article {...reader} visit={key === "default" && !hash ? 0 : key} />
    </div>
  );
}
