import { middleTruncate } from "../../components/detail";
import { WalletName } from "../../components/walletName";
import { Avatar } from "../contacts/Avatar";
import { walletChipSubtitle, type WalletPayee } from "./wallet";

/** Review's payee row for another open wallet: its avatar, name, subtitle, and the ends of the
 * receive address paid, so two wallets with one name still read apart. */
/** What the review shows under a wallet payee's name, as one line: its subtitle and its address's
 * ends (two wallets of one name differ there), for a PIN step's summary. */
export const walletPayeeSub = (wallet: WalletPayee, address: string) => `${walletChipSubtitle(wallet)} · ${middleTruncate(address, 10)}`;

export function ReviewedWalletPayee({ wallet, address, testId }: { wallet: WalletPayee; address: string; testId: string }) {
  return (
    <span className="pay-payee">
      <Avatar letters={wallet.letters} identity={wallet.identity} own walletId={wallet.walletId} />
      <span className="pay-payee-names">
        <span className="confirm-label verbatim"><WalletName name={wallet.name} /></span>
        <span className="contact-row-username">{walletChipSubtitle(wallet)}</span>
        <bdi className="contact-row-username pay-payee-address" dir="ltr" data-testid={testId} title={address}>{middleTruncate(address, 10)}</bdi>
      </span>
    </span>
  );
}
