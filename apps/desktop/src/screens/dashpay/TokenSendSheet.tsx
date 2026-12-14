import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ShieldedSpendQuote, TokenBalance, TokenInfo } from "../../api/generated/types";
import { useBackend } from "../../api/queries";
import { DashButton } from "../../components/basics";
import { DetailRow } from "../../components/detail";
import { Sheet } from "../../components/sheet";
import { sendErrorText, sendMayHaveGone, sendProblem, tokenKeys, tokenName, tokenUnits, type SendSource } from "../../dashpay/tokens";
import { useT } from "../../i18n";
import { useModel } from "../../onboarding/model";
import { GrantModel } from "../../tools/grant";
import { GrantSheet } from "../tools/common";
import type { TokenShow } from "./TokensCard";

const IDENTITY_FEE_CAP = "300000000";

const PROBLEM_COPY = {
  invalidAmount: "tokens.detail.sendSheet.invalidAmount",
  tooLarge: "tokens.detail.sendSheet.tooLarge",
  insufficient: "tokens.detail.sendSheet.insufficient",
  invalidRecipient: "tokens.detail.sendSheet.invalidRecipient",
  ownIdentity: "tokens.detail.sendSheet.ownIdentity",
  longNote: "tokens.detail.sendSheet.longNote",
  unavailableSource: "tokens.detail.sendSheet.unavailableSource",
} as const;

export function TokenSendSheet({ walletId, identity, row, token, show, onClose }: { walletId: string; identity: string | null; row: TokenBalance; token: TokenInfo; show: TokenShow; onClose: () => void }) {
  const t = useT();
  const b = useBackend();
  const client = useQueryClient();
  const [source, setSource] = useState<SendSource>(token.hasShieldedPool || !identity ? "shielded" : "identity");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [review, setReview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quote, setQuote] = useState<ShieldedSpendQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [outcome, setOutcome] = useState<"done" | "pending" | null>(null);
  const [grants] = useState(() => new GrantModel(b));
  useModel(grants);
  useEffect(() => () => grants.cancel(), [grants]);
  const to = recipient.trim();
  const withNote = source === "identity" && token.keepsTransferHistory;
  const problem = sendProblem({ source, recipient: to, amount, note: withNote ? note : "", token, row, identity });
  const raw = tokenUnits(amount, token.decimals);
  const name = tokenName(token);

  const quoteRun = useRef(0);
  const fetchQuote = async () => {
    const run = ++quoteRun.current;
    setQuote(null);
    try {
      const next = await b.shieldedTokenQuote(walletId, token.tokenId, raw!, to);
      if (run === quoteRun.current) setQuote(next);
    } catch (e) {
      if (run === quoteRun.current) setError(sendErrorText(e, "quote"));
    }
  };

  const startReview = () => {
    setError(null);
    setReview(true);
    if (source === "shielded") void fetchQuote();
  };

  const submit = async () => {
    if (inFlight.current || raw === null || (source === "shielded" && quote === null)) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const maxCredits = source === "shielded" ? quote!.totalCredits : IDENTITY_FEE_CAP;
      const result = await grants.withGrant({ kind: "platformOp", maxDuffs: 0, maxCredits }, walletId, (g) =>
        b.tokenTransfer(walletId, source === "identity" ? identity : null, token.tokenId, raw, to, source, withNote && note ? note : null, g.id),
      );
      if (result) {
        setOutcome(result.value.state);
        await client.invalidateQueries({ queryKey: tokenKeys.all(walletId) });
      }
    } catch (e) {
      if (sendMayHaveGone(e)) {
        setOutcome("pending");
        await client.invalidateQueries({ queryKey: tokenKeys.all(walletId) });
        return;
      }
      setError(sendErrorText(e, "send"));
      if (source === "shielded") void fetchQuote();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  if (outcome) {
    return (
      <Sheet title={t("tokens.detail.sendSheet.title", { name })} width="small" testId="token-send-sheet" onClose={onClose}>
        <p className="form-ok" role="status" data-testid="token-send-success" data-state={outcome}>
          {outcome === "pending" ? t("tokens.detail.sendSheet.pendingText", { name }) : t("tokens.detail.sendSheet.successText", { name })}
        </p>
        <div className="sheet-actions">
          <DashButton variant="filledBlue" size="large" onClick={onClose}>
            {t("tokens.detail.sendSheet.close")}
          </DashButton>
        </div>
      </Sheet>
    );
  }

  return (
    <>
      <Sheet title={review ? t("tokens.detail.sendSheet.reviewTitle") : t("tokens.detail.sendSheet.title", { name })} width="small" testId="token-send-sheet" closable={!busy && !grants.lock.working} onClose={onClose}>
        {review ? (
          <TokenSendReview
            token={token}
            source={source}
            recipient={to}
            amount={amount}
            note={withNote && note ? note : null}
            quote={quote}
            error={error}
            busy={busy}
            show={show}
            onBack={() => {
              quoteRun.current++;
              setQuote(null);
              setError(null);
              setReview(false);
            }}
            onConfirm={() => void submit()}
          />
        ) : (
          <form
            className="tokens-add-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!problem) startReview();
            }}
          >
            <fieldset className="topup-choices">
              <legend>{t("tokens.detail.sendSheet.source")}</legend>
              <label className="topup-choice">
                <input type="radio" name="token-send-source" checked={source === "shielded"} onChange={() => setSource("shielded")} disabled={!token.hasShieldedPool} />
                {t("tokens.detail.sendSheet.shielded")}
              </label>
              <label className="topup-choice">
                <input type="radio" name="token-send-source" checked={source === "identity"} onChange={() => setSource("identity")} disabled={!identity} />
                {t("tokens.detail.sendSheet.identity")}
              </label>
            </fieldset>
            <label className="form-field">
              {t("tokens.detail.sendSheet.recipient")}
              <input className="mono" data-testid="token-send-recipient" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
              <span className="field-hint">{source === "identity" ? t("tokens.detail.sendSheet.identityHint") : t("tokens.detail.sendSheet.shieldedHint")}</span>
            </label>
            <label className="form-field">
              {t("tokens.detail.sendSheet.amount")}
              <input inputMode="decimal" data-testid="token-send-amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
            {withNote && (
              <label className="form-field">
                {t("tokens.detail.sendSheet.note")}
                <input value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
            )}
            {source === "identity" && <p className="field-hint">{t("tokens.detail.sendSheet.public")}</p>}
            <p className="form-problem token-send-problem" role="alert" data-testid="token-send-problem">
              {(recipient || amount) && problem ? t(PROBLEM_COPY[problem]) : ""}
            </p>
            <div className="sheet-actions">
              <DashButton variant="tintedGray" type="button" onClick={onClose}>
                {t("tokens.detail.sendSheet.cancel")}
              </DashButton>
              <DashButton variant="filledBlue" type="submit" data-testid="token-send-review" disabled={problem !== null}>
                {t("tokens.detail.sendSheet.review")}
              </DashButton>
            </div>
          </form>
        )}
      </Sheet>
      <GrantSheet grants={grants} />
    </>
  );
}

