import { useState } from "react";
import { useBackend, useShieldedStatus } from "../api/queries";
import { useCompact } from "../app/layout";
import { DashButton } from "../components/basics";
import { Sheet } from "../components/sheet";
import { useT } from "../i18n";
import { useModel } from "../onboarding/model";
import { SHIELDED_CLOSED_TEXT, shieldedClosedReason, type ShieldedClosedReason } from "../shielded/flow";
import { NoticeRow } from "./HomeNotice";
import { FailedLink } from "./settings/About";
import { OpenFailureActions } from "./StoreRefusal";

/** Home's notice while the upgrade's move of the old Shielded records stopped: Shielded stays closed
 * this session; the rest of the wallet is open. Home says so in one line; its sheet says why, with
 * Restart only where a start may open it (another program held the data, or the move failed) and
 * Report a problem, with its warning, where the user needs support. Gone once Shielded opens. */
export function ShieldedClosedNotice({ walletId }: { walletId: string }) {
  const tr = useT();
  const compact = useCompact();
  const [open, setOpen] = useState(false);
  const reason = shieldedClosedReason(useShieldedStatus(walletId).error);
  if (reason === null) return null;
  const title = tr("transfer.shielded.closed.title");
  if (compact)
    return (
      <NoticeRow
        testId="shielded-closed-notice"
        icon="warning"
        tone="reward"
        title={title}
        titleTestId="shielded-closed-title"
        openTestId="shielded-closed-open"
        details={{ title, testId: "shielded-closed-sheet", body: () => <ClosedSheetBody reason={reason} /> }}
      />
    );
  return (
    <section className="protocol-advisory-banner card-l1" data-testid="shielded-closed-notice" data-reason={reason} aria-label={title}>
      <svg className="protocol-advisory-icon" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.5" />
        <path d="M10 6v5M10 13.5v.5" />
      </svg>
      <div className="protocol-advisory-body" role="status">
        <p className="protocol-advisory-text" data-testid="shielded-closed-title">
          {title}
        </p>
        {/* In use by another copy: closing it and restarting is the fix, and a window has the room to say so. */}
        {reason === "in_use" && <ClosedSheetBody reason={reason} inline />}
      </div>
      {reason !== "in_use" && (
        <div className="protocol-advisory-actions">
          <DashButton variant="tintedBlue" size="small" data-testid="shielded-closed-open" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            {tr("common.details")}
          </DashButton>
        </div>
      )}
      {open && (
        <Sheet title={title} width="small" testId="shielded-closed-sheet" onClose={() => setOpen(false)}>
          <ClosedSheetBody reason={reason} />
        </Sheet>
      )}
    </section>
  );
}

/** Why Shielded is closed and what may open it: Restart, Report a problem and the warning under it. In
 * the sheet, or `inline` in a window's notice. */
function ClosedSheetBody({ reason, inline = false }: { reason: ShieldedClosedReason; inline?: boolean }) {
  const tr = useT();
  const backend = useBackend();
  const [actions] = useState(() => new OpenFailureActions(backend));
  useModel(actions);
  const restart = reason === "in_use" || reason === "failed";
  const report = reason !== "in_use";
  return (
    <div data-reason={reason}>
      <p className={inline ? "protocol-advisory-text" : "sheet-text"} data-testid="shielded-closed-text">
        {tr(SHIELDED_CLOSED_TEXT[reason])}
      </p>
      {actions.problem && (
        <p className="field-error" role="alert" data-testid="shielded-closed-error">
          {actions.problem}
        </p>
      )}
      {actions.failedLink && (
        <p className="sheet-text" data-testid="shielded-closed-link">
          <FailedLink url={actions.failedLink} />
        </p>
      )}
      <div className={inline ? "history-gap-actions" : "sheet-actions"}>
        {restart && (
          <DashButton variant={inline ? "tintedBlue" : "filledBlue"} size={inline ? "small" : "large"} data-testid="shielded-closed-restart" disabled={actions.running} onClick={() => void actions.restart()}>
            {tr("transfer.shielded.closed.restart")}
          </DashButton>
        )}
        {report && (
          <DashButton variant={restart ? "plainBlue" : inline ? "tintedBlue" : "filledBlue"} size={inline ? "small" : "large"} data-testid="shielded-closed-report" disabled={actions.running} onClick={() => void actions.report()}>
            {tr("settings.about.links.issues")}
          </DashButton>
        )}
      </div>
      {report && (
        <p className="field-hint" data-testid="shielded-closed-issues-hint">
          {tr("settings.about.links.issuesHint")}
        </p>
      )}
    </div>
  );
}
