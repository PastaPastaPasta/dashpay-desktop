import { isAppError, type Backend } from "../api/backend";
import type { DexAsset } from "../api/generated/types";
import { t } from "../i18n";
import { shieldedAdds } from "../screens/giftCards/funding";
import type { FundsChoice } from "../screens/pay/payFunds";
import { reviewSell } from "./sell";

/** A quote for the most `choice` can swap. `limit` asks for a live quote of at most that. `budget`: what the Dash
 * wallet may spend while CoinJoin runs; the two balances then never pay together, and the larger one does. */
export async function quoteSellMax(b: Backend, walletId: string, asset: DexAsset, address: string | null, limit: number | null, budget: number | null, choice: FundsChoice) {
  const adds = choice === "core" ? 0 : await shieldedAdds(b, walletId, choice === "shielded" || budget !== null);
  if (choice === "shielded" || (budget !== null && adds >= Math.max(budget, 1))) return b.dexSellMax(walletId, asset.id, address, limit, adds, true);
  if (budget === null) return b.dexSellMax(walletId, asset.id, address, limit, adds, false);
  if (budget === 0 || address === null) return null;

  let ceiling = Math.min(limit ?? budget, budget);
  for (let attempt = 0; attempt < 4 && ceiling > 0; attempt += 1) {
    const quote = await b.dexSellMax(walletId, asset.id, address, ceiling, null, false);
    if (!quote) return null;
    const sell = reviewSell(quote, asset, address);
    if (!sell) throw new Error("The swap quote cannot be estimated.");
    const draft = await b.dexPrepareSellDraft(walletId, sell.depositAddress, sell.amountDuffs, sell.memo, sell.expiresAt);
    try {
      const { fee, totalSent } = await b.draftEstimate(draft);
      if (totalSent + fee <= budget) return quote;
      ceiling = budget - fee;
    } finally {
      await b.closeDraft(draft).catch(() => undefined);
    }
  }
  throw new Error("The swap could not be quoted within the spending budget.");
}

export function sellMaxError(error: unknown, format: (duffs: number) => string): string {
  const limit = isAppError(error) ? error.data : null;
  if (limit?.kind === "dexSellLimit") {
    return t(limit.minimum ? "dex.sell.maxBelowMinimum" : "dex.sell.maxAboveMaximum", { amount: format(limit.duffs) });
  }
  if (isAppError(error) && (error.code === "send.dust_amount" || error.code === "send.amount_too_small_after_fee")) {
    return t("pay.error.tooSmallAfterFee");
  }
  return t("dex.sell.maxUnavailable");
}
