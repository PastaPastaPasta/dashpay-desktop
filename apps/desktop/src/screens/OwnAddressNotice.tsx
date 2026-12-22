import { useEffect, useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { hasCode } from "../api/backend";
import { keys, useBackend, useUnownedAddresses } from "../api/queries";
import { useCompact } from "../app/layout";
import { DashButton } from "../components/basics";
import { markRemoved, unmarkRemoved } from "../components/leavingRows";
import { showToast } from "../components/toast";
import { saveErrorText } from "../dashpay/editProfile";
import { isKept, keep, putOwnBack, unownedKey, type UnownedAddresses } from "../dashpay/ownAddresses";
import { useT } from "../i18n";
import { useModel } from "../onboarding/model";
import { GrantModel } from "../tools/grant";
import { LeavingNotices, NoticeRow, offerWaits } from "./HomeNotice";
import { focusHomeOnceGone } from "./ProtocolAdvisoryBanner";
import { GrantSheet } from "./tools/common";

/** The notice the user answered: it collapses out of Home's notices. */
const REMOVED_ADDRESS = "home-own-address";

/** Home's notice that an own profile publishes a payment address that isn't this wallet's: said once for
 * those addresses, with one press that puts the wallet's own back. */
export function OwnAddressNotice({ walletId }: { walletId: string }) {
  const tr = useT();
  const b = useBackend();
  const client = useQueryClient();
  const compact = useCompact();
  const titleId = useId();
  const read = useUnownedAddresses(walletId);
  const [model] = useState(() => new GrantModel(b));
  const grants = useModel(model);
  useEffect(() => () => grants.cancel(), [grants]);
  const [, setKept] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const found = read.data?.find((u) => !isKept(walletId, unownedKey(u))) ?? null;
  if (!found && !compact) return null;

  const keyOf = (u: UnownedAddresses) => `${walletId}:${unownedKey(u)}`;
  const title = (u: UnownedAddresses) => (u.username ? tr("home.ownAddress.title", { name: `@${u.username}` }) : tr("home.ownAddress.titleUnnamed"));
  const putBack = async (u: UnownedAddresses, from: Element) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    if (compact) markRemoved(REMOVED_ADDRESS, keyOf(u));
    try {
      if (!(await putOwnBack(b, grants, walletId, u))) {
        unmarkRemoved(REMOVED_ADDRESS, keyOf(u));
        return;
      }
      await client.invalidateQueries({ queryKey: keys.dashpayAll });
      showToast(tr("home.ownAddress.done"));
      if (compact) focusHomeOnceGone(from);
    } catch (e) {
      unmarkRemoved(REMOVED_ADDRESS, keyOf(u));
      setProblem(hasCode(e, "profile.conflict") ? tr("dashpay.tips.conflict") : hasCode(e, "invalid_argument") || hasCode(e, "shielded.not_synced") ? tr("home.ownAddress.notReady") : saveErrorText(e));
      void read.refetch();
    } finally {
      setBusy(false);
    }
  };
  const dismiss = (u: UnownedAddresses, from: Element) => {
    if (compact) markRemoved(REMOVED_ADDRESS, keyOf(u));
    keep(walletId, unownedKey(u));
    setProblem(null);
    setKept((n) => n + 1);
    if (compact) focusHomeOnceGone(from);
  };

  if (compact)
    return (
      <>
        <LeavingNotices list={REMOVED_ADDRESS} rows={found ? [found] : []} keyOf={keyOf} when={() => !found && !offerWaits()}>
          {(u, leave) => (
            <NoticeRow
              leave={leave}
              testId="own-address-notice"
              icon="warning"
              tone="reward"
              title={title(u)}
              action={{ label: tr("home.ownAddress.fixShort"), testId: "own-address-fix", disabled: busy, run: () => void putBack(u, document.activeElement ?? document.body) }}
              onDismiss={(e) => dismiss(u, e.currentTarget)}
              dismissTestId="own-address-keep"
              dismissLabel={tr("home.ownAddress.keep")}
              dismissDisabled={busy}
              problem={problem}
              problemTestId="own-address-error"
            />
          )}
        </LeavingNotices>
        <GrantSheet grants={grants} />
      </>
    );
  return (
    <section className="protocol-advisory-banner history-gap-notice card-l1" data-testid="own-address-notice" aria-labelledby={titleId}>
      <svg className="protocol-advisory-icon" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.5" />
        <path d="M10 6v5M10 13.5v.5" />
      </svg>
      <div className="protocol-advisory-body" role="status">
        <h2 className="history-gap-title" id={titleId}>{title(found!)}</h2>
        <p className="protocol-advisory-text" data-testid="own-address-text">{tr("home.ownAddress.text")}</p>
        {problem && (
          <p className="field-error" role="alert" data-testid="own-address-error">{problem}</p>
        )}
        <div className="history-gap-actions">
          <DashButton variant="tintedBlue" size="small" data-testid="own-address-fix" disabled={busy} onClick={(e) => void putBack(found!, e.currentTarget)}>
            {tr("home.ownAddress.fix")}
          </DashButton>
          <DashButton variant="tintedGray" size="small" data-testid="own-address-keep" disabled={busy} onClick={(e) => dismiss(found!, e.currentTarget)}>
            {tr("home.ownAddress.keep")}
          </DashButton>
        </div>
      </div>
      <GrantSheet grants={grants} />
    </section>
  );
}
