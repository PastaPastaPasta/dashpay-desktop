// A PIN step's way to a passphrase (Set a PIN at first run, the new PIN after a reset with the
// recovery phrase): one quiet link at the step's foot, straight to the passphrase, the same at both
// steps. It is a button in the step, so it moves nothing and every screen reader reaches it.

import { useT } from "../i18n";

export function PinAdvanced({ testId, disabled = false, onPassphrase }: { testId: string; disabled?: boolean; onPassphrase: () => void }) {
  const t = useT();
  return (
    <button type="button" className="pin-step-foot" disabled={disabled} data-testid={`${testId}-use-passphrase`} onClick={onPassphrase}>
      {t("onboarding.device.usePassphrase")}
    </button>
  );
}
