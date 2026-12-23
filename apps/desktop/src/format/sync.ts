import type { SyncStatus } from "../api/generated/types";
import { formatLocale, t } from "../i18n";

export type ShownSync = SyncStatus & { heldPercent?: number };

/** How much of the sync is done, or the highest such figure already seen in this sync: the share of
 * its blocks looked through (`scanPercent`), or without a scan the mean of the phases with a target.
 * Only the display holds a percentage. The engine's phase readings stay raw. */
export function syncPercent(s: ShownSync): number | null {
  if (s.caughtUp) return 100;
  // Every phase with a height at (or a new block from) its target: what is left (the wallet's own
  // blocks, the masternode list's last step) has no height, so a figure would sit at its cap.
  if (within(s, SETTLE_BLOCKS)) return null;
  const raw = s.heldPercent ?? scanPercent(s) ?? phasePercent(s);
  // Never "100%" while the engine says it is not caught up: that reads as a bug.
  return raw === null ? null : Math.min(raw, MAX_SYNCING_PERCENT);
}

/** A percentage (0–100) as a percent with one decimal, in the formatting locale ("42.0%"), cut down as
 * the whole figure is, so the two never disagree on one screen (42.96 reads "42.9%" beside "42%"). */
export const percentText = (percent: number, locale?: string) =>
  new Intl.NumberFormat(locale ?? formatLocale(undefined), { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.floor((percent + 1e-9) * 10) / 1000);

/** A sync percentage as the phone shows it: a whole number, cut down, so it never reads 100 before
 * the sync is done. The pill on Home and the sync sheet show this same figure. */
export const wholePercent = (percent: number) => new Intl.NumberFormat(formatLocale(undefined), { maximumFractionDigits: 0 }).format(floorPercent(percent));

/** `wholePercent` as a percent ("65%"), in `locale`: the status bar's and the sync sheet's. */
export const wholePercentText = (percent: number, locale?: string) =>
  new Intl.NumberFormat(locale ?? formatLocale(undefined), { style: "percent", maximumFractionDigits: 0 }).format(floorPercent(percent) / 100);

/** A percentage cut down to a whole number; a hair added first so a ratio that is a whole percent in
 * decimal (29/100) does not floor below it in binary. */
const floorPercent = (percent: number) => Math.floor(percent + 1e-9);

/** A scan of this many blocks counts as much as all the other phases together: a longer one, more. */
const SCAN_EVEN_BLOCKS = 20_000;

/** The share of the work done while the wallet's blocks are looked through. The scan counts from where
 * it began, not from block 0: a wallet 400,000 blocks behind on a chain of 2.6 million starts near
 * 0%, where the phases' heights alone would read 96% for hours. `null` without a scan. */
function scanPercent(s: SyncStatus): number | null {
  if (!s.scan) return null;
  const span = Math.max(0, s.scan.targetHeight - s.scan.fromHeight);
  const looked = span === 0 ? 1 : Math.min(1, Math.max(0, s.scan.height - s.scan.fromHeight) / span);
  const weight = span / (span + SCAN_EVEN_BLOCKS);
  const others = phasePercent({ ...s, phases: s.phases.filter((p) => p.phase !== "filters") }) ?? 100;
  return looked * 100 * weight + others * (1 - weight);
}

/** The mean of the phases that report a target, as the engine has them (up to 100). An unstarted
 * Masternodes phase reporting 0 is omitted while other phases report progress so it does not pin
 * a new wallet's first sync near 74% (issue 389). */
function phasePercent(s: SyncStatus): number | null {
  const known = s.phases.filter((p) => p.targetHeight !== null && p.targetHeight > 0);
  if (known.length === 0) return null;
  const reporting = known.filter((p) => !(p.phase === "masternodes" && !p.done && (p.currentHeight ?? 0) === 0));
  const included = reporting.length > 0 ? reporting : known;
  const sum = included.reduce((acc, p) => acc + (p.done ? 1 : Math.min(1, (p.currentHeight ?? 0) / p.targetHeight!)), 0);
  return (sum / included.length) * 100;
}

/** The most a not-caught-up sync shows. */
export const MAX_SYNCING_PERCENT = 99.9;

/** A synced wallet whose phases are this many blocks or fewer behind their targets has had a new block
 * arrive; more is syncing (DEC-1058 #5). Blocks, not a share of the chain: 1% of mainnet is days. */
export const SETTLE_BLOCKS = 3;

/** And a reading that is not caught up for longer than this is not a new block, whatever its gap. */
export const SETTLE_MS = 60_000;

/** What decides a payment's announcement is a longer allowance than the display's: a block that takes
 * the engine minutes to process still has its payments announced (the status bar stops holding at
 * `SETTLE_MS`, a new payment is still news for this long after the last caught-up reading). */
export const NEWS_MS = 10 * 60_000;

/** What `settleSync` remembers between readings. */
export interface Settled {
  /** The last reading was caught up, or a new block that `settleSync` held at synced. */
  synced: boolean;
  /** Since when readings were held at synced without the engine saying caught up (ms); `null` if not. */
  heldSince: number | null;
}

export const NOT_SETTLED: Settled = { synced: false, heldSince: null };

/** Whether every phase that reports a target is within `blocks` of it. */
function within(s: SyncStatus, blocks: number): boolean {
  const known = s.phases.filter((p) => p.targetHeight !== null && p.targetHeight > 0);
  return known.length > 0 && known.every((p) => p.done || p.targetHeight! - (p.currentHeight ?? 0) <= blocks);
}

/** `s` as the status bar should show it, and what to remember for the next reading. A new block makes
 * the engine report `caughtUp: false` for a moment with every phase a block from its target: while
 * the wallet was synced, it stays caught up if the phases are within `SETTLE_BLOCKS` and it has not
 * been so for `windowMs` (`SETTLE_MS`). A real catch-up (far behind, or stuck) and `running: false` show as they are. */
export function settleSync(prev: Settled, s: SyncStatus, now: number, windowMs: number = SETTLE_MS): { status: SyncStatus; settled: Settled } {
  if (s.running && s.caughtUp) return { status: s, settled: { synced: true, heldSince: null } };
  const heldSince = prev.heldSince ?? now;
  if (prev.synced && s.running && within(s, SETTLE_BLOCKS) && now - heldSince < windowMs) {
    return { status: { ...s, caughtUp: true }, settled: { synced: true, heldSince } };
  }
  return { status: s, settled: NOT_SETTLED };
}

/** SPV is running and not caught up yet. */
export const isSyncing = (s: SyncStatus) => s.running && !s.caughtUp;

/** The status bar's state text (dash-qt strings). The percentage is not part of it: a live
 * region that changed with every percent would make screen readers repeat it. */
export function syncState(s: SyncStatus | undefined): string {
  if (!s) return t("shell.status.connecting");
  if (!s.running) return t("shell.status.notSyncing");
  return s.caughtUp ? t("shell.status.upToDate") : t("shell.status.synchronizing");
}
