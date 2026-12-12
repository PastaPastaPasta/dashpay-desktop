import { useT } from "../../i18n";
import { useGiftFavorites } from "./favorites";

/** A gift card merchant's star: on, the merchant leads Stores. */
export function FavoriteStar({ walletId, network, merchant }: { walletId: string; network: string; merchant: { key: string; name: string } }) {
  const t = useT();
  const { favorites, toggle } = useGiftFavorites(walletId, network);
  const on = favorites.has(merchant.key);
  return (
    <button
      type="button"
      className="gift-star"
      aria-label={t("giftCards.favoriteMerchant", { merchant: merchant.name })}
      aria-pressed={on}
      title={t(on ? "giftCards.removeFavorite" : "giftCards.addFavorite")}
      data-testid="gift-favorite"
      onClick={(event) => {
        const keyboard = event.detail === 0;
        toggle(merchant.key);
        // A keyboard press keeps focus on the star after its row moves.
        if (keyboard) requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-favorite-key="${CSS.escape(merchant.key)}"] .gift-star`)?.focus());
      }}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
        <path d="m12 2 3.1 6.4 7 1-5.1 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.1-5 7-1Z" />
      </svg>
    </button>
  );
}
