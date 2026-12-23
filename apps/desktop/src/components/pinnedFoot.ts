import { useCallback, useLayoutEffect, useRef } from "react";
import { device } from "../app/device";
import { useCompact } from "../app/layout";
import { moreBelow } from "./sheet";

/** Keeps `foot`, the last part of a sheet's body (a passphrase and the actions), in view in a window, whatever the
 * sheet's length: what is above scrolls behind it (`.pinned-foot`). A sheet too long for the window opens at its end,
 * its last figures and warnings right above the foot, with what is above fading out under the title; it stays there as
 * a line comes or the window changes its size, until the user scrolls. Left to the browser, the field's focus chose the
 * place. A phone lays its sheets out itself, and a tablet's, whose field takes no focus, open at their top: nothing is
 * pinned there, and this says so. */
export function usePinnedFoot(foot: () => HTMLElement | null, wanted = true): boolean {
  const compact = useCompact();
  const pinned = wanted && !compact && !device.info.mobile;
  const find = useRef(foot);
  find.current = foot;
  const atEnd = useRef(true);
  const size = useRef("");
  const place = useCallback(() => {
    const el = find.current();
    const body = el?.closest<HTMLElement>(".sheet-body");
    if (!el || !body) return;
    // Only for a new size: a scroll of the user's is told a moment after it happened, and a render may come first.
    const now = `${body.clientHeight} ${body.scrollHeight}`;
    if (atEnd.current && now !== size.current) body.scrollTop = body.scrollHeight;
    size.current = now;
    atEnd.current = !moreBelow(body);
    el.toggleAttribute("data-over", !atEnd.current);
    body.toggleAttribute("data-above", body.scrollTop > 1);
  }, []);
  useLayoutEffect(() => {
    const el = find.current();
    // Read now: once the foot is out of the sheet, it no longer leads to the body.
    const body = el?.closest<HTMLElement>(".sheet-body");
    if (!pinned || !el || !body) return;
    el.classList.add("pinned-foot");
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    const watch = () => {
      sizes?.disconnect();
      sizes?.observe(body);
      for (const part of body.children) sizes?.observe(part);
    };
    watch();
    const added = typeof MutationObserver === "undefined" ? null : new MutationObserver(watch);
    added?.observe(body, { childList: true });
    body.addEventListener("scroll", place, { passive: true });
    return () => {
      added?.disconnect();
      sizes?.disconnect();
      body.removeEventListener("scroll", place);
      atEnd.current = true;
      size.current = "";
      el.classList.remove("pinned-foot");
      el.removeAttribute("data-over");
      body.removeAttribute("data-above");
    };
  }, [pinned, place]);
  useLayoutEffect(() => {
    if (pinned) place();
  });
  return pinned;
}
