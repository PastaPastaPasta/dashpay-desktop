// A move out of Shielded of several transitions that Home names (transfer/moveFinish.ts): what moved
// and what is still in Shielded, with Finish where only the user can finish it. A phone shows each as a
// notice row; a window as a line of the transfers card. Figures brief: short on a phone, exact in a window.

import type { NetworkInfo } from "../api/generated/types";
import { useCompact } from "../app/layout";
import { DashButton } from "../components/basics";
import { t, useT } from "../i18n";
import { useModel } from "../onboarding/model";
import { SHIELDED_COPY as S, type ShieldedFlow } from "../shielded/flow";
import type { MoveFinisher, MoveLine } from "../transfer/moveFinish";
import { NoticeRow } from "./HomeNotice";
import { useFormats } from "./ShieldedSheet";

/** The line's words: what moved and what is left, or what is pending when nothing moved yet. */
export function moveLineText(m: MoveLine, credits: (c: string) => string): string {
  return BigInt(m.moved) > 0n ? t("transfer.shielded.error.movedPart", { moved: credits(m.moved), left: credits(m.left) }) : t("home.core.pending", { amount: credits(m.left) });
}

export function ShieldedMoveNotices({ mover, flow, network }: { mover: MoveFinisher; flow: ShieldedFlow; network: NetworkInfo }) {
  useT();
  useModel(mover);
  useModel(flow);
  const compact = useCompact();
  const fmt = useFormats(network, "brief");
  const lines = mover.lines.filter((l) => l.kind !== "stopped" || BigInt(l.moved) > 0n);
  if (lines.length === 0) return null;
  const busy = flow.running || flow.quietRunning;
  const action = (m: MoveLine) =>
    m.kind === "needsUser" ? { label: S.card.finish, run: () => void mover.byUser(m.id) } : m.kind === "stopped" ? { label: t("transfer.outcome.done"), run: () => mover.seen(m.id) } : null;
  if (compact)
    return (
      <>
        {lines.map((m) => {
          const a = action(m);
          return (
            <NoticeRow
              key={m.id}
              testId={`shielded-move-${m.kind}`}
              icon={m.kind === "stopped" ? "warning" : "clock"}
              tone={m.kind === "stopped" ? "reward" : "accent"}
              title={moveLineText(m, fmt.credits)}
              titleTestId={`shielded-move-${m.kind}-text`}
              caption={m.kind === "waiting" ? S.unrecorded.title : undefined}
              onOpen={m.kind === "needsUser" && !busy ? a?.run : undefined}
              openTestId={`shielded-move-${m.kind}-action`}
              onDismiss={m.kind === "stopped" ? a?.run : undefined}
              dismissTestId={`shielded-move-${m.kind}-action`}
            />
          );
        })}
      </>
    );
  return (
    <section className="platform-card card-l1 transfer-attention" data-testid="shielded-move-notices">
      {lines.map((m) => {
        const a = action(m);
        return (
          <p key={m.id} className="platform-card-text transfer-attention-line" data-testid={`shielded-move-${m.kind}`} role="status">
            <span className="transfer-attention-text">
              {moveLineText(m, fmt.credits)}
              {m.kind === "waiting" && ` ${S.unrecorded.title}.`}
            </span>
            {a && (
              <DashButton variant="tintedBlue" size="small" data-testid={`shielded-move-${m.kind}-action`} disabled={m.kind === "needsUser" && busy} onClick={a.run}>
                {a.label}
              </DashButton>
            )}
          </p>
        );
      })}
    </section>
  );
}
