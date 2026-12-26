import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { keys, PENDING_MOVE_REFETCH_MS, useBackend, useSyncStatus, useWalletCatchUp, useWalletScanHeight } from "../api/queries";
import { useCompact } from "../app/layout";
import { DashButton } from "../components/basics";
import { markRemoved } from "../components/leavingRows";
import { useT } from "../i18n";
import { LeavingNotices, NoticeRow, offerWaits } from "./HomeNotice";
import { dismissUnsent, readUnsent, type UnsentPayment } from "./pay/unsentPayment";
import { focusHomeOnceGone } from "./ProtocolAdvisoryBanner";

/** The notice the user put away: it collapses out of Home's notices. */
const REMOVED_UNSENT = "home-unsent-payment";

/** Whether the wallet has caught up by the engine's own latest reading (`now`), and whether it had and only new blocks
 * came since (`still`): the status bar says Synced, and the wallet's scan took no step back. Both by the readings Home
 * already has. */
function useCaughtUp(walletId: string) {
  const sync = useSyncStatus();
  const scan = useWalletScanHeight(walletId);
  const now = useWalletCatchUp(walletId).arrival === "settled";
  const [last, setLast] = useState<{ walletId: string; height: number } | null>(null);
  const height = scan.isError ? null : (scan.data ?? null);
  const goesOn = last?.walletId === walletId && sync.data?.caughtUp === true && height !== null && height >= last.height;
  const next = height !== null && (now || goesOn) ? { walletId, height } : null;
  if (next?.walletId !== last?.walletId || next?.height !== last?.height) setLast(next);
  return { now, still: next !== null };
}

/** Home's notice that a payment from Shielded was not sent, and where the Dash moved for it is. */
export function UnsentPaymentNotice({ walletId }: { walletId: string }) {
  const tr = useT();
  const b = useBackend();
  const client = useQueryClient();
  const compact = useCompact();
  const titleId = useId();
  const queryKey = [...keys.paymentMoves(walletId), "unsent"];
  const { now, still } = useCaughtUp(walletId);
  const read = useQuery({
    queryKey,
    queryFn: () => readUnsent(b, walletId),
    enabled: ({ state: { data } }) => now || (still && !!data),
    refetchInterval: ({ state: { data, status } }) => (status === "error" || data?.coming ? PENDING_MOVE_REFETCH_MS : false),
    retry: false,
  });
  // An answer that could not be read again may be out of date: a payment may have gone since.
  const unsent = (still && !read.isError && read.data) || null;
  const keyOf = (u: UnsentPayment) => u.addresses.join(",");
  const text = (u: UnsentPayment) => tr(u.coming ? "home.unsentPayment.coming" : "home.unsentPayment.arrived");
  const dismiss = (u: UnsentPayment, from: Element) => {
    if (compact) markRemoved(REMOVED_UNSENT, keyOf(u));
    dismissUnsent(walletId, u);
    client.setQueryData(queryKey, null);
    if (compact) focusHomeOnceGone(from);
  };
  if (compact)
    return (
      <LeavingNotices list={REMOVED_UNSENT} rows={unsent ? [unsent] : []} keyOf={keyOf} when={() => !unsent && !offerWaits()}>
        {(u, leave) => (
          <NoticeRow
            leave={leave}
            testId="unsent-payment-notice"
            icon="warning"
            tone="reward"
            title={tr("home.unsentPayment.title")}
            details={{ title: tr("home.unsentPayment.title"), testId: "unsent-payment-sheet", body: () => <p className="sheet-text" data-testid="unsent-payment-text">{text(u)}</p> }}
            openTestId="unsent-payment-open"
            onDismiss={(e) => dismiss(u, e.currentTarget)}
            dismissTestId="unsent-payment-dismiss"
          />
        )}
      </LeavingNotices>
    );
  if (!unsent) return null;
  return (
    <section className="protocol-advisory-banner history-gap-notice card-l1" data-testid="unsent-payment-notice" aria-labelledby={titleId}>
      <svg className="protocol-advisory-icon" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.5" />
        <path d="M10 6v5M10 13.5v.5" />
      </svg>
      <div className="protocol-advisory-body" role="status">
        <h2 className="history-gap-title" id={titleId}>{tr("home.unsentPayment.title")}</h2>
        <p className="protocol-advisory-text" data-testid="unsent-payment-text">{text(unsent)}</p>
        <div className="history-gap-actions">
          <DashButton variant="tintedGray" size="small" data-testid="unsent-payment-dismiss" onClick={(e) => dismiss(unsent, e.currentTarget)}>
            {tr("components.toast.dismiss")}
          </DashButton>
        </div>
      </div>
    </section>
  );
}
