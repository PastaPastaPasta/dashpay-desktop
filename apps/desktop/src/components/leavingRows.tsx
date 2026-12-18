// Rows the user removed leave by collapsing on a phone: the row fades as its height (and the gap after it)
// goes to nothing over 200 ms, the rows below moving up with it. Only a removal the user asked for does
// this: the surface marks the row as its removal starts (`markRemoved`) and unmarks it if the removal fails,
// so a row that goes while marked (its removal went through, and the list re-read) collapses, and one that
// goes for any other reason (a refresh, a sync, another device) goes in one frame, as before.
//
// The row stays mounted in its place for its exit (`useClosing`): inert and hidden from assistive tech from
// its first closing frame, ended at once by lock, leaving the app and a sheet opening (`giveWay`), and not
// started under reduced motion, while a secret view is up, or while a page change slides.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useCompact } from "../app/layout";
import { useClosing } from "./sheetExit";

/** How long a mark waits for its row to leave: a removal's re-read lands well within it. */
const MARK_MS = 10_000;

const marks = new Map<string, number>();
const id = (list: string, key: string) => `${list}\u0000${key}`;

/** The user asked to remove `key` from `list`: should it leave the list while marked, it collapses. */
export function markRemoved(list: string, key: string): void {
  marks.set(id(list, key), Date.now() + MARK_MS);
}

/** The removal of `key` did not go through: the row stays as it is, and a later leaving is not the user's. */
export function unmarkRemoved(list: string, key: string): void {
  marks.delete(id(list, key));
}

/** Whether `key` is marked as removed from `list`. */
export function isMarkedRemoved(list: string, key: string): boolean {
  const until = marks.get(id(list, key));
  if (until === undefined) return false;
  if (until >= Date.now()) return true;
  marks.delete(id(list, key));
  return false;
}

export interface Shown<T> {
  row: T;
  key: string;
  /** Gone from the data, the user's removal: it collapses, then goes. */
  leaving: boolean;
}

interface Kept<T> {
  row: T;
  key: string;
  /** The row it stood before when it went, or `null` at the end. */
  before: string | null;
}

/** `rows` as shown: each row the user removed stays in its place, `leaving`, until its collapse ends (`done`).
 * `removed` says whether a row that is gone was the user's removal (default: marked in `list`). */
export function useLeavingRows<T>(
  list: string,
  rows: readonly T[],
  keyOf: (row: T) => string,
  removed: (row: T, key: string) => boolean = (_, key) => isMarkedRemoved(list, key),
): { shown: Shown<T>[]; done: (key: string) => void } {
  const compact = useCompact();
  // The rows as last drawn: a row that is gone now leaves from there, as it was.
  const last = useRef(rows);
  useEffect(() => {
    last.current = rows;
  });
  const keys = rows.map(keyOf);
  const sig = keys.join("\u0001");
  const [seen, setSeen] = useState<{ sig: string; kept: Kept<T>[] }>({ sig, kept: [] });
  if (seen.sig !== sig) {
    const now = new Set(keys);
    const kept = seen.kept.filter((k) => !now.has(k.key));
    if (compact) {
      const before = last.current.map(keyOf);
      last.current.forEach((row, i) => {
        const key = before[i];
        if (now.has(key) || kept.some((k) => k.key === key) || !removed(row, key)) return;
        kept.push({ row, key, before: before.slice(i + 1).find((k) => now.has(k)) ?? null });
      });
    }
    setSeen({ sig, kept });
  }
  const shown: Shown<T>[] = rows.map((row, i) => ({ row, key: keys[i], leaving: false }));
  // Later ones first: a row that went before another still leaving stands before it.
  for (const k of [...seen.kept].reverse()) {
    const at = k.before === null ? -1 : shown.findIndex((s) => s.key === k.before);
    shown.splice(at < 0 ? shown.length : at, 0, { row: k.row, key: k.key, leaving: true });
  }
  const done = (key: string) => {
    unmarkRemoved(list, key);
    setSeen((s) => {
      const gone = s.kept.find((k) => k.key === key);
      if (!gone) return s;
      return { ...s, kept: s.kept.filter((k) => k !== gone).map((k) => (k.before === key ? { ...k, before: gone.before } : k)) };
    });
  };
  return { shown, done };
}

/** What a row's root element takes to leave: its ref, the closing mark and inertness. */
export interface LeavingProps {
  ref: Ref<HTMLElement & HTMLLIElement & HTMLDivElement>;
  "data-leaving"?: true;
  inert?: boolean;
  "aria-hidden"?: true;
  onAnimationEnd?: (e: React.AnimationEvent) => void;
}

/** One row of `useLeavingRows`: while `leaving` it is drawn collapsing (`children` gets the props for its root
 * element), and once its exit ends (or none plays) it is gone and `onGone` runs. */
export function Leaving({ leaving, onGone, children }: { leaving: boolean; onGone: () => void; children: (props: LeavingProps) => ReactNode }) {
  const compact = useCompact();
  const ref = useRef<HTMLElement & HTMLLIElement & HTMLDivElement>(null);
  const exit = useClosing(!leaving, compact);
  const gone = leaving && !exit.shown;
  useEffect(() => {
    if (gone) onGone();
  }, [gone]);
  // Its height as it was; and how far what follows it moves once it is truly gone, beyond the collapse itself: a
  // gap, or a margin kept between siblings, goes with it, so the collapse takes that up too and nothing jumps at
  // its end. It is no longer one of the list's rows: focus leaves it (as it would leave a row that went), and
  // nothing finds it by its test ids.
  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent || !exit.closing) return;
    if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    for (const named of [el, ...el.querySelectorAll("[data-testid]")]) named.removeAttribute("data-testid");
    const height = el.getBoundingClientRect().height;
    const next = el.nextElementSibling;
    const edge = () => (next ? next.getBoundingClientRect().top : parent.getBoundingClientRect().bottom);
    const style = el.getAttribute("style");
    // As the collapse ends (its animation, which outranks these, off for the measure).
    Object.assign(el.style, { animation: "none", boxSizing: "border-box", height: "0", minHeight: "0", paddingBlock: "0", borderBlockWidth: "0", marginBlock: "0", overflow: "hidden" });
    const collapsed = edge();
    parent.removeChild(el);
    const gone = edge();
    parent.insertBefore(el, next);
    if (style === null) el.removeAttribute("style");
    else el.setAttribute("style", style);
    el.style.setProperty("--leave-height", `${height}px`);
    el.style.setProperty("--leave-gap", `${collapsed - gone}px`);
  }, [exit.closing]);
  if (gone) return null;
  if (!exit.closing) return children({ ref });
  return children({
    ref,
    "data-leaving": true,
    inert: true,
    "aria-hidden": true,
    onAnimationEnd: (e) => e.target === e.currentTarget && exit.end(),
  });
}
