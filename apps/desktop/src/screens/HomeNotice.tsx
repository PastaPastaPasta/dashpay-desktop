// Home's notices on a phone: one row for every notice, the DashPay offer's build. An icon disc, a
// one-line title, an optional one-line caption, then a chevron when the row opens something and ×
// when it can be put away. What a notice has to say beyond its title is in the sheet it opens.

import { useId, useState, type ReactNode } from "react";
import { VectorBadge, VectorIcon, type VectorName, type VectorTone } from "../components/icons/vector";
import { Sheet } from "../components/sheet";
import { useT } from "../i18n";

export type NoticeRowProps = {
  testId: string;
  icon: VectorName;
  tone: VectorTone;
  title: ReactNode;
  titleTestId?: string;
  caption?: ReactNode;
  /** What the row opens: an action, or a sheet holding `details`. */
  onOpen?: () => void;
  openTestId?: string;
  /** `onOpen` is off for now (something runs): the row keeps its chevron's room, so its text never reflows. */
  openDisabled?: boolean;
  /** The sheet the row opens, when it opens no action of its own. */
  details?: { title: string; testId: string; body: (close: () => void) => ReactNode };
  onDismiss?: () => void;
  dismissTestId?: string;
  dismissLabel?: string;
  dismissDisabled?: boolean;
  /** The × is off for now but keeps a keyboard user's focus (`aria-disabled`), rather than `dismissDisabled`. */
  dismissOff?: boolean;
  /** A failure to show under the row (a dismissal that did not go through). */
  problem?: string | null;
  problemTestId?: string;
};

export function NoticeRow({ testId, icon, tone, title, titleTestId, caption, onOpen, openTestId, openDisabled, details, onDismiss, dismissTestId, dismissLabel, dismissDisabled, dismissOff, problem, problemTestId }: NoticeRowProps) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const opens = onOpen ?? (details ? () => setOpen(true) : undefined);
  const body = (
    <>
      <VectorBadge name={icon} look="tint" tone={tone} size={32} />
      <span className="home-notice-text">
        <span className="home-join-title" data-testid={titleTestId} id={titleId}>
          {title}
        </span>
        {caption && <span className="home-notice-caption">{caption}</span>}
      </span>
      {opens && <VectorIcon name="chevronRight" size={18} className={openDisabled ? "home-join-chevron is-off" : "home-join-chevron"} />}
    </>
  );
  return (
    <section className="home-join-row home-notice card-l1" data-testid={testId}>
      {/* Announced once, the title only: a button's contents are not announced as a region. */}
      <span className="sr-only" role="status">
        {title}
      </span>
      {opens && !openDisabled ? (
        <button type="button" className="home-join-open" data-testid={openTestId} aria-labelledby={titleId} aria-haspopup={details && !onOpen ? "dialog" : undefined} onClick={opens}>
          {body}
        </button>
      ) : (
        <div className="home-join-open">{body}</div>
      )}
      {onDismiss && (
        <button type="button" className="home-join-dismiss" data-testid={dismissTestId} aria-label={dismissLabel ?? tr("components.toast.dismiss")} disabled={dismissDisabled} aria-disabled={dismissOff || undefined} onClick={dismissOff ? undefined : onDismiss}>
          <VectorIcon name="close" size={16} />
        </button>
      )}
      {problem && (
        <p className="field-error home-notice-problem" role="alert" data-testid={problemTestId}>
          {problem}
        </p>
      )}
      {open && details && (
        <Sheet title={details.title} width="small" testId={details.testId} onClose={() => setOpen(false)}>
          {details.body(() => setOpen(false))}
        </Sheet>
      )}
    </section>
  );
}
