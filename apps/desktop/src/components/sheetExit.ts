// A phone's sheet slides back down as it closes and its dimming fades, however it was closed (×, Done, the
// scrim, back or Escape, the flow's own close). The sheet's nodes still go at once, so focus, taps and
// assistive tech are back on the page in the same frame as before; an inert, unnamed copy plays the exit and
// is removed when it ends. A sheet that opens meanwhile takes over at once: the copies give way.

export const EXIT_MS = 200;

/** What the copy's backdrop keeps of the scrim: it drops the scrim's class, so nothing that looks for an
 * open sheet (the toasts' banner, a test) finds it. */
const SCRIM_STYLE = [
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "z-index",
  "display",
  "box-sizing",
  "grid-template-rows",
  "grid-template-columns",
  "align-items",
  "justify-items",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "background-color",
] as const;

/** Names and hooks that would let the copy be found as the sheet: by id, test id, role, label or opener. */
const NAMES = ["id", "data-testid", "data-txid", "role", "aria-modal", "aria-label", "aria-labelledby", "aria-describedby", "aria-live", "for", "name", "tabindex", "data-autofocus", "data-result-action"];

const leaving = new Set<HTMLElement>();

/** Leaves an inert copy of the sheet in `scrim` in its place, sliding out; the sheet's own nodes are
 * removed as usual. Returns the copy, or `null` when the sheet just goes (reduced motion, out of the
 * document). */
export function leaveBehind(scrim: HTMLElement): HTMLElement | null {
  const parent = scrim.parentNode;
  const panel = scrim.firstElementChild as HTMLElement | null;
  if (!parent || !panel || !scrim.isConnected || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const copy = scrim.cloneNode(true) as HTMLElement;
  const shown = getComputedStyle(scrim);
  copy.removeAttribute("style");
  copy.className = "sheet-leaving";
  for (const p of SCRIM_STYLE) copy.style.setProperty(p, shown.getPropertyValue(p));
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  const sheet = copy.firstElementChild as HTMLElement;
  sheet.style.animation = "";
  sheet.style.transition = "";
  sheet.style.width = `${panel.offsetWidth}px`;
  sheet.style.height = `${panel.offsetHeight}px`;
  const from = [panel, ...panel.querySelectorAll("*")];
  const to = [sheet, ...sheet.querySelectorAll("*")];
  for (const el of [copy, ...to]) for (const name of NAMES) el.removeAttribute(name);
  parent.insertBefore(copy, scrim.nextSibling);
  // A copy taken out of nothing scrolled shows its top: put the scrolled parts back where they were.
  from.forEach((el, i) => {
    if (el.scrollTop > 0) to[i].scrollTop = el.scrollTop;
  });
  leaving.add(copy);
  const done = () => {
    leaving.delete(copy);
    copy.remove();
  };
  sheet.addEventListener("animationend", (e) => e.target === sheet && done());
  setTimeout(done, EXIT_MS + 100);
  return copy;
}

/** A sheet opened: the copies still leaving go at once, so two sheets never cross. */
export function giveWay() {
  for (const copy of leaving) copy.remove();
  leaving.clear();
}
