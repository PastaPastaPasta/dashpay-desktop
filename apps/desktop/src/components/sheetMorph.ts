// A phone's sheet that opens in another's place (`Sheet`'s `takesPlaceOf`: Send's result after its review)
// starts where that one was, its top edge, and travels to its own height, its bottom and actions still; what it
// shows fades in. The sheet it replaces is gone in the same frame, as it always was: no copy of it is kept.
// Only a sheet that opens as the other closes takes its place; any other sheet that opens, a lock or leaving
// the app drops the place, and ends a sheet's travel at its own height (`giveWay`).
// A sheet whose step changes in place (`Sheet`'s `stepKey`: a payment's confirm, its progress, its outcome) travels
// the same way from the height its last step was painted at (`stepTravels`), its body fading in; nothing of the step
// that left is kept either.

/** How long a closed sheet's place waits for the sheet that opens in it (they swap in one commit). */
export const PLACE_MS = 100;
export const MORPH_MS = 200;
/** How long a step that swapped in place keeps the height before it before travelling (`stepTravels`): a step that
 * lasts less (a payment's Sending that answers at once) is travelled through, not to. */
export const STEP_HOLD_MS = 100;

let left: { testId: string; top: number; timer: ReturnType<typeof setTimeout> } | null = null;
const running = new Set<() => void>();

/** A phone's sheet closed: where its top edge was, for a sheet that opens in its place now. */
export function leavePlace(testId: string, panel: HTMLElement) {
  dropPlace();
  if (!panel.isConnected) return;
  const top = panel.getBoundingClientRect().top;
  const timer = setTimeout(dropPlace, PLACE_MS);
  left = { testId, top, timer };
}

/** The top edge of the sheet that just closed, if it is one of `of`; it is taken, so no later sheet has it. */
export function takePlace(of: string | readonly string[]): number | null {
  const at = left;
  const ids: readonly string[] = typeof of === "string" ? [of] : of;
  dropPlace();
  return at && ids.includes(at.testId) ? at.top : null;
}

export function dropPlace() {
  if (left) clearTimeout(left.timer);
  left = null;
}

/** Lock, leaving the app, or another sheet: every travel ends at once at its sheet's own height, and its guard
 * on presses with it. */
export function endMorphs() {
  for (const end of [...running]) end();
}

/** How long after a pointer lifts its click may still come (a touch's click follows its lift). */
const CLICK_MS = 300;
/** How long past the guard a pointer that went down under it and never lifted (its lift lost) keeps its click
 * dropped. */
const HELD_MS = 1_000;

/** While a sheet that took another's place is new, nothing in it takes a press: its buttons sit where the closed
 * sheet's were, so a second tap aimed at that one lands on nothing (compact.css, `data-unarmed`), and Enter or
 * Space on its focused button presses nothing; Escape still closes it. The guard holds until its travel has
 * ended (`travelled`) and 200 ms have passed since its first painted frame, however the travel ended. A pointer
 * that went down while it held presses nothing when it lifts, even after (its click is dropped), until a second
 * past the guard. `end`: the sheet goes. */
