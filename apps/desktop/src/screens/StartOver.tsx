// A phone that lost a wallet's key, and no recovery phrase to restore it with: what brings the wallet back,
// and how. It changes nothing by itself.

import { DashButton } from "../components/basics";
import { Sheet } from "../components/sheet";
import { useT } from "../i18n";

export function StartOverSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <Sheet title={t("onboarding.startOver.open")} width="medium" testId="start-over" onClose={onClose}>
      <p className="sheet-text">{t("onboarding.startOver.needs")}</p>
      <p className="sheet-text">{t("onboarding.startOver.byPhrase")}</p>
      <p className="sheet-text">{t("onboarding.startOver.how")}</p>
      <p className="sheet-warning" role="note">
        {t("onboarding.startOver.removes")}
      </p>
      <DashButton variant="filledBlue" size="large" fill data-testid="start-over-close" onClick={onClose}>
        {t("components.sheet.close")}
      </DashButton>
    </Sheet>
  );
}
