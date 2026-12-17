import { useEffect, useRef, useState } from "react";
import { summaryMark } from "../../components/stepSummary";
import { useQuery } from "@tanstack/react-query";
import { hasCode } from "../../api/backend";
import type { GrantRequest, TipChange, TipKindName } from "../../api/generated/types";
import { keys, useBackend, usePlatformAddresses } from "../../api/queries";
import { openPayForm } from "../../app/ui";
import { useCompact } from "../../app/layout";
import { AddressLine } from "../../components/AddressLine";
import { DashButton } from "../../components/basics";
import { CopyValue, middleTruncate } from "../../components/detail";
import { PoolIcon } from "../../components/ReceivePoolIcon";
import { Sheet } from "../../components/sheet";
import { saveErrorText } from "../../dashpay/editProfile";
import { useT } from "../../i18n";
import { useModel } from "../../onboarding/model";
import { GrantModel } from "../../tools/grant";
import { GrantSheet } from "../tools/common";

type Props = { walletId: string; identity: string; username?: string | null };
type Review = { change: TipChange; grant: GrantRequest; previous: string | null };
const kinds: TipKindName[] = ["core", "platform", "shielded"];

/** A phone's profile row for the wallet's own tip addresses (the profile's list of rows). */
export function TipRow(props: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="fold-row ph-item ph-row" data-testid="profile-tips" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="fold-row-text ph-item-title ph-stack">
          <span className="fold-row-title">{t("dashpay.tips.title")}</span>
        </span>
        <svg className="fold-row-chevron ph-item-chevron" viewBox="0 0 20 20" aria-hidden="true">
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
        {own && <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 9h18v4H3zM5 13v8h14v-8M12 9v12M12 9C4 9 4 3 7.5 3 10 3 12 6 12 9Zm0 0c8 0 8-6 4.5-6C14 3 12 6 12 9Z" /></svg>}
      </DashButton>
      {open && <TipSheet key={props.walletId + props.identity} {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

export function TipSheet({ walletId, identity, username, onClose }: Props & { onClose: () => void }) {
  const b = useBackend();
  const t = useT();
  const own = username === undefined;
  const compact = useCompact();
  const [model] = useState(() => new GrantModel(b));
  const grants = useModel(model);
  useEffect(() => () => grants.cancel(), [grants]);
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState(false);
  const read = useQuery({
    queryKey: keys.tipAddresses(walletId, identity, username),
    queryFn: () => b.dashpayTipAddresses(walletId, identity, username ?? null),
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  const shielded = useQuery({
    queryKey: keys.shieldedTipAddress(walletId, identity),
    queryFn: () => b.dashpayPreviewTipAddress(walletId, identity, "shielded"),
    enabled: own, retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  const platform = usePlatformAddresses(walletId);
  const refresh = () => {
    void read.refetch();
    if (own) {
      void shielded.refetch();
      void platform.refetch();
    }
  };
  const preview = async (kind: TipKindName, remove: boolean) => {
    if (!read.data || busy) return;
    setBusy(true);
    setReading(true);
    setProblem("");
    setSaved(false);
    try {
      const address = remove ? null : kind === "shielded" && shielded.data
        ? shielded.data : await b.dashpayPreviewTipAddress(walletId, identity, kind);
      if (!open.current) return;
      setReading(false);
      const grant = await b.grantRequest(walletId, identity, { kind: "updateProfile" });
      setReview({ grant, previous: read.data[kind], change: { revision: read.data.revision, kind, address } });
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
    try {
      const got = await grants.withGrant({ kind: "platformOp", ...review.grant }, walletId, async (g) => {
        await b.dashpayUpdateTipAddress(walletId, identity, review.change, g.id);
        grants.revoke(g);
      });
      if (!got) return;
      setSaved(true);
    } catch (e) {
      setProblem(review.change.address && hasCode(e, "invalid_argument") ? t("dashpay.tips.checkReceive") :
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
  const empty = list && !kinds.some(k => list[k]);
  const title = review
    ? t(review.change.address ? "dashpay.tips.publishTitle" : "dashpay.tips.removeTitle", { kind: t(`dashpay.tips.${review.change.kind}`) })
    : own ? t("dashpay.tips.title") : t("dashpay.tips.to", { name: username ? "@" + username : middleTruncate(identity) });
  return (
    <>
      <Sheet title={title} width="small" testId="tip-sheet" grants={grants} onClose={onClose} closable={!busy || reading}>
        <div className="form-stack">
          {review ? (
            <>
              {compact ? <AddressLine address={review.change.address ?? review.previous ?? ""} mono /> : <div className="withdraw-to tip-preview" dir="ltr">{review.change.address ?? review.previous}</div>}
              <p className="sheet-text" {...summaryMark(t(review.change.address ? "components.pinStep.publishTip" : "components.pinStep.removeTip"), review.change.address ?? review.previous ?? "")}>{t(!review.change.address ? "dashpay.tips.removal" : review.change.kind === "shielded" ? "dashpay.tips.public" : "dashpay.tips.reuse")}</p>
              <div className="sheet-actions">
                <DashButton variant="tintedGray" disabled={busy} onClick={() => setReview(null)}>{t("dashpay.tips.back")}</DashButton>
                <DashButton variant={review.change.address ? "filledBlue" : "plainRed"} disabled={busy} data-testid="tip-confirm" arm onClick={() => void confirm()}>
                  {t(review.change.address ? "dashpay.tips.publish" : "dashpay.tips.remove")}
                </DashButton>
              </div>
            </>
          ) : (
            <>
              {saved && <p role="status" className="sheet-text">{t("dashpay.tips.saved")}</p>}
              {problem && <p role="alert" className="form-problem">{problem}</p>}
              {read.isPending && <p role="status">{t("dashpay.tips.loading")}</p>}
{read.isError && <p role="alert" className="form-problem">{t(hasCode(read.error, "profile.unsupported_contract") ? "dashpay.tips.unsupported" : hasCode(read.error, "platform.timeout") ? "common.tookTooLong" : "dashpay.tips.failed")}</p>}
              {list && own && !compact && <p className="sheet-text">{t("dashpay.tips.public")}</p>}
              {list && !own && (!compact || !kinds.some(k => list[k])) && <p className="sheet-text">{t(kinds.some(k => list[k]) ? "dashpay.tips.choose" : "dashpay.tips.none")}</p>}
              {list && <div className="tip-list">{kinds.map(kind => {
                const address = list[kind];
                if (!own && !address) return null;
                const label = t(`dashpay.tips.${kind}`);
                  const waiting = kind === "shielded" ? !shielded.isSuccess : kind === "platform" && !platform.isSuccess;
                return (
                  <section key={kind} className="tip-address" data-testid={`tip-${kind}`} aria-label={label}>
                    <span className="tip-icon"><PoolIcon pool={kind === "core" ? "dash" : kind} /></span>
                    <div className="tip-kind">
                      <h3>{label}</h3>
                      {address && <CopyValue value={address} label={label} mono truncate={own} ltr line={compact} />}
                      {own && waiting && (kind === "shielded" ? shielded.isError : platform.isError) && <p className="sheet-text">{t("dashpay.tips.wait")}</p>}
                    </div>
                    <div className="tip-actions">
                      {own && address && <DashButton size="small" variant="tintedGray" disabled={busy || read.isFetching} onClick={() => void preview(kind, true)}>{t("dashpay.tips.remove")}</DashButton>}
                      {own && (kind !== "shielded" || !address || (shielded.isSuccess && address !== shielded.data)) && kind !== "platform" && (
                        <DashButton size="small" variant="tintedBlue" disabled={busy || read.isFetching || waiting} onClick={() => void preview(kind, false)}>{t(address ? "dashpay.tips.replace" : "dashpay.tips.publish")}</DashButton>
                      )}
                      {own && kind === "platform" && (
                        <DashButton size="small" variant="tintedBlue" disabled={busy || read.isFetching || waiting} onClick={() => void preview(kind, false)}>{t(address ? "dashpay.tips.replace" : "dashpay.tips.publish")}</DashButton>
                      )}
                      {!own && address && <DashButton size="small" variant="tintedBlue" onClick={() => choose(kind, address)}>{t("dashpay.tips.pay", { kind: label })}</DashButton>}
                    </div>
                  </section>
                );
              })}</div>}
              {(read.isError || shielded.isError || (own && platform.isError) || (!own && empty)) && <DashButton variant="tintedGray" size="small" disabled={busy || read.isFetching || shielded.isFetching || platform.isFetching} onClick={refresh}>{t("dashpay.tips.refresh")}</DashButton>}
            </>
          )}
        </div>
      </Sheet>
      <GrantSheet grants={grants} />
    </>
  );
}
