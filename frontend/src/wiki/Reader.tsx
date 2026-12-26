import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, type MouseEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";

import type { Language } from "../i18n";
import { errorText } from "../i18n/errors";
import { useResolvedTheme } from "../theme/theme";
import forms from "../ui/forms.module.css";
import { ExampleButton } from "./ExampleButton";
import { addressOf, imageOf, INDEX, orderOf, placeOf, readPages, type Page, type Place, type Wiki } from "./pages";
import { find, partsOf } from "./search";
import styles from "./Wiki.module.css";

// the parser loads with the first guide that is opened
const WikiText = lazy(() => import("./WikiText"));

export interface ReaderProps {
  module: string;
  wiki: Wiki;
  place: Place;
  onGo: (place: Place) => void;
}

const usePages = (module: string) => {
  const language = useTranslation().i18n.language as Language;
  return useQuery({ queryKey: ["guide", module, language], queryFn: () => readPages(module, language), staleTime: Infinity });
};

/** A link to a place of a guide: a click goes there where it is being read, and any other opens its page on its own. */
const linkTo = ({ module, onGo }: Pick<ReaderProps, "module" | "onGo">, place: Place) => ({
  href: addressOf(module, place),
  onClick: (event: MouseEvent) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    onGo(place);
  },
});

/** The pages of a guide, or the parts of them that say what is looked for. */
export function Contents({ search, onSearch, ...props }: ReaderProps & { search: string; onSearch: (text: string) => void }) {
  const { module, wiki, place } = props;
  const { t, i18n } = useTranslation();
  const pages = usePages(module).data;
  const parts = useMemo(() => partsOf(orderOf(wiki).flatMap((id) => pages?.[id] ?? [])), [wiki, pages]);
  const found = useMemo(() => find(parts, search), [parts, search]);
  const item = (id: string) => (
    <li key={id}>
      <a {...linkTo(props, { page: id })} aria-current={id === place.page ? "page" : undefined}>{pages?.[id]?.title ?? id}</a>
    </li>
  );
  return (
    <nav className={styles.contents} aria-label={t("guide.contents")}>
      <input
        type="search"
        className={`${forms.input} ${styles.search}`}
        aria-label={t("guide.search")}
        placeholder={t("guide.search")}
        value={search}
        onChange={(event) => onSearch(event.target.value)}
        onKeyDown={(event) => {
          // the first time it empties the box; with nothing in it, it is for what is around
          if (event.key !== "Escape" || !search) return;
          event.preventDefault();
          event.stopPropagation();
          onSearch("");
        }}
      />
      {search.trim() ? (
        <>
          <p role="status" className={styles.found}>{t("guide.found", { count: found.length })}</p>
          <ul>
            {found.map((part) => (
              <li key={`${part.page}#${part.anchor}`}>
                <a {...linkTo(props, { page: part.page, anchor: part.anchor })} className={styles.result}>
                  <strong>{part.heading}</strong>
                  {part.anchor && <span>{part.title}</span>}
                  <small>{part.around[0]}<mark>{part.around[1]}</mark>{part.around[2]}</small>
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <ul>{item(INDEX)}</ul>
          {wiki.sections.map((section) => (
            <section key={section.title.en}>
              <h3>{section.title[i18n.language as Language]}</h3>
              <ul>{section.pages.map(item)}</ul>
            </section>
          ))}
        </>
      )}
    </nav>
  );
}

/** Goes to the part of the page that was asked for, once it is on screen. ``visit`` 0: nobody asked, it was open. */
function Arrival({ article, page, anchor, visit }: { article: RefObject<HTMLElement | null>; page: string; anchor?: string; visit: number | string }) {
  useEffect(() => {
    if (!visit) return;
    const target = (anchor && article.current?.querySelector<HTMLElement>(`[id="${anchor}"]`)) || article.current;
    target?.scrollIntoView?.({ block: "start" });
    target?.focus({ preventScroll: true });
  }, [article, page, anchor, visit]);
  return null;
}

/** A page of a guide, with the ones before and after it. */
export function Article({ visit, ...props }: ReaderProps & { visit: number | string }) {
  const { module, wiki, place, onGo } = props;
  const { t } = useTranslation();
  const theme = useResolvedTheme();
  const pages = usePages(module);
  const article = useRef<HTMLElement>(null);
  const go = useRef(onGo);
  go.current = onGo;
  // the same ones while the page is the same (WikiText)
  const linkOf = useCallback((href: string) => {
    const to = placeOf(href, place.page);
    return to && linkTo({ module, onGo: (next) => go.current(next) }, to);
  }, [module, place.page]);
  const picture = useCallback((name: string) => imageOf(module, name, theme), [module, theme]);
  const Example = useMemo(() => function Example({ name }: { name?: string }) {
    return <ExampleButton module={module} name={name} page={place.page} />;
  }, [module, place.page]);

  if (pages.error) return <p role="alert" className={styles.message}>{errorText(t, pages.error)}</p>;
  const loading = <p role="status" className={styles.message}>{t("common.loading")}</p>;
  if (!pages.data) return loading;
  const order = orderOf(wiki);
  const page: Page = pages.data[place.page] ?? pages.data[INDEX];
  const at = order.indexOf(page.id);
  const beside = (id: string | undefined, name: "previous" | "next") => id && (
    <a {...linkTo(props, { page: id })} className={styles[name]}>
      {name === "previous" && <ArrowLeft size={14} aria-hidden="true" />}
      <span><span className="visually-hidden">{t(`guide.${name}`)}: </span>{pages.data[id].title}</span>
      {name === "next" && <ArrowRight size={14} aria-hidden="true" />}
    </a>
  );
  return (
    <article ref={article} className={styles.article} tabIndex={-1} aria-label={page.title}>
      <Suspense fallback={loading}>
        <WikiText text={page.text} linkOf={linkOf} imageOf={picture} Example={Example} />
        <Arrival article={article} page={page.id} anchor={place.anchor} visit={visit} />
      </Suspense>
      <nav className={styles.beside} aria-label={t("guide.pages")}>
        {beside(order[at - 1], "previous")}
        {beside(order[at + 1], "next")}
      </nav>
    </article>
  );
}