export function TokenSendReview({ token, source, recipient, amount, note, quote, error, busy, show, onBack, onConfirm }: {
  token: TokenInfo;
  source: SendSource;
  recipient: string;
  amount: string;
  note: string | null;
  quote: ShieldedSpendQuote | null;
  error: string | null;
  busy: boolean;
  show: TokenShow;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  const waiting = source === "shielded" && quote === null;
  return (
    <div className="token-review" data-testid="token-send-review-step">
      <dl className="detail-list">
        <DetailRow label={t("tokens.detail.sendSheet.amount")} testId="token-send-amount-review">
          <bdi dir="ltr">{amount}</bdi> {tokenName(token)}
        </DetailRow>
        <DetailRow label={t("tokens.detail.sendSheet.recipient")}>
          <span className="mono">{recipient}</span>
        </DetailRow>
        {note && <DetailRow label={t("tokens.detail.sendSheet.note")}>{note}</DetailRow>}
        {source === "shielded" ? (
          <DetailRow label={t("tokens.detail.sendSheet.fee")} testId="token-send-fee">
            <bdi dir="ltr">{quote ? show.credits(quote.feeCredits) : t("tokens.detail.sendSheet.checking")}</bdi>
          </DetailRow>
        ) : (
          <DetailRow label={t("tokens.detail.sendSheet.maxFee")} testId="token-send-fee">
            <bdi dir="ltr">{show.credits(IDENTITY_FEE_CAP)}</bdi>
          </DetailRow>
        )}
      </dl>
      <p className="form-problem token-send-problem" role="alert" data-testid="token-send-error">
        {error ?? ""}
      </p>
      <div className="sheet-actions">
        <DashButton variant="tintedGray" type="button" disabled={busy} onClick={onBack}>
          {t("tokens.detail.sendSheet.back")}
        </DashButton>
        <DashButton variant="filledBlue" type="button" data-testid="token-send-confirm" disabled={busy || waiting} onClick={onConfirm}>
          {busy ? t("tokens.detail.sendSheet.sending") : t("tokens.detail.sendSheet.confirm")}
        </DashButton>
      </div>
    </div>
  );
}
