import { useLayoutEffect, type RefObject } from "react";

/** A review row's figure: an amount and its unit, set on one line (compact-polish.css). */
export const FIGURES = ':is(.confirm, .review-summary, .review-rows) .detail-value > :is(.amount, bdi[dir="ltr"])';

/** The figure's type a size smaller, then another, then its label's room given to it (the label may take two
 * lines); only past the last does its unit take the next line. */
export const FIT_STEPS = ["1", "2", "label", "wrap"] as const;

/** Steps `figure`'s type down while it runs past its value cell, from its own size. */
export function fitFigure(figure: HTMLElement) {
  figure.removeAttribute("data-fit");
  const cell = figure.parentElement;
  if (!cell) return;
  for (const step of FIT_STEPS) {
    if (figure.getBoundingClientRect().width <= cell.clientWidth + 0.5) return;
    figure.setAttribute("data-fit", step);
  }
}

/** On a phone, every review figure under `root` keeps its figure and unit on one line: while one runs past
 * its cell its type steps down (never cut), again when the sheet's width, its rows or the fonts change. */
export function useFitFigures(root: RefObject<HTMLElement | null>, on: boolean) {
  useLayoutEffect(() => {
    const el = root.current;
    if (!on || !el) return;
    const fitAll = () => el.querySelectorAll<HTMLElement>(FIGURES).forEach(fitFigure);
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fitAll);
    };
    fitAll();
    let width = el.clientWidth;
    const sized = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      later();
    });
    sized.observe(el);
    const changed = new MutationObserver(later);
    changed.observe(el, { subtree: true, childList: true, characterData: true });
    void document.fonts?.ready.then(later);
    return () => {
      cancelAnimationFrame(frame);
      sized.disconnect();
      changed.disconnect();
    };
  }, [root, on]);
}
