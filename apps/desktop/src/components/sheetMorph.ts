// A phone's sheet that opens in another's place (`Sheet`'s `takesPlaceOf`: Send's result after its review)
// starts where that one was, its top edge, and travels to its own height, its bottom and actions still; what it
// shows fades in. The sheet it replaces is gone in the same frame, as it always was: no copy of it is kept.
// Only a sheet that opens as the other closes takes its place; any other sheet that opens, a lock or leaving
// the app drops the place, and ends a sheet's travel at its own height (`giveWay`).

/** How long a closed sheet's place waits for the sheet that opens in it (they swap in one commit). */
export const PLACE_MS = 100;
export const MORPH_MS = 200;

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
function guardPresses(panel: HTMLElement): { travelled: () => void; end: () => void } {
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
  panel.addEventListener("keydown", noKey, true);
  panel.addEventListener("keyup", noKey, true);
  panel.addEventListener("pointerdown", down, true);
  panel.addEventListener("click", click, true);
  doc.addEventListener("pointerup", up, true);
  doc.addEventListener("pointercancel", up, true);
  // From its first painted frame: a frame callback runs before its frame is drawn, so the next one's runs after.
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() =>
      later(() => {
        timeUp = true;
        arm();
      }, MORPH_MS),
    );
  });
  return {
    travelled: () => {
      travelled = true;
      arm();
    },
    end: () => {
      cancelAnimationFrame(frame);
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
  const to = box.height;
  const easing = getComputedStyle(panel).getPropertyValue("--compact-ease").trim() || "ease-out";
  const timing: KeyframeAnimationOptions = { duration: MORPH_MS, easing };
  // A sheet at the screen's height scrolls: what is below its fold stays there as it travels.
  const body = panel.querySelector<HTMLElement>(":scope > .sheet-body");
  const below = body ? belowFold(body) : 0;
  if (body && below > 0.5) body.style.setProperty("--morph-below", `${below}px`);
  panel.dataset.morph = from > to ? "shrink" : "grow";
  const guard = guardPresses(panel);
  const shown = [...panel.querySelectorAll<HTMLElement>(":scope > .sheet-header .sheet-title, :scope > .sheet-body")];
  const parts = [panel.animate([{ height: `${from}px` }, { height: `${to}px` }], timing), ...shown.map((el) => el.animate([{ opacity: 0 }, { opacity: 1 }], timing))];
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
    guard.travelled();
  };
  const end = () => {
    running.delete(end);
    travelEnds();
    guard.end();
  };
  parts[0].addEventListener("finish", travelEnds);
  parts[0].addEventListener("cancel", travelEnds);
  // Counted, as the guard is, from its first painted frame: a slow first frame is no stalled travel.
  let painted = requestAnimationFrame(() => {
    painted = requestAnimationFrame(() => (late = setTimeout(overdue, MORPH_MS + 100)));
  });
  running.add(end);
  sized.observe(scrim);
  return end;
}

/** How far what `body` scrolls reaches below its fold, to the fraction of a pixel. */
function belowFold(body: HTMLElement): number {
  const end = Math.max(...[...body.children].map((el) => el.getBoundingClientRect().bottom));
  return Number.isFinite(end) ? end + parseFloat(getComputedStyle(body).paddingBottom) - body.getBoundingClientRect().bottom : 0;
}
