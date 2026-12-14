import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { hasCode } from "../../api/backend";
import type { GrantRequest, NetworkInfo, ShieldedSpendQuote, TipBalance, TipChange, TipKindName } from "../../api/generated/types";
import { keys, useBackend, useShieldedStatus } from "../../api/queries";
import { SHIELDED_CODES } from "../../api/pending";
import { SHIELDED_COPY } from "../../shielded/flow";
import { openPayForm } from "../../app/ui";
import { useCompact } from "../../app/layout";
import { AddressLine } from "../../components/AddressLine";
import { DashButton } from "../../components/basics";
import { CopyValue, middleTruncate } from "../../components/detail";
import { Sheet } from "../../components/sheet";
import { saveErrorText } from "../../dashpay/editProfile";
import { feeWarning, feeWarningText } from "../../format/feeWarning";
import { useT } from "../../i18n";
import { useModel } from "../../onboarding/model";
import { onMoveSettledNotify } from "../../platform/move";
import { GrantModel } from "../../tools/grant";
import { useFormats } from "../ShieldedSheet";
import { GrantSheet } from "../tools/common";

type Props = { walletId: string; identity: string; network: NetworkInfo; username?: string | null };
type Review = { action: "profile"; change: TipChange; grant: GrantRequest; previous: string | null } | { action: "collect"; quote: ShieldedSpendQuote; warning: boolean };
const kinds: TipKindName[] = ["core", "platform", "shielded"];

