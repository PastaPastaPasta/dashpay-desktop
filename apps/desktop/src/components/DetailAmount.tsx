// Detail sheet amount heading that fits inside a phone sheet's gutters (#2481): steps its font size
// down smoothly to fit its container width, and once shrinking would push the unit below 11 px,
// stacks the unit under the figure and fits the figure to the room.

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useCompact } from "../app/layout";
import { AmountText, drawsGlyph } from "./basics";

/** Smallest drawn size for the unit before stacking it under the figure, in px. */
export const DETAIL_UNIT_FLOOR = 11;
/** Smallest drawn size for the figure itself, in px. */
export const DETAIL_FIGURE_FLOOR = 14;

export interface DetailFit {
  px: number | null;
  stacked: boolean;
}

/** Computes the fitted font size and whether the unit stacks under the figure.
 * `naturalPx`: computed font size of the heading; `inlineWidth`: single-line width of figure + unit;
 * `figureWidth`: width of the figure alone (used when stacked); `room`: available container width;
 * `unitRatio`: ratio of the unit's font size to the heading's font size (1 for a text unit, glyphFactor for a glyph). */
export function fitDetailHeading(
  naturalPx: number,
  inlineWidth: number,
  figureWidth: number,
  room: number,
  unitRatio = 1,
): DetailFit {
  if (room <= 0 || naturalPx <= 0 || inlineWidth <= room + 0.5) {
    return { px: null, stacked: false };
  }
  const scaled = Math.floor(naturalPx * (room / inlineWidth) * 4) / 4;
  if (scaled * unitRatio >= DETAIL_UNIT_FLOOR) {
    return { px: Math.max(DETAIL_FIGURE_FLOOR, scaled), stacked: false };
  }
  // Shrinking further would push the unit below 11 px: stack the unit under the figure and fit the figure alone.
  if (figureWidth <= room + 0.5) {
    return { px: null, stacked: true };
  }
  const figScaled = Math.max(DETAIL_FIGURE_FLOOR, Math.floor(naturalPx * (room / figureWidth) * 4) / 4);
  return { px: figScaled, stacked: true };
}

export function DetailAmount({
  text,
  minor = "",
  unitName,
  glyph,
  glyphFactor = 0.8,
  className = "tx-detail-amount",
  testId,
}: {
  text: string;
  minor?: string;
  unitName: string;
  glyph?: boolean;
  glyphFactor?: number;
  className?: string;
  testId?: string;
}) {
  const compact = useCompact();
  const ref = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<DetailFit>({ px: null, stacked: false });
  const [roomTick, setRoomTick] = useState(0);
  const lastWidth = useRef(-1);
  const useGlyph = glyph ?? drawsGlyph(unitName);

  useLayoutEffect(() => {
    if (!compact) return;
    const parent = ref.current?.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") return;
    lastWidth.current = Math.round(parent.clientWidth);
    const ro = new ResizeObserver(() => {
      const w = Math.round(parent.clientWidth);
      if (w === lastWidth.current) return;
      lastWidth.current = w;
      setRoomTick((n) => n + 1);
    });
    ro.observe(parent);
    return () => ro.disconnect();
  }, [compact]);

  useLayoutEffect(() => {
    if (!compact) {
      setFit((prev) => (prev.px === null && !prev.stacked ? prev : { px: null, stacked: false }));
      return;
    }
    const measure = () => {
      const el = ref.current;
      const parent = el?.parentElement;
      if (!el || !parent) return;
      const room = parent.clientWidth;
      if (room <= 0) return;
      // Measure at natural CSS size without stacking to determine whether fitting is needed.
      const prevFont = el.style.fontSize;
      const prevStacked = el.getAttribute("data-stacked");
      el.style.fontSize = "";
      el.removeAttribute("data-stacked");
      const naturalPx = parseFloat(getComputedStyle(el).fontSize);
      const inlineWidth = el.scrollWidth;
      const numEl = el.querySelector<HTMLElement>(".amount-number");
      const figureWidth = numEl ? numEl.scrollWidth : inlineWidth;
      el.style.fontSize = prevFont;
      if (prevStacked !== null) el.setAttribute("data-stacked", prevStacked);
      const next = fitDetailHeading(naturalPx, inlineWidth, figureWidth, room, useGlyph ? glyphFactor : 1);
      setFit((prev) => (prev.px === next.px && prev.stacked === next.stacked ? prev : next));
    };
    measure();
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });
    return () => {
      cancelled = true;
    };
  }, [compact, text, minor, unitName, useGlyph, glyphFactor, roomTick]);

  const style: CSSProperties | undefined = compact && fit.px !== null ? { fontSize: `${fit.px}px` } : undefined;
  return (
    <AmountText
      ref={ref}
      className={className}
      testId={testId}
      text={text}
      minor={minor}
      unitName={unitName}
      glyph={useGlyph}
      glyphFactor={glyphFactor}
      style={style}
      stacked={compact && fit.stacked}
    />
  );
}
