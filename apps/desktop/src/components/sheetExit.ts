// A phone's sheet slides back down as it closes and its dimming fades, however it was closed (×, Done, the
// scrim, back or Escape, the flow's own close). The sheet's nodes still go at once, so focus, taps and
// assistive tech are back on the page in the same frame as before; an inert, hidden copy plays the exit and
// is removed when it ends. A sheet that opens meanwhile takes over at once: the copies give way.

import { ui } from "../app/ui";

export const EXIT_MS = 200;

/** A sheet that holds any of these leaves no copy and closes in one frame: a copy would draw what it holds
 * after the sheet is gone, past the capture protection that goes with it, and keep a second copy in the
 * document. A secret view is known first by `useSecretScreen` (a phrase shown, keys, an import, a reset);
 * these catch one that is not:
 * - `input[type="password"]`: a passphrase or private key being typed;
 * - `.pin-keys`, `.pin-dots`: the PIN pad (components/PinPad.tsx) and its entered digits;
 * - `.phrase-grid`, `.phrase-input`: a recovery phrase shown or typed (components/phrase.tsx);
 * - `video`: a live camera, which a copy would show blank. */
export const NO_COPY = 'input[type="password"], .pin-keys, .pin-dots, .phrase-grid, .phrase-input, video';

/** What the copy's backdrop keeps of the scrim: it drops the scrim's class, so the rules for an open
 * sheet (the toasts' banner) and a lookup of `.sheet-scrim` do not match it. */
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

/** What would let the copy be taken for an open sheet or its opener: ids (a new sheet's own would
 * repeat them), the modal mark, transaction names and form names. Test ids and roles stay: the
 * stylesheets select by them. */
const NAMES = ["id", "aria-modal", "data-txid", "name", "for", "data-autofocus"];

const leaving = new Set<HTMLElement>();

/** Leaves an inert copy of the sheet in `scrim` in its place, sliding out; the sheet's own nodes are
 * removed as usual. Returns the copy, or `null` when the sheet just goes (a secret view open or `NO_COPY`
 * in it, reduced motion, out of the document). */
export function leaveBehind(scrim: HTMLElement): HTMLElement | null {
  const parent = scrim.parentNode;
  const panel = scrim.firstElementChild as HTMLElement | null;
  if (!parent || !panel || !scrim.isConnected || ui.get().secrets > 0 || scrim.querySelector(NO_COPY)) return null;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const copy = scrim.cloneNode(true) as HTMLElement;
  const shown = getComputedStyle(scrim);
  copy.removeAttribute("style");
  copy.className = "sheet-leaving";
  for (const p of SCRIM_STYLE) copy.style.setProperty(p, shown.getPropertyValue(p));
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  // Below the keypad's place, which goes with the sheet: the copy slides that much further.
  copy.style.setProperty("--sheet-leave-by", shown.getPropertyValue("bottom"));
  const sheet = copy.firstElementChild as HTMLElement;
  sheet.style.animation = "";
  sheet.style.transition = "";
  // Closed while still sliding in (or dragged): it leaves from where it is.
  const at = getComputedStyle(panel).transform;
  sheet.style.transform = at === "none" ? "" : at;
  sheet.style.width = `${panel.offsetWidth}px`;
  sheet.style.height = `${panel.offsetHeight}px`;
  const from = [panel, ...panel.querySelectorAll("*")];
  const to = [sheet, ...sheet.querySelectorAll("*")];
  for (const el of [copy, ...to]) for (const name of NAMES) el.removeAttribute(name);
  sheet.removeAttribute("role");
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