/** A phone's profile row for the wallet's own tip addresses (the profile's list of rows). */
export function TipRow(props: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="fold-row" data-testid="profile-tips" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="fold-row-text">
          <span className="fold-row-title">{t("dashpay.tips.title")}</span>
        </span>
        <svg className="fold-row-chevron" viewBox="0 0 20 20" aria-hidden="true">
          <path d="m7.5 4 6 6-6 6" />
        </svg>
      </button>
      {open && <TipSheet key={props.walletId + props.identity} {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

export function TipButton(props: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const own = props.username === undefined;
  return (
    <>
      <DashButton variant="tintedBlue" size="small" data-testid={own ? "profile-tips" : "send-tip"} onClick={() => setOpen(true)}>
        {t(own ? "dashpay.tips.title" : "dashpay.tips.send")}
      </DashButton>
      {open && <TipSheet key={props.walletId + props.identity} {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function TipSheet({ walletId, identity, username, network, onClose }: Props & { onClose: () => void }) {
  const b = useBackend();
  const t = useT();
  const fmt = useFormats(network);
  // A phone: one-line addresses, no explanations, the credential step in the sheet.
  const compact = useCompact();
  const own = username === undefined;
  const [model] = useState(() => new GrantModel(b));
  const grants = useModel(model);
  useEffect(() => () => grants.cancel(), [grants]);
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  // The address read before the grant is asked for: the sheet may be left, and what it reads is dropped.
  const [reading, setReading] = useState(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const [problem, setProblem] = useState("");
  const [result, setResult] = useState("");
  const status = useShieldedStatus(walletId, false, own);
  const read = useQuery({
    queryKey: keys.tipAddresses(walletId, identity, username),
    queryFn: () => b.dashpayTipAddresses(walletId, identity, username ?? null),
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  const client = useQueryClient();
  const balance = useQuery({
    queryKey: keys.tipBalance(walletId, identity),
    queryFn: () => b.dashpayTipBalance(walletId, identity),
    enabled: own, retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  const refresh = () => {
    void read.refetch();
    if (own) void balance.refetch();
  };
  const preview = async (kind: TipKindName, remove: boolean) => {
    if (!read.data || busy) return;
    setBusy(true);
    setReading(true);
    setProblem("");
    setResult("");
    try {
      const address = remove ? null : kind === "core" ? (await b.currentReceiveAddress(walletId)).address
        : kind === "platform" ? (await b.platformReceiveAddress(walletId)).address
        : (await b.dashpayTipBalance(walletId, identity)).address;
      if (!open.current) return;
      setReading(false);
      if (address === read.data[kind]) {
        setResult(t("dashpay.tips.current"));
        return;
      }
      const grant = await b.grantRequest(walletId, identity, { kind: "updateProfile" });
      setReview({ action: "profile", grant, previous: read.data[kind], change: { revision: read.data.revision, kind, address } });
    } catch (e) {
      setProblem(hasCode(e, "platform.timeout") ? t("common.tookTooLong") : saveErrorText(e));
    } finally {
      setReading(false);
      setBusy(false);
    }
  };
  const confirm = async () => {
    if (!review || busy) return;
    setBusy(true);
    setProblem("");
    const grant = review.action === "collect" ? review.quote.grant : review.grant;
    try {
      const got = await grants.withGrant({ kind: "platformOp", ...grant }, walletId, async (g) => {
        if (review.action === "collect") {
          const outcome = await b.dashpayCollectTips(walletId, identity, review.quote.credits, g.id, review.warning);
          onMoveSettledNotify();
          if (outcome.state === "done") return t("dashpay.tips.collected");
          client.setQueryData<TipBalance>(keys.tipBalance(walletId, identity), current => current && { ...current, pending: true });
          return "";
        }
        try {
          await b.dashpayUpdateTipAddress(walletId, identity, review.change, g.id);
          return t("dashpay.tips.saved");
        } finally {
          grants.revoke(g);
        }
      });
      if (!got) return;
      setResult(got.value);
    } catch (e) {
      if (review.action === "collect" && hasCode(e, SHIELDED_CODES.unrecordedSpend)) {
        setReview({ ...review, warning: true });
        return;
      }
      setProblem(review.action === "collect" ? t("dashpay.tips.collectError") :
        review.change.address && hasCode(e, "invalid_argument") ? t("dashpay.tips.checkReceive") :
        hasCode(e, "profile.conflict") ? t("dashpay.tips.conflict") :
        hasCode(e, "profile.empty") ? t("dashpay.tips.emptyProfile") : saveErrorText(e));
    } finally {
      setBusy(false);
    }
    setReview(null);
    refresh();
  };
  const choose = (kind: TipKindName, address: string) => {
    onClose();
    openPayForm({ payPrefill: {
      address, username: null, amount: null, message: null, memo: null, label: null,
      tip: { walletId, identity, username: username ?? null, kind, address },
    } });
  };
  const list = read.isError ? null : read.data;
  const fee = review?.action === "collect" ? feeWarning(BigInt(review.quote.feeCredits), BigInt(review.quote.credits)) : null;
  const funds = balance.isError ? null : balance.data;
  const title = own ? t("dashpay.tips.title") : t("dashpay.tips.to", { name: username ? "@" + username : middleTruncate(identity) });
  return (
    <>
      <Sheet title={title} width="small" testId="tip-sheet" grants={grants} onClose={onClose} closable={!busy || reading}>
        <div className="form-stack">
          {review ? (
            <>
              {review.action === "profile" ? (
                <>
                  <h3>{t(review.change.address ? "dashpay.tips.publishTitle" : "dashpay.tips.removeTitle", { kind: t(`dashpay.tips.${review.change.kind}`) })}</h3>
                  {compact ? (
                    <AddressLine address={review.change.address ?? review.previous ?? ""} mono />
                  ) : (
                    <div className="withdraw-to" dir="ltr">{review.change.address ?? review.previous}</div>
                  )}
                  <p className="sheet-text">{t(review.change.address ? "dashpay.tips.public" : "dashpay.tips.removal")}</p>
                  <p className="sheet-text">{t("dashpay.tips.cost", { amount: fmt.credits(review.grant.maxCredits) })}</p>
                </>
              ) : (
                <>
                  <h3>{t("dashpay.tips.collectTitle")}</h3>
                  <p className="sheet-text">{t("dashpay.tips.move", { amount: fmt.credits(review.quote.credits), fee: fmt.credits(review.quote.feeCredits) })}</p>
                  {fee && <p role="alert" className="fee-warning" data-testid="tip-fee-warning">{feeWarningText(fee)}</p>}
                  {review.warning && <p role="alert" className="form-problem" data-testid="tip-unrecorded">{SHIELDED_COPY.unrecorded.text}</p>}
                </>
              )}
              <div className="sheet-actions">
                <DashButton variant="tintedGray" disabled={busy} onClick={() => setReview(null)}>{t("dashpay.tips.back")}</DashButton>
                <DashButton variant="filledBlue" disabled={busy} data-testid="tip-confirm" arm onClick={() => void confirm()}>
                  {review.action === "collect"
                    ? review.warning ? SHIELDED_COPY.unrecorded.go.out : t("dashpay.tips.collect")
                    : t(review.change.address ? "dashpay.tips.publish" : "dashpay.tips.remove")}
                </DashButton>
              </div>
            </>
          ) : (
            <>
              {result && <p role="status" className="sheet-text">{result}</p>}
              {problem && <p role="alert" className="form-problem">{problem}</p>}
              {read.isPending && <p role="status">{t("dashpay.tips.loading")}</p>}
              {read.isError && <p role="alert" className="form-problem">{t(hasCode(read.error, "profile.unsupported_contract") ? "dashpay.tips.unsupported" : hasCode(read.error, "platform.timeout") ? "common.tookTooLong" : "dashpay.tips.failed")}</p>}
              {list && own && !compact && <p className="sheet-text">{t("dashpay.tips.public")}</p>}
              {list && !own && (!compact || !kinds.some(k => list[k])) && <p className="sheet-text">{t(kinds.some(k => list[k]) ? "dashpay.tips.choose" : "dashpay.tips.none")}</p>}
              {list && kinds.map(kind => {
                const address = list[kind];
                if (!own && !address) return null;
                return (
                  <section key={kind} className="tip-address" data-testid={`tip-${kind}`}>
                    <h3>{t(`dashpay.tips.${kind}`)}</h3>
                    {address && <CopyValue value={address} label={t(`dashpay.tips.${kind}`)} mono ltr line={compact} />}
                    <div className="sheet-actions sheet-actions-fit">
                      {own && address && <DashButton size="small" variant="tintedGray" disabled={busy || read.isFetching} onClick={() => void preview(kind, true)}>{t("dashpay.tips.remove")}</DashButton>}
                      {own && (kind !== "shielded" || address !== funds?.address) && <DashButton size="small" variant="tintedBlue" disabled={busy || read.isFetching || (kind === "shielded" && !funds)} onClick={() => void preview(kind, false)}>{t(address ? "dashpay.tips.replace" : "dashpay.tips.publish")}</DashButton>}
                      {!own && address && <DashButton size="small" variant="tintedBlue" onClick={() => choose(kind, address)}>{t("dashpay.tips.pay", { kind: t(`dashpay.tips.${kind}`) })}</DashButton>}
                    </div>
                  </section>
                );
              })}
              {own && (
                <section className="tip-address" data-testid="tip-balance">
                  <h3>{t("dashpay.tips.received")}</h3>
                  <p className="sheet-text">{funds ? t("dashpay.tips.available", { amount: fmt.credits(funds.spendable) }) : t(balance.isError ? "dashpay.tips.wait" : "dashpay.tips.loading")}</p>
                  {balance.data?.pending && <p role="status" className="sheet-text">{t("dashpay.tips.pending")}</p>}
                  {funds && !funds.pending && !funds.quote && funds.spendable !== "0" && <p className="sheet-text">{t("dashpay.tips.dust")}</p>}
                  {funds?.quote && !funds.pending && <DashButton variant="tintedBlue" size="small" disabled={busy || balance.isFetching} onClick={() => {
                    setResult(""); setProblem(""); setReview({ action: "collect", quote: funds.quote!, warning: !!status.data?.unrecordedSpends.length });
                  }}>{t("dashpay.tips.collect")}</DashButton>}
                </section>
              )}
              <DashButton variant="tintedGray" size="small" disabled={busy || read.isFetching || balance.isFetching} onClick={() => { setResult(""); setProblem(""); refresh(); }}>{t("dashpay.tips.refresh")}</DashButton>
            </>
          )}
        </div>
      </Sheet>
      <GrantSheet grants={grants} />
    </>
  );
}
