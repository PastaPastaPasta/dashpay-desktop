// The phone lost the key that opens this wallet, and its recovery phrase was never backed up
// (docs/design/MOBILE-UNLOCK.md, "The phone lost the key while the wallet is open"): a new PIN, set
// while the wallet is still open. dw-app decides whether one may be set, and asks the phone's own lock.

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useBackend } from "../../api/queries";
import { device } from "../../app/device";
import { credentialChanged } from "../../app/useDeviceUnlock";
import { NewPin } from "../../components/PinPad";
import { Sheet } from "../../components/sheet";
import { useT } from "../../i18n";
import { failureText } from "../../onboarding/model";

export function LostPinSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const backend = useBackend();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
      setError(failureText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title={t("lock.pin.setNew")} width="small" testId="lost-pin" closable={!busy} onClose={onClose}>
      <p className="sheet-text" data-testid="lost-pin-why">
        {t("lock.pin.lost")}
      </p>
      <NewPin testId="lost-pin-new" title={t("lock.pin.new")} error={error} busy={busy} onPin={set} />
    </Sheet>
  );
}
