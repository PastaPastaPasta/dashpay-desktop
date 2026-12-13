// A move out of Shielded of several transitions (dw-engine `shielded_move`) that stopped part way with
// the rest still to run is pending: the wallet finishes it by itself, under a grant the vault issues
// with no credential for exactly what is left of the reviewed total, at most `MAX_TRIES` times a
// session. Where the vault would ask, Home's line offers Finish, which asks. A move that stopped for
// good says once what moved and what stays in Shielded.

import type { ShieldedMoveView } from "../api/generated/types";
import { Model } from "../onboarding/model";
import type { QuietFinish } from "../shielded/flow";
import type { ShieldedMoveOutcome } from "../api/generated/types";
import { MAX_TRIES, NEEDS_USER_RECHECK_MS, RETRY_MS } from "./pendingFinish";

export interface MoveFinishing {
  readonly quietBlocked: boolean;
  finishMove(id: string, remainingCredits: string, quiet: boolean): Promise<QuietFinish<ShieldedMoveOutcome>>;
}

/** A move Home names: `needsUser`, only the user's Finish runs the rest; `waiting`, nothing runs it while
 * a payment of unknown outcome lost its record (the engine refuses a finish then); `stopped`, it ended
 * part way. */
export interface MoveLine {
  id: string;
  kind: "needsUser" | "waiting" | "stopped";
  moved: string;
  left: string;
  remaining: string;
}

interface Entry {
  tries: number;
  lastTry: number;
  needsUser: boolean;
}

export class MoveFinisher extends Model {
  private readonly entries = new Map<string, Entry>();
  private readonly stopped = new Map<string, MoveLine>();
  private moves: readonly ShieldedMoveView[] = [];
  private unrecorded = false;
  private running: string | null = null;

  constructor(
    private readonly flow: MoveFinishing,
    private readonly now: () => number = Date.now,
  ) {
    super();
  }

  /** The lines Home shows. */
  get lines(): MoveLine[] {
    const open = this.moves
      .filter((m) => m.id !== null && m.state === "unfinished" && (this.unrecorded || this.entries.get(m.id)?.needsUser))
      .map((m): MoveLine => ({ id: m.id!, kind: this.unrecorded ? "waiting" : "needsUser", moved: m.movedCredits, left: String(BigInt(m.credits) - BigInt(m.movedCredits)), remaining: m.remainingCredits }));
    return [...open, ...this.stopped.values()];
  }

  /** A new read of the moves: an unfinished one is finished quietly when its turn comes. */
  update(moves: readonly ShieldedMoveView[] | null | undefined, ready: boolean, unrecorded = false) {
    this.moves = moves ?? [];
    this.unrecorded = unrecorded;
    this.changed();
    if (!ready || unrecorded || this.running !== null) return;
    for (const m of this.moves) {
      if (m.id === null || m.state !== "unfinished") continue;
      const e = this.entries.get(m.id) ?? { tries: 0, lastTry: 0, needsUser: false };
      const wait = e.needsUser ? NEEDS_USER_RECHECK_MS : RETRY_MS;
      if (e.tries >= MAX_TRIES || this.now() - e.lastTry < wait) continue;
      void this.run(m, e, true);
      return;
    }
  }

  /** The user's Finish of `id`: it asks. */
  async byUser(id: string) {
    const m = this.moves.find((x) => x.id === id);
    if (!m || this.unrecorded || this.running !== null) return;
    await this.run(m, this.entries.get(id) ?? { tries: 0, lastTry: 0, needsUser: true }, false);
  }

  /** The user has seen that `id` stopped part way. */
  seen(id: string) {
    if (this.stopped.delete(id)) this.changed();
  }

  private async run(m: ShieldedMoveView, e: Entry, quiet: boolean) {
    const id = m.id!;
    this.running = id;
    this.entries.set(id, { ...e, lastTry: this.now() });
    try {
      const got = await this.flow.finishMove(id, m.remainingCredits, quiet);
      const entry = this.entries.get(id)!;
      if (got.kind === "busy") return;
      if (got.kind === "needsUser") entry.needsUser = true;
      else if (got.kind === "refused") entry.tries += 1;
      else {
        entry.needsUser = false;
        const v = got.outcome.view;
        if (v.state === "stopped") this.stopped.set(id, { id, kind: "stopped", moved: v.movedCredits, left: String(BigInt(v.credits) - BigInt(v.movedCredits)), remaining: "0" });
        else if (v.state === "unfinished") entry.tries += 1;
      }
    } finally {
      this.running = null;
      this.changed();
    }
  }
}

const finishers = new Map<string, MoveFinisher>();

/** The wallet's finisher, kept while the app runs. */
export function moveFinisherFor(walletId: string, flow: MoveFinishing): MoveFinisher {
  let f = finishers.get(walletId);
  if (!f) {
    f = new MoveFinisher(flow);
    finishers.set(walletId, f);
  }
  return f;
}

/** Tests: forget every finisher. */
export function resetMoveFinishers() {
  finishers.clear();
}
