import { useId } from "react";
import { useCompact } from "../app/layout";
import { LeavingNotices, NoticeRow, offerWaits } from "./HomeNotice";
import { focusHomeOnceGone } from "./ProtocolAdvisoryBanner";
import { useQueryClient } from "@tanstack/react-query";
import { keys, useBackend, useHistoryGap, useSyncWait, useWallets } from "../api/queries";
import { DashButton } from "../components/basics";
import { markRemoved } from "../components/leavingRows";
import { Sheet } from "../components/sheet";
import { useT } from "../i18n";
import { useModel } from "../onboarding/model";
import { historyGapModel, HistoryGapText } from "../tools/historyGap";
import { RepairText } from "../tools/repair";

/** The notice the user put away (Not now): it collapses out of Home's notices. */
const REMOVED_GAP = "home-history-gap";

/** Says which open wallets' history starts before the stored block data, and offers Repair's reset. */
export function HistoryGapNotice() {
  const tr = useT();
  const b = useBackend();
  const client = useQueryClient();
  const wallets = useWallets();
  const list = wallets.data ?? [];
  const gap = useHistoryGap();
  const model = useModel(historyGapModel(b));
  const titleId = useId();
  const { state } = model;
  const compact = useCompact();
  // A download that waits for Wi-Fi fetches the older blocks itself, once it may.
  const waits = useSyncWait()?.waits === true;
  const shown = !waits && !!gap.data && gap.data.walletIds.length > 0 && !model.hides(gap.data.walletIds);
  if (!shown && !compact) return null;
  const working = state.kind === "working";
  const confirm = state.kind === "confirming" && (
    <Sheet title={RepairText.resetChainData} width="small" testId="history-gap-confirm" onClose={() => model.dismiss()}>
      <p className="sheet-text">{RepairText.resetChainDataQuestion}</p>
      <div className="sheet-actions">
        <DashButton variant="tintedGray" size="large" data-testid="history-gap-confirm-cancel" onClick={() => model.dismiss()}>
          {tr("common.cancel")}
        </DashButton>
        <DashButton
          variant="filledBlue"
          size="large"
          data-testid="history-gap-confirm-ok"
          onClick={() =>
            void model.confirm().then((done) => {
              // The shell reads it again once sync has started; the old gap is gone now.
              if (done) client.setQueryData(keys.historyGap, null);
            })
          }
        >
          {RepairText.resetAction}
        </DashButton>
      </div>
    </Sheet>
  );
  // A phone: one row; what is missing and the reset are in the sheet it opens, × is Not now.
  if (compact)
    return (
      <>
        <LeavingNotices list={REMOVED_GAP} rows={shown ? [gap.data!] : []} keyOf={(g) => g.walletIds.join(",")} when={() => !shown && !offerWaits()}>
          {(g, leave) => (
        <NoticeRow
          leave={leave}
          testId="history-gap-notice"
          icon="warning"
          tone="reward"
          title={HistoryGapText.short}
          details={{
            title: HistoryGapText.title,
            testId: "history-gap-sheet",
            body: (close) => (
              <>
                <p className="sheet-text" data-testid="history-gap-text">
                  {HistoryGapText.body(g, list)}
                </p>
                <p className="sheet-text" data-testid="history-gap-action">
                  {HistoryGapText.action}
                </p>
                <div className="sheet-actions">
                  <DashButton
                    variant="filledBlue"
                    size="large"
                    data-testid="history-gap-reset"
                    disabled={working}
                    onClick={() => {
                      close();
                      model.ask();
                    }}
                  >
                    {HistoryGapText.reset}
                  </DashButton>
                </div>
              </>
            ),
          }}
          onDismiss={(e) => {
            markRemoved(REMOVED_GAP, g.walletIds.join(","));
            model.notNow(g.walletIds);
            focusHomeOnceGone(e.currentTarget);
          }}
          dismissTestId="history-gap-not-now"
          dismissLabel={HistoryGapText.notNow}
          dismissDisabled={working}
          problem={state.kind === "failed" ? state.text : null}
          problemTestId="history-gap-error"
        />
          )}
        </LeavingNotices>
        {shown && confirm}
      </>
    );
  return (
    <section className="protocol-advisory-banner history-gap-notice card-l1" data-testid="history-gap-notice" aria-labelledby={titleId}>
      <svg className="protocol-advisory-icon" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.5" />
        <path d="M10 6v5M10 13.5v.5" />
      </svg>
      <div className="protocol-advisory-body" role="status">
        <h2 className="history-gap-title" id={titleId}>{HistoryGapText.title}</h2>
        <p className="protocol-advisory-text" data-testid="history-gap-text">
          {HistoryGapText.body(gap.data!, list)}
        </p>
        <p className="protocol-advisory-text" data-testid="history-gap-action">
          {HistoryGapText.action}
        </p>
        {state.kind === "failed" && (
          <p className="field-error" role="alert" data-testid="history-gap-error">
            {state.text}
          </p>
        )}
        <div className="history-gap-actions">
          <DashButton variant="tintedBlue" size="small" data-testid="history-gap-reset" disabled={working} onClick={() => model.ask()}>
            {HistoryGapText.reset}
          </DashButton>
          <DashButton variant="tintedGray" size="small" data-testid="history-gap-not-now" disabled={working} onClick={() => model.notNow(gap.data!.walletIds)}>
            {HistoryGapText.notNow}
          </DashButton>
        </div>
      </div>
      {confirm}
    </section>
  );
}
