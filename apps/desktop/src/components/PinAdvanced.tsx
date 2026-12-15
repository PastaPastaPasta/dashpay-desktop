// A PIN step's Advanced (Set a PIN at first run, the new PIN after a reset with the recovery
// phrase): a quiet link at the step's foot whose one choice, a passphrase, opens in a sheet, so
// nothing on the step moves and every PIN step does the same.
//
// The sheet opens in a layer of its own at the end of the page, and the app under it goes inert
// while it is open, as a sheet in the shell's layer does: a screen reader finds the sheet, and
// only the sheet, never the pad under it (Android's tree left a sheet drawn inside the step out).

import { useLayoutEffect, useState } from "react";
import { useT } from "../i18n";
import { DashButton } from "./basics";
import { Sheet, SheetLayer } from "./sheet";

/** While mounted: a layer after the app, and the app under it inert. */
function useLayerOverApp(): HTMLElement | null {
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const app = document.getElementById("root");
    const host = document.createElement("div");
    host.className = "pin-advanced-layer";
    document.body.appendChild(host);
    const wasInert = app?.inert ?? false;
    if (app) app.inert = true;
    setLayer(host);
    return () => {
      if (app) app.inert = wasInert;
      host.remove();
    };
  }, []);
  return layer;
}

function AdvancedSheet({ testId, onClose, onPassphrase }: { testId: string; onClose: () => void; onPassphrase: () => void }) {
  const t = useT();
  const layer = useLayerOverApp();
  if (!layer) return null;
  return (
    <SheetLayer.Provider value={layer}>
      <Sheet title={t("onboarding.advanced")} width="small" testId={`${testId}-pin-advanced-sheet`} onClose={onClose}>
        <DashButton
          variant="tintedBlue"
          size="large"
          fill
          data-testid={`${testId}-use-passphrase`}
          onClick={() => {
            onClose();
            onPassphrase();
          }}
        >
          {t("onboarding.device.usePassphrase")}
        </DashButton>
      </Sheet>
    </SheetLayer.Provider>
  );
}

export function PinAdvanced({ testId, disabled = false, onPassphrase }: { testId: string; disabled?: boolean; onPassphrase: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="pin-step-foot" disabled={disabled} data-testid={`${testId}-pin-advanced`} onClick={() => setOpen(true)}>
        {t("onboarding.advanced")}
      </button>
      {open && <AdvancedSheet testId={testId} onClose={() => setOpen(false)} onPassphrase={onPassphrase} />}
    </>
  );
}
