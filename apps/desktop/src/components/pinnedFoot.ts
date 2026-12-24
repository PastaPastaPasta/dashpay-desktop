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
  const top = useRef(0);
  const place = useCallback(() => {
    const el = find.current();
    const body = el?.closest<HTMLElement>(".sheet-body");
    if (!el || !body) return;
    // A scroll of the user's is told a moment after it happened: one further up than this left it is theirs.
    if (body.scrollTop < top.current - 1 && moreBelow(body)) atEnd.current = false;
    const now = `${body.clientHeight} ${body.scrollHeight}`;
    if (atEnd.current && now !== size.current) body.scrollTop = body.scrollHeight;
    size.current = now;
    atEnd.current = !moreBelow(body);
    el.toggleAttribute("data-over", !atEnd.current);
    body.toggleAttribute("data-above", body.scrollTop > 1);
    top.current = body.scrollTop;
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
    // The browser brings what takes the focus into the body's view, which can be behind the foot.
    const reveal = ({ target }: FocusEvent) => {
      if (!(target instanceof HTMLElement) || el.contains(target)) return;
      requestAnimationFrame(() => {
        const under = target.getBoundingClientRect().bottom - el.getBoundingClientRect().top;
        if (under > 0 && el.classList.contains("pinned-foot")) body.scrollTop += under;
      });
    };
    body.addEventListener("focusin", reveal);
    return () => {
      added?.disconnect();
      sizes?.disconnect();
      body.removeEventListener("scroll", place);
      body.removeEventListener("focusin", reveal);
      atEnd.current = true;
      size.current = "";
      top.current = 0;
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
