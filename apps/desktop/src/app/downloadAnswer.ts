// "Wait for Wi-Fi?" before a phone downloads a large part of the chain: a reset of the chain data, an import in
// Settings. A restore on the first screens asks the same (onboarding/onboarding.ts). dw-app keeps the answer
// (`sync_owner`).

import type { Backend } from "../api/backend";
import { t } from "../i18n";
import { scanDownload } from "../onboarding/birthHeight";
import { failureText } from "../onboarding/model";
import { device } from "./device";

/** A download worth asking about on a connection that may charge for data. */
export const LARGE_DOWNLOAD = 100e6;

export type Download = "now" | "wait";

/** The answer could not be stored, so what it was given for did not begin. */
export class AnswerNotKept extends Error {}

/** Why `withDownloadAnswer` ended in an error. */
export const downloadFailureText = (e: unknown, other: (e: unknown) => string = failureText): string => (e instanceof AnswerNotKept ? t("onboarding.download.notKept") : other(e));

let pending: { bytes: number; done: (answer: Download | null) => void } | null = null;
const listeners = new Set<() => void>();

function set(next: typeof pending) {
  pending = next;
  for (const listener of listeners) listener();
}

/** The question on screen (components/DownloadQuestion.tsx), if any. */
export const pendingDownload = () => pending?.bytes ?? null;
export const watchDownload = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** `null`: closed without an answer. */
export function answerPending(answer: Download | null) {
  const asked = pending;
  set(null);
  asked?.done(answer);
}

function ask(bytes: number): Promise<Download | null> {
  answerPending(null);
  return new Promise((done) => set({ bytes, done }));
}

export type DownloadApi = Partial<Pick<Backend, "activeNetwork" | "answerWifi" | "wifiImportEnded" | "syncWait" | "now">>;

/** Runs `go`, on a phone after the question where it downloads much over a connection that may charge for it, with
 * the answer stored before. `forImport`: `go` adds wallets and says whether it did; the answer goes if not. Without
 * a connection it waits unasked, as the next one may charge. `false`: the question was closed and nothing ran. */
export async function withDownloadAnswer(api: DownloadApi, forImport: boolean, go: () => Promise<boolean>): Promise<boolean> {
  const answer = device.info.mobile ? await answerFor(api) : null;
  if (answer === "closed") return false;
  let number: number | null = null;
  if (answer !== null)
    number = await api.answerWifi!(answer === "wait" ? "wait" : "downloadNow", forImport).catch(() => {
      throw new AnswerNotKept();
    });
  let added = false;
  try {
    added = await go();
  } finally {
    if (forImport && number !== null) void api.wifiImportEnded?.(number, !added).catch(() => null);
  }
  return true;
}

async function answerFor(api: DownloadApi): Promise<Download | "closed" | null> {
  if (!api.answerWifi) return null;
  const [network, wait, metered] = await Promise.all([api.activeNetwork?.().catch(() => null), api.syncWait?.().catch(() => null), device.metered()]);
  // It waits already, for this download too.
  if (!network || wait?.waits || metered === false) return null;
  const bytes = scanDownload(0, network.kind, api.now?.() ?? new Date());
  if (bytes < LARGE_DOWNLOAD) return null;
  return metered === null ? "wait" : ((await ask(bytes)) ?? "closed");
}
