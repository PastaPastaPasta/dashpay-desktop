// The phone lost the key that opens this wallet, and its recovery phrase was never backed up
// (docs/design/MOBILE-UNLOCK.md, "The phone lost the key while the wallet is open"): a new PIN, set
// while the wallet is still open, or that phrase written down first. dw-app decides whether either may
// be, and asks the phone's own lock.

import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { hasCode } from "../../api/backend";
import { useBackend, useWallets } from "../../api/queries";
import { device } from "../../app/device";
import { unwrittenPhrase, usePhraseBackups } from "../../app/phraseBackup";
import { credentialChanged } from "../../app/useDeviceUnlock";
import { NewPin } from "../../components/PinPad";
import { Sheet } from "../../components/sheet";
import { walletDisplayName } from "../../format/walletName";
import { useT } from "../../i18n";
import { failureText } from "../../onboarding/model";
import { needsItsKeys } from "../../settings/wallets";
import { RecoveryPhraseSheet } from "../RecoveryPhrase";

export function LostPinSheet({ walletId, onClose }: { walletId: string | null; onClose: () => void }) {
  const t = useT();
  const backend = useBackend();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The vault was not written: said in place of why, and again each time (a new alert).
  const [failures, setFailures] = useState(0);
  const unsaved = failures > 0;
  const backups = usePhraseBackups();
  const wallets = useWallets().data;
  const unwritten = unwrittenPhrase(backups, wallets, walletId);
  // Written down here, over whatever sheet this one is over; then the new PIN again.
  const [phraseOf, setPhraseOf] = useState<string | null>(null);
  const backToPin = useCallback(() => setPhraseOf(null), []);
  // A wallet no phrase brings back whole (settings/wallets.ts): its file or keys are what to keep.
  const keysOnly = wallets?.some((w) => backups?.get(w.walletId) === "pending" && needsItsKeys(w)) === true;
  // The phrase still to be written down is another wallet's: it is named wherever it is offered and shown,
  // and what is said of this wallet is its own.
  const other = unwritten !== walletId ? wallets?.find((w) => w.walletId === unwritten) : undefined;
  const own = wallets?.find((w) => w.walletId === walletId);
  const ownKeys = !!other && !!own && backups?.get(own.walletId) === "pending" && needsItsKeys(own);
  const why = (unwritten && !ownKeys) || !backups || !wallets ? "lock.pin.lost" : keysOnly ? "lock.pin.lostKeysOnly" : "lock.pin.lostBackedUp";
  const failed = unwritten && !ownKeys ? "lock.pin.unsavedPhrase" : "lock.pin.unsaved";
  const set = async (pin: string) => {
    setBusy(true);
    setError(null);
    try {
      await backend.replaceLostPin!(pin);
      device.haptic("success");
      credentialChanged(queryClient);
      onClose();
      return true;
    } catch (e) {
      const notSaved = hasCode(e, "app.new_pin_unsaved");
      setFailures((n) => (notSaved ? n + 1 : 0));
      if (!notSaved) setError(failureText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (phraseOf) return <RecoveryPhraseSheet walletId={phraseOf} backup named={phraseOf !== walletId} onClose={backToPin} />;
  return (
    <Sheet title={t("lock.pin.setNew")} width="small" testId="lost-pin" closable={!busy} onClose={onClose}>
      {/* As tall as the taller of its two texts, so the pad stays where it is. */}
      <div className="lost-pin-why">
        <p key={failures} className="sheet-text" role={unsaved ? "alert" : undefined} data-testid="lost-pin-why">
          {t(unsaved ? failed : why)}
        </p>
        <p className="sheet-text" aria-hidden="true">
          {t(unsaved ? why : failed)}
        </p>
      </div>
      <NewPin testId="lost-pin-new" title={t("lock.pin.new")} error={error} busy={busy} onPin={set} onPhrase={unwritten ? () => setPhraseOf(unwritten) : undefined} phraseOf={other && walletDisplayName(other)} />
    </Sheet>
  );
}
