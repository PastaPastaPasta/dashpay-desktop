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

/** Lock, leaving the app, or another sheet: every travel ends at once at its sheet's own height. */
export function endMorphs() {
  for (const end of [...running]) end();
}

/** Opens `panel` in the place whose top edge was at `top` (`takePlace`): no slide in from the bottom, no dimming
 * fading in. It travels from that height to its own in 200 ms with the sheet's easing, read once now, as its
 * title and body fade in; at once under reduced motion. While it travels it takes no press, a tap or a key
 * (`data-morph`, compact.css): its buttons sit where the closed sheet's were, so a second tap aimed at that one
 * lands on nothing. A change of the screen's height under it (the keyboard, a turn) ends the travel there; so
 * does its animation's end, however it ends, and a moment past its length. Returns what ends it. */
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
  const shown = [...panel.querySelectorAll<HTMLElement>(":scope > .sheet-header .sheet-title, :scope > .sheet-body")];
  const parts = [panel.animate([{ height: `${from}px` }, { height: `${to}px` }], timing), ...shown.map((el) => el.animate([{ opacity: 0 }, { opacity: 1 }], timing))];
  let height: number | null = null;
  const sized = new ResizeObserver(() => {
    const now = scrim.clientHeight;
    if (height !== null && Math.abs(now - height) > 0.5) end();
    height = now;
  });
  // Enter or Space on its focused button presses nothing either; Escape still closes it.
  const noKeyPress = (e: KeyboardEvent) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
  };
  let ended = false;
  let late: ReturnType<typeof setTimeout>;
  // A travel held on purpose (paused, as a test does) waits; one that never started or stalled ends.
  const overdue = () => {
    if (parts[0].playState === "paused") late = setTimeout(overdue, MORPH_MS);
    else end();
  };
  const end = () => {
    if (ended) return;
    ended = true;
    running.delete(end);
    clearTimeout(late);
    sized.disconnect();
    panel.removeEventListener("keydown", noKeyPress, true);
    panel.removeEventListener("keyup", noKeyPress, true);
    delete panel.dataset.morph;
    body?.style.removeProperty("--morph-below");
    for (const part of parts) part.cancel();
  };
  parts[0].addEventListener("finish", end);
  parts[0].addEventListener("cancel", end);
  panel.addEventListener("keydown", noKeyPress, true);
  panel.addEventListener("keyup", noKeyPress, true);
  late = setTimeout(overdue, MORPH_MS + 100);
  running.add(end);
  sized.observe(scrim);
  return end;
}

/** How far what `body` scrolls reaches below its fold, to the fraction of a pixel. */
function belowFold(body: HTMLElement): number {
  const end = Math.max(...[...body.children].map((el) => el.getBoundingClientRect().bottom));
  return Number.isFinite(end) ? end + parseFloat(getComputedStyle(body).paddingBottom) - body.getBoundingClientRect().bottom : 0;
}
