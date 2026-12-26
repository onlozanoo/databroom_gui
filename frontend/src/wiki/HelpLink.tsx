import { CircleQuestionMark } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import buttons from "../ui/buttons.module.css";
import { addressOf, topicOf } from "./pages";
import { useGuide } from "./store";
import styles from "./Wiki.module.css";

interface HelpLinkProps {
  /** One of ``topics`` in the ``wiki.json`` of the module in use. */
  topic: string;
  /** What it is beside, in words. */
  about: string;
  /** In another tab: from a dialog, which covers the guide and would lose what is written in it. */
  apart?: boolean;
}

/**
 * The «?» beside something: it opens the guide of the module in use where that is explained. Nothing when the module has
 * no guide or its guide says nothing of it, so that what several modules share can have it too.
 */
export function HelpLink({ topic, about, apart = false }: HelpLinkProps) {
  const { t } = useTranslation();
  const module = /^\/m\/([^/]+)/.exec(useLocation().pathname)?.[1];
  const place = topicOf(module, topic);
  if (!module || !place) return null;
  const label = t(apart ? "guide.helpApart" : "guide.help", { about });
  return (
    <a
      className={`${buttons.icon} ${styles.help}`}
      href={addressOf(module, place)}
      aria-label={label}
      title={label}
      {...(apart ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      onClick={(event) => {
        if (apart || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        useGuide.getState().show(module, place);
      }}
    >
      <CircleQuestionMark size={16} aria-hidden="true" />
    </a>
  );
}
