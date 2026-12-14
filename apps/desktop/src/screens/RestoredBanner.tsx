import { useRestored } from "../api/queries";
import { useCompact } from "../app/layout";
import { useT } from "../i18n";
import { NoticeRow } from "./HomeNotice";

/** While the wallet data restored from before the upgrade is in use and RESTORED is set (until the
 * engine's first full sync): what is missing, and that anything that moves funds is paused. */
export function RestoredBanner() {
  const restored = useRestored();
  const tr = useT();
  const compact = useCompact();
  if (restored.data !== true) return null;
  if (compact)
    return (
      <NoticeRow
        testId="restored-banner"
        icon="warning"
        tone="reward"
        title={tr("storeUpgrade.restore.short")}
        titleTestId="restored-banner-paused"
        details={{ title: tr("storeUpgrade.restore.short"), testId: "restored-banner-sheet", body: () => <p className="sheet-text" data-testid="restored-banner-text">{tr("storeUpgrade.restored.text")}</p> }}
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
        <p className="protocol-advisory-text" data-testid="restored-banner-text">
          {tr("storeUpgrade.restored.text")}
        </p>
      </div>
    </section>
  );
}
