// The window's layout class, decided in this one place: `compact` below the compact width token
// (a phone, or a narrow desktop window), `regular` otherwise. It is mirrored into
// `<html data-layout>`, and every compact style keys off that attribute (styles/compact.css), so a
// regular window never matches one. React reads it through `useCompact`.

import { useSyncExternalStore } from "react";
import { layout as tokens } from "../styles/tokens.generated";

export type LayoutClass = "compact" | "regular";

/** Below this width the window lays out as a phone. */
export const COMPACT_MAX_WIDTH = tokens.compactMaxWidth;
export const COMPACT_QUERY = `(max-width: ${COMPACT_MAX_WIDTH - 0.02}px)`;

const media = typeof window === "undefined" || !window.matchMedia ? null : window.matchMedia(COMPACT_QUERY);
const listeners = new Set<() => void>();

export const layoutClass = (): LayoutClass => (media?.matches ? "compact" : "regular");

function mirror() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (layoutClass() === "compact") root.dataset.layout = "compact";
  else delete root.dataset.layout;
}

media?.addEventListener("change", () => {
  mirror();
  for (const l of listeners) l();
});

/** Sets `<html data-layout>` before the first render, so no frame draws the other layout. */
export function installLayoutClass() {
  mirror();
}

export function subscribeLayout(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export function useCompact(): boolean {
  return useSyncExternalStore(subscribeLayout, () => layoutClass() === "compact", () => false);
}

/** The on-screen keyboard's height as `--keyboard-inset` on <html> (0 when closed), from the visual
 * viewport: the compact shell shrinks by it, so a pinned action and the focused field stay above the
 * keyboard on iOS too, whose web view lays out under it. A field that gains focus scrolls into view
 * once the keyboard has opened. The app's own amount keypad (components/AmountInput.tsx) is a
 * keyboard too: its height adds in through `setKeypadInset`, so the shell makes room for it the
 * same way. */
let systemInset = 0;
let keypadInset = 0;
let keypadOwner: object | null = null;
let applyInset: (() => void) | null = null;

/** The keypad `owner` shows is `px` tall; the last one shown owns the inset. */
export function setKeypadInset(owner: object, px: number) {
  keypadOwner = owner;
  keypadInset = Math.max(0, Math.round(px));
  applyInset?.();
}

/** `owner`'s keypad closed: the inset goes, unless another keypad has taken it since. */
export function clearKeypadInset(owner: object) {
  if (keypadOwner !== owner) return;
  keypadOwner = null;
  keypadInset = 0;
  applyInset?.();
}

/** A field the system keyboard comes up for. */
function raisesKeyboard(target: EventTarget | null): target is HTMLElement {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLTextAreaElement) return !target.readOnly && !target.disabled;
  if (target instanceof HTMLInputElement) {
    const kinds = ["checkbox", "radio", "button", "submit", "reset", "range", "file", "color", "image", "hidden"];
    return !kinds.includes(target.type) && target.inputMode !== "none" && !target.readOnly && !target.disabled;
  }
  return target.isContentEditable;
}

/** iOS lays its web view out under the keyboard and tells the visual viewport only as the keyboard finishes rising:
 * a field near a sheet's foot stays under it for that time. On iOS the app's shell (not the fixture's pretend phone,
 * unless `?keyboardGuess=1`) makes room for the keyboard's last height, or an estimate, as such a field gains focus;
 * the real height replaces it, and the guess goes if no keyboard comes. */
const GUESS_MS = 1500;
function guessesKeyboard(win: Window): boolean {
  const search = win.location?.search ?? "";
  return win.document.documentElement.dataset.os === "ios" && (!search.includes("device=") || search.includes("keyboardGuess=1"));
}

