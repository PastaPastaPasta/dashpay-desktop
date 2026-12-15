// Home's notices on a phone: one row for every notice, the DashPay offer's build. An icon disc, a
// one-line title, an optional one-line caption, then a chevron when the row opens something, or a
// button for an action that may sign or send, and × when it can be put away. What a notice has to say
// beyond its title is in the sheet it opens.

import { useId, useState, type ReactNode } from "react";
import type { NetworkInfo } from "../api/generated/types";
import { useUi } from "../app/ui";
import { AmountText, DashButton } from "../components/basics";
import { VectorBadge, VectorIcon, type VectorName, type VectorTone } from "../components/icons/vector";
import { Sheet } from "../components/sheet";
import { useDisplay } from "../format/display";
import { useT } from "../i18n";

/** An amount in a notice's title, as the balances write it: its figure (in the caller's `style`) and
 * the Dash mark. */
export function useNoticeAmount(network: NetworkInfo, style: "compact" | "brief"): (duffs: number) => ReactNode {
  const shown = useDisplay(network);
  const discreet = useUi((s) => s.discreet);
  return (duffs) => (discreet ? shown.masked() : <AmountText text={shown[style](duffs, false)} unitName={shown.name} />);
}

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
  /** The sheet the row opens, when it opens no action of its own. */
  details?: { title: string; testId: string; body: (close: () => void) => ReactNode; onClose?: () => void };
  /** An action that may sign or send at once: its own button, and the row itself opens nothing. While it
   * is off, why is said on the row's second line, in the caption's place. */
  action?: { label: string; testId: string; run: () => void; disabled?: boolean; why?: string | null };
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

export function NoticeRow({ testId, icon, tone, title, titleTestId, caption, onOpen, openTestId, details, action, onDismiss, dismissTestId, dismissLabel, dismissDisabled, dismissOff, problem, problemTestId }: NoticeRowProps) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const whyId = useId();
  const why = action?.disabled ? (action.why ?? null) : null;
  const opens = onOpen ?? (details ? () => setOpen(true) : undefined);
  const body = (
    <>
      <VectorBadge name={icon} look="tint" tone={tone} size={32} />
      <span className="home-notice-text">
        <span className="home-join-title" data-testid={titleTestId} id={titleId}>
          {title}
        </span>
        {why ? (
          <span className="home-notice-caption home-notice-why" id={whyId}>
            {why}
          </span>
        ) : (
          caption && <span className="home-notice-caption">{caption}</span>
        )}
      </span>
      {opens && <VectorIcon name="chevronRight" size={18} className="home-join-chevron" />}
      {action && (
        <DashButton variant="tintedBlue" size="small" className="home-notice-action" data-testid={action.testId} disabled={action.disabled} why={why} whyId={why ? whyId : undefined} onClick={action.run}>
          {action.label}
        </DashButton>
      )}
    </>
  );
  return (
    <section className="home-join-row home-notice card-l1" data-testid={testId}>
      {/* Announced once, the title only: a button's contents are not announced as a region. */}
      <span className="sr-only" role="status">
        {title}
      </span>
      {opens ? (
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
        <Sheet
          title={details.title}
          width="small"
          testId={details.testId}
          onClose={() => {
            setOpen(false);
            details.onClose?.();
          }}
        >
          {details.body(() => setOpen(false))}
        </Sheet>
      )}
    </section>
  );
}
