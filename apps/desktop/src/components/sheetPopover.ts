import { useEffect, useLayoutEffect, type RefObject } from "react";

/** While `open`: Escape (wherever focus is, unless another dialog over this one has it) closes it and gives
 * focus back to `toggle`; a press or focus outside `anchor` closes it. Escape is captured before the sheet's
 * own, so the dialog stays. */
export function useDismiss(open: boolean, setOpen: (open: boolean) => void, anchor: RefObject<HTMLElement | null>, toggle: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!anchor.current?.contains(e.target as Node)) setOpen(false);
    };
    // A clicked button keeps no focus in WebKit, so focus may be anywhere.
    const escape = (e: KeyboardEvent) => {
      const at = anchor.current;
      if (e.isComposing || e.key !== "Escape" || !at || at.closest("[inert]")) return;
      const dialog = e.target instanceof Element ? e.target.closest('[aria-modal="true"]') : null;
      if (dialog && !dialog.contains(at)) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, setOpen, anchor, toggle]);
}

/** Runs `measure` after each render, when the sheet body around `at` or `content` resizes, when the body
 * scrolls and when the window resizes. */
export function useMeasure(measure: () => void, at: RefObject<HTMLElement | null>, content?: RefObject<HTMLElement | null>) {
  useLayoutEffect(measure);
  useEffect(() => {
    const area = at.current?.closest(".sheet-body");
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    for (const el of [area, content?.current]) if (el) observer?.observe(el);
    area?.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      area?.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [measure, at, content]);
}