export function installKeyboardInset(win: Window = window) {
  const viewport = win.visualViewport;
  const root = win.document.documentElement;
  let inset = 0;
  let lastKeyboard = 0;
  let guessUntil = 0;
  let dropGuess: ReturnType<typeof setTimeout> | null = null;
  applyInset = () => {
    const value = systemInset + keypadInset;
    if (value === inset) return;
    inset = value;
    if (value) root.style.setProperty("--keyboard-inset", `${value}px`);
    else root.style.removeProperty("--keyboard-inset");
    if (value) revealFocus(win.document);
  };
  if (!viewport) return;
  const update = () => {
    // Under 80 px is a browser bar or rounding, not a keyboard.
    const next = Math.max(0, Math.round(win.innerHeight - viewport.height - viewport.offsetTop));
    // A pinch zoom shrinks the visual viewport too: only an unzoomed one has a keyboard under it.
    const real = next > 80 && Math.abs(viewport.scale - 1) < 0.01 && layoutClass() === "compact" ? next : 0;
    if (real) {
      lastKeyboard = real;
      guessUntil = 0;
    }
    // While a guess waits for the keyboard, a viewport event before it rises does not drop the guess.
    if (real || Date.now() >= guessUntil) systemInset = real;
    applyInset?.();
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  // Android's keyboard shrinks the window instead: the focused field comes back into view.
  let height = win.innerHeight;
  win.addEventListener("resize", () => {
    const shrank = win.innerHeight < height;
    height = win.innerHeight;
    if (shrank) win.requestAnimationFrame(() => revealFocus(win.document));
  });
  win.document.addEventListener("focusin", (event) => {
    plainSearch(event.target);
    if (inset) win.requestAnimationFrame(() => revealFocus(win.document));
    // The guess is for the system keyboard: the app's keypad (its own inset) closes as the text field takes focus.
    if (systemInset === 0 && layoutClass() === "compact" && raisesKeyboard(event.target) && guessesKeyboard(win)) {
      systemInset = lastKeyboard || (win.innerHeight >= 700 ? 336 : 260);
      guessUntil = Date.now() + GUESS_MS;
      applyInset?.();
      if (dropGuess) clearTimeout(dropGuess);
      dropGuess = setTimeout(() => {
        if (guessUntil && Date.now() >= guessUntil) {
          guessUntil = 0;
          systemInset = 0;
          applyInset?.();
        }
      }, GUESS_MS);
    }
  });
  // Focus that leaves for no text field takes a guess with it (a keyboard that came is measured instead).
  win.document.addEventListener("focusout", (event) => {
    if (!guessUntil || raisesKeyboard(event.relatedTarget)) return;
    guessUntil = 0;
    systemInset = 0;
    applyInset?.();
  });
}

function revealFocus(doc: Document) {
  if (layoutClass() !== "compact") return;
  const el = doc.activeElement;
  if (!(el instanceof HTMLElement) || !el.matches("input, textarea, select, [contenteditable]")) return;
  // An amount row on the app's keypad sits where its sheet put it: scrolled only when hidden (past what is pinned
  // over the scroller's foot, its scroll-padding), so the fields above it stay; measured once the sheet has taken
  // the inset.
  const row = el.getAttribute("inputmode") === "none" ? el.closest(".ph-amount-row") : null;
  if (!row) {
    el.scrollIntoView({ block: "center", behavior: "auto" });
    return;
  }
  doc.defaultView?.requestAnimationFrame(() => {
    if (doc.activeElement === el) row.scrollIntoView({ block: "nearest", behavior: "auto" });
  });
}

/** On a phone a search field takes addresses, ids and usernames: unless the field says otherwise, the
 * keyboard does not capitalise, correct or spell-check them (iOS's would turn "yQ8V" into "YQ8V"). */
export function plainSearch(target: EventTarget | null) {
  if (layoutClass() !== "compact" || typeof HTMLInputElement === "undefined" || !(target instanceof HTMLInputElement) || target.type !== "search") return;
  if (!target.hasAttribute("autocapitalize")) target.setAttribute("autocapitalize", "off");
  if (!target.hasAttribute("autocorrect")) target.setAttribute("autocorrect", "off");
  if (!target.hasAttribute("spellcheck")) target.spellcheck = false;
}


/** On a phone, Return on a one-line field ends its typing: the field's own Return runs (save, search, submit), then
 * it lets go of the focus and the keyboard goes down. iOS has no Done bar above its keyboard here, so nothing else
 * closes it. Not a field whose key moves on or sends ("next", "send"), nor a keypad's field (no system keyboard), nor the
 * Return that ends an IME composition (WebKit sends it as keyCode 229 after compositionend). */
const KEEPS_FOCUS = ["next", "previous", "send"];
export function installReturnCloses(win: Window = window) {
  const root = win.document.documentElement;
  win.document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || (root.dataset.os !== "ios" && root.dataset.os !== "android")) return;
    const field = e.target;
    if (typeof HTMLInputElement === "undefined" || !(field instanceof HTMLInputElement) || !raisesKeyboard(field)) return;
    if (KEEPS_FOCUS.includes(field.enterKeyHint)) return;
    win.setTimeout(() => {
      if (win.document.activeElement === field) field.blur();
    });
  });
}

/** How the user last acted, as `<html data-input>`: `keyboard` after Tab or an arrow key (keys that move focus), `touch`
 * after a tap or a click. The compact layout draws focus rings for the keyboard only. */
export function installInputModality(win: Window = window) {
  const root = win.document.documentElement;
  const set = (mode: "keyboard" | "touch") => {
    if (root.dataset.input !== mode) root.dataset.input = mode;
  };
  win.addEventListener("keydown", (e) => {
    if (e.key === "Tab" || e.key?.startsWith("Arrow")) set("keyboard");
  }, true);
  win.addEventListener("pointerdown", () => set("touch"), true);
}
