// The action beside "in CoinJoin" wherever the figure is said (payments/coinJoinMoney): "Return to wallet",
// which opens the CoinJoin page, where the coins are freed.

import { COINJOIN_FREE_ACTION } from "../payments/coinJoinMoney";
import { Chevron } from "./adaptive";

/** `before`: what the screen does first (a sheet closes before the page opens). */
export function CoinJoinFree({ testId, before }: { testId: string; before?: () => void }) {
  return (
    <button
      type="button"
      className="coinjoin-free"
      data-testid={testId}
      onClick={() => {
        before?.();
        COINJOIN_FREE_ACTION.run();
      }}
    >
      <span className="coinjoin-free-label">{COINJOIN_FREE_ACTION.label}</span>
      <Chevron className="coinjoin-free-chevron" />
    </button>
  );
}