function guardPresses(panel: HTMLElement): { travelled: () => void; again: () => void; end: () => void } {
  const doc = panel.ownerDocument;
  let travelled = false;
  let timeUp = false;
  let armed = false;
  /** Pointers that went down while it held, and whether each has lifted. */
  const pressed = new Map<number, boolean>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (run: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.delete(t);
      run();
    }, ms);
    timers.add(t);
  };
  const noKey = (e: KeyboardEvent) => {
    if (armed || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const down = (e: PointerEvent) => {
    if (!armed) return void pressed.set(e.pointerId, false);
    // A press after the guard: what lifted before it made its click by now, or makes none (a drag, a lift off it).
    for (const [id, lifted] of pressed) if (lifted) pressed.delete(id);
    settle();
  };
  const forget = (id: number) => {
    pressed.delete(id);
    settle();
  };
  const up = (e: PointerEvent) => {
    if (!pressed.has(e.pointerId)) return;
    if (e.type === "pointercancel") return forget(e.pointerId);
    pressed.set(e.pointerId, true);
    later(() => forget(e.pointerId), CLICK_MS);
  };
  const click = (e: MouseEvent) => {
    if (pressed.size === 0) return;
    e.preventDefault();
    e.stopPropagation();
    for (const [id, lifted] of pressed) if (lifted) pressed.delete(id);
    settle();
  };
  const listen = () => {
    panel.addEventListener("keydown", noKey, true);
    panel.addEventListener("keyup", noKey, true);
    panel.addEventListener("pointerdown", down, true);
    panel.addEventListener("click", click, true);
    doc.addEventListener("pointerup", up, true);
    doc.addEventListener("pointercancel", up, true);
  };
  const stop = () => {
    panel.removeEventListener("keydown", noKey, true);
    panel.removeEventListener("keyup", noKey, true);
    panel.removeEventListener("pointerdown", down, true);
    panel.removeEventListener("click", click, true);
    doc.removeEventListener("pointerup", up, true);
    doc.removeEventListener("pointercancel", up, true);
  };
  // Once armed, it listens only while a pointer that went down before is still to lift.
  const settle = () => {
    if (armed && pressed.size === 0) stop();
  };
  const arm = () => {
    if (!travelled || !timeUp || armed) return;
    armed = true;
    delete panel.dataset.unarmed;
    for (const [id, lifted] of pressed) if (!lifted) later(() => forget(id), HELD_MS);
    settle();
  };
  panel.dataset.unarmed = "";
  listen();
  // From its first painted frame: a frame callback runs before its frame is drawn, so the next one's runs after.
  let frame = 0;
  let clock: ReturnType<typeof setTimeout> | undefined;
  const count = () => {
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        clock = setTimeout(() => {
          timeUp = true;
          arm();
        }, MORPH_MS);
      });
    });
  };
  count();
  return {
    travelled: () => {
      travelled = true;
      arm();
    },
    // A new step: it holds again, its 200 ms counted from that step's first painted frame; a pointer still down from
    // before keeps its click dropped.
    again: () => {
      cancelAnimationFrame(frame);
      clearTimeout(clock);
      travelled = false;
      timeUp = false;
      if (armed) {
        armed = false;
        panel.dataset.unarmed = "";
        stop();
        listen();
      }
      count();
    },
    end: () => {
      cancelAnimationFrame(frame);
      clearTimeout(clock);
      for (const t of timers) clearTimeout(t);
      timers.clear();
      pressed.clear();
      armed = true;
      delete panel.dataset.unarmed;
      stop();
    },
  };
}

/** Opens `panel` in the place whose top edge was at `top` (`takePlace`): no slide in from the bottom, no dimming
 * fading in. It travels from that height to its own in 200 ms with the sheet's easing, read once now, as its
 * title and body fade in; at once under reduced motion, as a slide-in is. Meanwhile it takes no press
 * (`guardPresses`). A change of the screen's height under it (the keyboard, a turn) ends the travel there; so
 * does its animation's end, however it ends, and a moment past its length from its first painted frame. Returns
 * what ends it all, for when the sheet goes. */
export function morphInto(panel: HTMLElement, top: number): (() => void) | undefined {
  const scrim = panel.parentElement;
  if (!scrim) return;
  scrim.dataset.takingPlace = "";
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const box = panel.getBoundingClientRect();
  const from = Math.max(0, Math.min(box.bottom - top, scrim.clientHeight));
  const guard = guardPresses(panel);
  const travelEnds = travel(panel, scrim, from, box.height, [...panel.querySelectorAll<HTMLElement>(":scope > .sheet-header .sheet-title, :scope > .sheet-body")], guard.travelled);
  const end = () => {
    running.delete(end);
    travelEnds();
    guard.end();
  };
  running.add(end);
  return end;
}

/** `panel` in `scrim` travels from `from` px tall to `to`, its own height, in 200 ms with the sheet's easing, as
 * `shown` fades in (morphInto). A change of the screen's height under it (the keyboard, a turn) ends the travel
 * there; so does its animation's end, however it ends, and a moment past its length from its first painted frame.
 * Then `travelled`. Returns what ends it at once. */
