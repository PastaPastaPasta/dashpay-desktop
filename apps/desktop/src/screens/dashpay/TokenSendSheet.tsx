import { useEffect, useState } from "react";
import type { TokenBalance, TokenInfo } from "../../api/generated/types";
import { useBackend } from "../../api/queries";
import { useQueryClient } from "@tanstack/react-query";
import { DashButton } from "../../components/basics";
import { Sheet } from "../../components/sheet";
import { useT } from "../../i18n";
import { GrantModel } from "../../tools/grant";
import { GrantSheet } from "../tools/common";
import { useModel } from "../../onboarding/model";
import { tokenKeys, tokenUnits, tokenName, formatTokenAmount } from "../../dashpay/tokens";

export function TokenSendSheet({ walletId, identity, row, token, onClose }: { walletId: string; identity: string | null; row: TokenBalance; token: TokenInfo; onClose: () => void }) {
  const t = useT();
  const b = useBackend();
  const client = useQueryClient();
  const [source, setSource] = useState<"shielded" | "identity">("shielded");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [review, setReview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<"done" | "pending" | null>(null);
  const [quote, setQuote] = useState<{ totalCredits: string; feeCredits: string } | null>(null);
  const [grants] = useState(() => new GrantModel(b));
  useModel(grants);
  useEffect(() => () => grants.cancel(), [grants]);
  const raw = tokenUnits(amount, token.decimals);
  const validRecipient = source === "identity" ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(recipient.trim()) : /^t?dash1[a-z0-9]{70,}$/i.test(recipient.trim());
  const balance = source === "shielded" ? BigInt(row.shieldedBalance ?? "0") - BigInt(row.shieldedReserved ?? "0") : BigInt(row.balance ?? "0");
  const ready = raw !== null && validRecipient && BigInt(raw) <= balance && (source === "identity" ? identity !== null : token.hasShieldedPool);
  const getQuote = async () => {
    if (!raw || source !== "shielded") return true;
    try { setQuote(await b.shieldedTokenQuote(walletId, token.tokenId, raw, recipient.trim())); return true; } catch (e) { setError(e instanceof Error ? e.message : t("tokens.detail.sendSheet.unavailable")); return false; }
  };
  const submit = async () => {
    setError(null);
    if (!(await getQuote())) return;
    const purpose = { kind: "platformOp" as const, maxDuffs: 0, maxCredits: source === "shielded" ? quote?.totalCredits ?? "0" : "300000000" };
    const result = await grants.withGrant(purpose, walletId, (g) => b.tokenTransfer(walletId, source === "identity" ? identity : null, token.tokenId, raw!, recipient.trim(), source, source === "identity" && token.keepsTransferHistory ? note || null : null, g.id));
    if (result) { setOutcome(result.value.state); await client.invalidateQueries({ queryKey: tokenKeys.all(walletId) }); }
  };
  if (outcome) return <Sheet title={t("tokens.detail.sendSheet.title", { name: tokenName(token) })} width="small" testId="token-send-sheet" onClose={onClose}><p className="form-ok" role="status" data-testid="token-send-success">{outcome === "pending" ? t("tokens.detail.sendSheet.pendingText", { name: tokenName(token) }) : t("tokens.detail.sendSheet.successText", { name: tokenName(token) })}</p><div className="sheet-actions"><DashButton variant="filledBlue" size="large" onClick={onClose}>{t("tokens.detail.sendSheet.close")}</DashButton></div></Sheet>;
  return <><Sheet title={review ? t("tokens.detail.sendSheet.reviewTitle") : t("tokens.detail.sendSheet.title", { name: tokenName(token) })} width="small" testId="token-send-sheet" closable={!grants.lock.working} onClose={onClose}>
    {!review ? <form className="tokens-add-form" onSubmit={(e) => { e.preventDefault(); setError(null); setReview(true); }}>
      <fieldset className="topup-choices" aria-label={t("tokens.detail.sendSheet.source")}><legend>{t("tokens.detail.sendSheet.source")}</legend>
        <label className="topup-choice"><input type="radio" checked={source === "shielded"} onChange={() => setSource("shielded")} />{t("tokens.detail.sendSheet.shielded")}</label>
        <label className="topup-choice"><input type="radio" checked={source === "identity"} onChange={() => setSource("identity")} disabled={!identity} />{t("tokens.detail.sendSheet.identity")}</label>
      </fieldset>
      <label className="form-field">{t("tokens.detail.sendSheet.recipient")}<input className="mono" value={recipient} onChange={(e) => setRecipient(e.target.value)} /></label>
      <label className="form-field">{t("tokens.detail.sendSheet.amount")}<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      {source === "identity" && token.keepsTransferHistory && <label className="form-field">{t("tokens.detail.sendSheet.note")}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>}
      {!ready && (recipient || amount) && <p className="form-problem" role="alert">{t("tokens.detail.sendSheet.invalidRecipient")}</p>}
      <div className="sheet-actions"><DashButton variant="tintedGray" type="button" onClick={onClose}>{t("tokens.detail.sendSheet.cancel")}</DashButton><DashButton variant="filledBlue" type="submit" disabled={!ready}>{t("tokens.detail.sendSheet.review")}</DashButton></div>
    </form> : <div className="token-review">{error && <p className="form-problem" role="alert">{error}</p>}<p>{tokenName(token)}</p><p className="mono">{recipient}</p><p>{amount} {token.pluralName || token.name}</p>{source === "shielded" && <p>{t("tokens.detail.sendSheet.fee")}: {quote ? formatTokenAmount(quote.feeCredits, 0) : t("tokens.detail.sendSheet.checking")}</p>}<div className="sheet-actions"><DashButton variant="tintedGray" onClick={() => setReview(false)}>{t("tokens.detail.sendSheet.back")}</DashButton><DashButton variant="filledBlue" onClick={() => void submit()}>{t("tokens.detail.sendSheet.confirm")}</DashButton></div></div>}
  </Sheet><GrantSheet grants={grants} /></>;
}
