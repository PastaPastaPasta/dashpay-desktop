import { useState } from "react";
import { useRestored } from "../api/queries";
import { useCompact } from "../app/layout";
import { DashButton } from "../components/basics";
import { Sheet } from "../components/sheet";
import { useT } from "../i18n";
import { NoticeRow } from "./HomeNotice";
import { RestoredStatePanel } from "./RestoredStatePanel";

/** While the wallet data restored from before the upgrade is in use and RESTORED is set (until the
 * engine's first full sync): one line, that anything that moves funds is paused. Its sheet says what is
 * missing, what the engine still waits for and its actions (`RestoredStatePanel`), unless something
 * failed, which Home shows itself. */
export function RestoredBanner() {
  const restored = useRestored();
  const tr = useT();
  const compact = useCompact();
  const [open, setOpen] = useState(false);
  if (restored.data !== true) return null;
  const body = () => (
    <>
      <p className="sheet-text" data-testid="restored-banner-text">
        {tr("storeUpgrade.restored.text")}
      </p>
      <RestoredStatePanel in="sheet" />
    </>
  );
  if (compact)
    return (
      <NoticeRow
        testId="restored-banner"
        icon="warning"
        tone="reward"
        title={tr("storeUpgrade.restore.short")}
        titleTestId="restored-banner-paused"
        openTestId="restored-banner-open"
        details={{ title: tr("storeUpgrade.restore.short"), testId: "restored-banner-sheet", body }}
      />
    );
  return (
    <section className="protocol-advisory-banner card-l1" data-testid="restored-banner" aria-label={tr("storeUpgrade.restore.banner")}>
      <svg className="protocol-advisory-icon" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.5" />
        <path d="M10 6v5M10 13.5v.5" />
      </svg>
      <div className="protocol-advisory-body" role="status">
        <p className="protocol-advisory-text" data-testid="restored-banner-paused">
          {tr("storeUpgrade.restore.banner")}
        </p>
      </div>
      <div className="protocol-advisory-actions">
        <DashButton variant="tintedBlue" size="small" data-testid="restored-banner-open" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {tr("common.details")}
        </DashButton>
      </div>
      {open && (
        <Sheet title={tr("storeUpgrade.restore.short")} width="small" testId="restored-banner-sheet" onClose={() => setOpen(false)}>
          {body()}
        </Sheet>
      )}
    </section>
  );
}
