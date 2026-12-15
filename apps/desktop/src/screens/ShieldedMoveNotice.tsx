// A move out of Shielded of several transitions that Home names (transfer/moveFinish.ts): what moved
// and what is still in Shielded, with Finish where only the user can finish it, and × to leave it (the
// move stops; what is left stays in Shielded). A phone shows each as a notice row; a window as a line of
// the transfers card. Figures brief: short on a phone, exact in a window.

import type { NetworkInfo } from "../api/generated/types";
import { useCompact } from "../app/layout";
import { Chip, DashButton } from "../components/basics";
import { AddressLine } from "../components/AddressLine";
import { VectorIcon } from "../components/icons/vector";
import { t, useT } from "../i18n";
import { useModel } from "../onboarding/model";
import { SHIELDED_COPY as S, type ShieldedFlow } from "../shielded/flow";
import type { MoveFinisher, MoveLine } from "../transfer/moveFinish";
import { focusIsLost } from "../components/sheet";
import { NoticeRow } from "./HomeNotice";
import { focusHomeAfterDismiss } from "./ProtocolAdvisoryBanner";
import { useFormats } from "./ShieldedSheet";

/** An amount that never breaks across lines: its unit and its digit groups stay together. */
const unbroken = (amount: string) => amount.replace(/ /g, "\u00a0").replace(/\u2009/g, "\u202f");

/** The line's words: what is still in Shielded once part moved, or what is pending when nothing moved yet. */
export function moveLineText(m: MoveLine, credits: (c: string) => string): string {
  if (m.kind === "unreadable") return t("transfer.shielded.error.unreadable");
  const left = unbroken(credits(m.left));
  return BigInt(m.moved) > 0n ? t("transfer.shielded.move.left", { left }) : t("home.core.pending", { amount: left });
}

/** After a × that stopped the line at `at` (its row gone, focus with it): the next move's ×, else Home's
 * own place for focus after a dismissed notice. A × that failed keeps its focus. */
async function focusAfterDismiss(at: number) {
  await new Promise((resolve) => requestAnimationFrame(resolve));
  if (!focusIsLost()) return;
  const xs = [...document.querySelectorAll<HTMLElement>('[data-testid^="shielded-move-"][data-testid$="-dismiss"]')];
  const next = xs[at] ?? xs[at - 1];
  if (next) next.focus();
  else focusHomeAfterDismiss();
}

/** Lines that name where the rest goes: those a finish may still run. */
const NAMES_TO = new Set<MoveLine["kind"]>(["needsUser", "stalled"]);

export function ShieldedMoveNotices({ mover, flow, network }: { mover: MoveFinisher; flow: ShieldedFlow; network: NetworkInfo }) {
  const tr = useT();
  useModel(mover);
  useModel(flow);
  const compact = useCompact();
  const fmt = useFormats(network, "brief");
  const lines = mover.lines.filter((l) => l.kind !== "stopped" || BigInt(l.moved) > 0n);
  if (lines.length === 0) return null;
  const busy = flow.running || flow.quietRunning || mover.busy;
  const finish = (m: MoveLine) => (m.kind === "needsUser" ? () => void mover.byUser(m.id) : undefined);
  const dismiss = (m: MoveLine) => () => {
    const at = lines.findIndex((l) => l.id === m.id);
    void mover.dismiss(m.id).then(() => focusAfterDismiss(at));
  };
  const xOff = (m: MoveLine) => busy && m.kind !== "stopped";
  const icon = (m: MoveLine) => (m.kind === "stopped" || m.kind === "unreadable" ? "warning" : "clock");
  const to = (m: MoveLine) =>
    NAMES_TO.has(m.kind) && m.address ? (
      <span className="address-to">
        {m.syncing && (
          <span className="address-to-state" data-testid={`shielded-move-${m.kind}-syncing`}>
            <Chip>{tr("shell.status.syncing")}</Chip>
          </span>
        )}
        {tr.rich("transfer.shielded.move.to", { address: <AddressLine address={m.address} testId={`shielded-move-${m.kind}-to`} /> })}
      </span>
    ) : undefined;
  if (compact)
    return (
      <>
        {lines.map((m) => {
          return (
            <NoticeRow
              key={m.id}
              testId={`shielded-move-${m.kind}`}
              icon={icon(m)}
              tone={icon(m) === "warning" ? "reward" : "accent"}
              title={moveLineText(m, fmt.credits)}
              titleTestId={`shielded-move-${m.kind}-text`}
              caption={m.kind === "waiting" ? S.unrecorded.title : to(m)}
              onOpen={finish(m)}
              openDisabled={busy}
              openTestId={`shielded-move-${m.kind}-action`}
              onDismiss={dismiss(m)}
              dismissTestId={`shielded-move-${m.kind}-dismiss`}
              dismissDisabled={xOff(m)}
            />
          );
        })}
      </>
    );
  return (
    <section className="platform-card card-l1 transfer-attention" data-testid="shielded-move-notices">
      {lines.map((m) => {
        const run = finish(m);
        return (
          <p key={m.id} className="platform-card-text transfer-attention-line" data-testid={`shielded-move-${m.kind}`} role="status">
            <span className="transfer-attention-text">
              {moveLineText(m, fmt.credits)}
              {m.kind === "waiting" && ` ${S.unrecorded.title}.`}
              {to(m)}
            </span>
            {run && (
              <DashButton variant="tintedBlue" size="small" data-testid={`shielded-move-${m.kind}-action`} disabled={busy} onClick={run}>
                {S.card.finish}
              </DashButton>
            )}
            <button
              type="button"
              className="transfer-attention-dismiss"
              data-testid={`shielded-move-${m.kind}-dismiss`}
              aria-label={t("components.toast.dismiss")}
              aria-disabled={xOff(m) || undefined}
              onClick={xOff(m) ? undefined : dismiss(m)}
            >
              <VectorIcon name="close" size={16} />
            </button>
          </p>
        );
      })}
    </section>
  );
}
