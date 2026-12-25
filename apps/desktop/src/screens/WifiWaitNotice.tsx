import { useBackend, useSyncWait } from "../api/queries";
import { showToast } from "../components/toast";
import { useT } from "../i18n";
import { failureText } from "../onboarding/model";
import { NoticeRow } from "./HomeNotice";

/** A phone's sync that waits for Wi-Fi, why, and the way to go on without it. */
export function WifiWaitNotice() {
  const t = useT();
  const backend = useBackend();
  const wait = useSyncWait();
  if (!wait?.waits && !wait?.waitsLater) return null;
  return (
    <NoticeRow
      testId="wifi-wait"
      icon="info"
      tone="accent"
      title={t(wait.waitsLater ? "home.wifiWait.later" : wait.paused ? "home.wifiWait.paused" : "home.wifiWait.title")}
      action={{ label: t("home.wifiWait.now"), testId: "wifi-wait-now", run: () => void backend.answerWifi("downloadNow", false).catch((e: unknown) => showToast(failureText(e))) }}
    />
  );
}
