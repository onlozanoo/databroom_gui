import { BookOpen } from "lucide-react";
import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";

import type { ModuleDefinition } from "../modules/types";
import { wikiOf } from "./pages";
import { useGuide } from "./store";

/**
 * What the shell and the app show of the guides. The rest (the reader, its panel and its pages) loads when a guide is
 * opened, so that the app starts as fast without them.
 */
const Panel = lazy(() => import("./GuidePanel").then((module) => ({ default: module.GuidePanel })));
const Page = lazy(() => import("./GuidePage").then((module) => ({ default: module.GuidePage })));
const Pages = lazy(() => import("./GuidePage").then((module) => ({ default: module.GuidesPage })));

/** The ids of the panel and of its button. */
export const PANEL = "guide-panel";
export const BUTTON = "guide-button";

/** Opens and closes the guide of the module in use. Nothing in a module without one. */
export function GuideButton({ module, className }: { module: ModuleDefinition | undefined; className: string }) {
  const { t } = useTranslation();
  const open = useGuide((state) => Boolean(module && state.open[module.id]));
  const { show, hide } = useGuide.getState();
  if (!module || !wikiOf(module.id)) return null;
  return (
    <button
      id={BUTTON}
      type="button"
      className={className}
      aria-expanded={open}
      aria-controls={open ? PANEL : undefined}
      title={t("guide.of", { module: t(module.titleKey) })}
      onClick={() => (open ? hide(module.id) : show(module.id))}
    >
      <BookOpen size={16} aria-hidden="true" />
      <span>{t("guide.title")}</span>
    </button>
  );
}

/** The guide beside a module, while it is open. Part of the shell: a module does nothing to have it. */
export function GuideDock({ module }: { module: ModuleDefinition }) {
  const open = useGuide((state) => Boolean(state.open[module.id]));
  return open && wikiOf(module.id) ? <Suspense fallback={null}><Panel module={module} /></Suspense> : null;
}

/** The guides there are. */
export const GuidesRoute = () => <Suspense fallback={null}><Pages /></Suspense>;

/** A guide on its own. */
export const GuideRoute = () => <Suspense fallback={null}><Page /></Suspense>;