function travel(panel: HTMLElement, scrim: HTMLElement, from: number, to: number, shown: readonly HTMLElement[], travelled: () => void, hold?: { ms: number; easing: string }): (() => void) & { left: () => number } {
  const easing = hold?.easing ?? (getComputedStyle(panel).getPropertyValue("--compact-ease").trim() || "ease-out");
  const timing: KeyframeAnimationOptions = { duration: MORPH_MS, easing };
  // A sheet at the screen's height scrolls: what is below its fold stays there as it travels.
  const body = panel.querySelector<HTMLElement>(":scope > .sheet-body");
  const below = body ? belowFold(body) : 0;
  if (body && below > 0.5) body.style.setProperty("--morph-below", `${below}px`);
  panel.dataset.morph = from > to ? "shrink" : "grow";
  const parts = [
    panel.animate([{ height: `${from}px` }, { height: `${to}px` }], hold ? { ...timing, delay: hold.ms, fill: "backwards" } : timing),
    ...shown.map((el) => el.animate([{ opacity: 0 }, { opacity: 1 }], hold ? { duration: MORPH_MS, easing: "ease-out" } : timing)),
  ];
  // The screen's height at the swap: a change from it, even in the first frame, ends the travel.
  const height = scrim.clientHeight;
  const sized = new ResizeObserver(() => {
    if (Math.abs(scrim.clientHeight - height) > 0.5) travelEnds();
  });
  let ended = false;
  let late: ReturnType<typeof setTimeout> | undefined;
  // A travel held on purpose (paused, as a test does) waits; one that never started or stalled ends.
  const overdue = () => {
    if (parts[0].playState === "paused") late = setTimeout(overdue, MORPH_MS);
    else travelEnds();
  };
  const travelEnds = () => {
    if (ended) return;
    ended = true;
    cancelAnimationFrame(painted);
    clearTimeout(late);
    sized.disconnect();
    delete panel.dataset.morph;
    body?.style.removeProperty("--morph-below");
    for (const part of parts) part.cancel();
    travelled();
  };
  parts[0].addEventListener("finish", travelEnds);
  parts[0].addEventListener("cancel", travelEnds);
  // Counted, as the guard is, from its first painted frame: a slow first frame is no stalled travel.
  let painted = requestAnimationFrame(() => {
    painted = requestAnimationFrame(() => (late = setTimeout(overdue, (hold?.ms ?? 0) + MORPH_MS + 100)));
  });
  sized.observe(scrim);
  return Object.assign(travelEnds, { left: () => Math.max(0, (hold?.ms ?? 0) - Number(parts[0].currentTime ?? 0)) });
}

/** A phone's sheet whose step changes in place (`Sheet`'s `stepKey`). At each change (`step`, given the height the
 * sheet was last painted at) it keeps that height for a moment (STEP_HOLD_MS), then travels to its new one, its
 * actions still at its foot, as the new step fades in. A change while it holds or travels goes on from where the
 * sheet is to the newest step's height, never past it: a step that lasts less than the hold is travelled through. The
 * credential step in it (a passphrase field) never fades and is never copied. Its controls take no press for 200 ms
 * from each step's first painted frame (`guardPresses`, held again by a step that follows), under reduced motion too,
 * which does not travel; its actions never move, so the guard does not wait for the travel. A lock, leaving the app,
 * another sheet or the screen's height changing ends the travel at the sheet's real height; `end`, the sheet going,
 * ends it all. */
export function stepTravels(panel: HTMLElement): { step: (painted: number) => void; end: () => void } {
  let guard: ReturnType<typeof guardPresses> | null = null;
  let travelEnds: ReturnType<typeof travel> | null = null;
  const end = () => {
    running.delete(end);
    travelEnds?.();
    travelEnds = null;
    guard?.end();
    guard = null;
  };
  return {
    step: (painted) => {
      const scrim = panel.parentElement;
      if (!scrim || !panel.isConnected) return;
      // Still holding or travelling: from the height it is at now, read before that travel lets go of it, and what
      // is left of its hold.
      const from = Math.max(0, Math.min(travelEnds ? panel.getBoundingClientRect().height : painted, scrim.clientHeight));
      const left = travelEnds ? travelEnds.left() : STEP_HOLD_MS;
      travelEnds?.();
      travelEnds = null;
      if (guard) guard.again();
      else guard = guardPresses(panel);
      guard.travelled();
      running.add(end);
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const to = panel.getBoundingClientRect().height;
      if (Math.abs(to - from) < 0.5) return;
      const shown = [...panel.querySelectorAll<HTMLElement>(":scope > .sheet-body > :not(.sheet-credential)")];
      panel.dataset.stepTravel = "";
      const ends = travel(panel, scrim, from, to, shown, () => {
        delete panel.dataset.stepTravel;
        if (travelEnds === ends) travelEnds = null;
      }, { ms: left, easing: "ease-in-out" });
      travelEnds = ends;
    },
    end,
  };
}

/** How far what `body` scrolls reaches below its fold, to the fraction of a pixel. */
function belowFold(body: HTMLElement): number {
  const end = Math.max(...[...body.children].map((el) => el.getBoundingClientRect().bottom));
  return Number.isFinite(end) ? end + parseFloat(getComputedStyle(body).paddingBottom) - body.getBoundingClientRect().bottom : 0;
}
