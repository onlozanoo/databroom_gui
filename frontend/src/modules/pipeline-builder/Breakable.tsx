import { Fragment } from "react";

/**
 * A name that may be drawn in several lines: besides its spaces, it breaks after each "_" or ".", as in
 * monthly_sales.2026. The text itself does not change.
 */
export function Breakable({ text }: { text: string }) {
  return text.split(/(?<=[_.])/).map((part, index) => (
    <Fragment key={index}>
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}
