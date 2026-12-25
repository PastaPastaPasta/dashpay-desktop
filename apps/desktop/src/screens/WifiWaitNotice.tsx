import { useBackend, useWaitsForWifi } from "../api/queries";
import { useT } from "../i18n";
import { NoticeRow } from "./HomeNotice";

/** A phone's restore whose download waits for Wi-Fi, and the way to start it anyway. */
export function WifiWaitNotice() {
  const t = useT();
  const backend = useBackend();
  if (!useWaitsForWifi()) return null;
  return (
    <NoticeRow
      testId="wifi-wait"
      icon="info"
      tone="accent"
      title={t("home.wifiWait.title")}
      action={{ label: t("home.wifiWait.now"), testId: "wifi-wait-now", run: () => void backend.syncWaitForWifi(false).catch(() => undefined) }}
    />
  );
}
