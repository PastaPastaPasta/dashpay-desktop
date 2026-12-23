// The phone lost the key that opens this wallet, and its recovery phrase was never backed up
// (docs/design/MOBILE-UNLOCK.md, "The phone lost the key while the wallet is open"): a new PIN, set
// while the wallet is still open, or that phrase written down first. dw-app decides whether either may
// be, and asks the phone's own lock.

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { hasCode } from "../../api/backend";
import { useBackend } from "../../api/queries";
import { device } from "../../app/device";
import { usePhraseBackups } from "../../app/phraseBackup";
import { credentialChanged } from "../../app/useDeviceUnlock";
import { NewPin } from "../../components/PinPad";
import { Sheet } from "../../components/sheet";
import { useT } from "../../i18n";
import { failureText } from "../../onboarding/model";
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
  // The window's wallet first, then any other whose phrase nobody wrote down.
  const pending = [...(usePhraseBackups() ?? [])].filter(([, state]) => state === "pending").map(([id]) => id);
  const unwritten = pending.find((id) => id === walletId) ?? pending[0];
  // Written down here, over whatever sheet this one is over; then the new PIN again.
  const [phraseOf, setPhraseOf] = useState<string | null>(null);
  const why = unwritten ? "lock.pin.lost" : "lock.pin.lostBackedUp";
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
  if (phraseOf) return <RecoveryPhraseSheet walletId={phraseOf} backup onClose={() => setPhraseOf(null)} />;
  return (
    <Sheet title={t("lock.pin.setNew")} width="small" testId="lost-pin" closable={!busy} onClose={onClose}>
      {/* As tall as the taller of its two texts, so the pad stays where it is. */}
      <div className="lost-pin-why">
        <p key={failures} className="sheet-text" role={unsaved ? "alert" : undefined} data-testid="lost-pin-why">
          {t(unsaved ? "lock.pin.unsaved" : why)}
        </p>
        <p className="sheet-text" aria-hidden="true">
          {t(unsaved ? why : "lock.pin.unsaved")}
        </p>
      </div>
      <NewPin testId="lost-pin-new" title={t("lock.pin.new")} error={error} busy={busy} onPin={set} onPhrase={unwritten ? () => setPhraseOf(unwritten) : undefined} />
    </Sheet>
  );
}
