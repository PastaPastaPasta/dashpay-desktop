// A PIN step's Advanced (Set a PIN at first run, the new PIN after a reset with the recovery
// phrase): a quiet link at the step's foot whose one choice, a passphrase, opens in a sheet, so
// nothing on the step moves and every PIN step does the same.

import { useState } from "react";
import { useT } from "../i18n";
import { DashButton } from "./basics";
import { Sheet } from "./sheet";

export function PinAdvanced({ testId, disabled = false, onPassphrase }: { testId: string; disabled?: boolean; onPassphrase: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="pin-step-foot" disabled={disabled} data-testid={`${testId}-pin-advanced`} onClick={() => setOpen(true)}>
        {t("onboarding.advanced")}
      </button>
      {open && (
        <Sheet title={t("onboarding.advanced")} width="small" testId={`${testId}-pin-advanced-sheet`} onClose={() => setOpen(false)}>
          <DashButton
            variant="tintedBlue"
            size="large"
            fill
            data-testid={`${testId}-use-passphrase`}
            onClick={() => {
              setOpen(false);
              onPassphrase();
            }}
          >
            {t("onboarding.device.usePassphrase")}
          </DashButton>
        </Sheet>
      )}
    </>
  );
}
