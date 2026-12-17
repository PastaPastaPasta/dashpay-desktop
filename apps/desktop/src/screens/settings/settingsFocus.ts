// Settings opened at one card (`settingsFocus`, the card's test id), as More's search asks. The card is
// brought to the top of the page in the frame it is first drawn, before that frame shows, and held
// there while what sits above it fills in (a read arriving late), until the page has been still for a
// second, the user touches it, or four seconds pass. Then the focus is cleared.

import { useLayoutEffect } from "react";
import { ui, useUi } from "../../app/ui";

const STILL_FRAMES = 60;
const MAX_MS = 4000;
const USER = ["pointerdown", "wheel", "touchstart", "keydown"] as const;

function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === "auto" || y === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

export function useSettingsFocus() {
  const target = useUi((s) => s.settingsFocus);
  useLayoutEffect(() => {
    if (!target) return;
    const start = performance.now();
    let frame = 0;
    let pinned: number | null = null;
    let still = 0;
    let over = false;
    const finish = () => {
      if (over) return;
      over = true;
      cancelAnimationFrame(frame);
      for (const e of USER) window.removeEventListener(e, finish, true);
      if (ui.get().settingsFocus === target) ui.set({ settingsFocus: null });
    };
    for (const e of USER) window.addEventListener(e, finish, { capture: true, passive: true });
    const step = () => {
      const el = document.querySelector<HTMLElement>(`[data-testid="${target}"]`);
      if (el && pinned === null) {
        el.scrollIntoView({ block: "start" });
        pinned = el.getBoundingClientRect().top;
      } else if (el && pinned !== null) {
        const drift = el.getBoundingClientRect().top - pinned;
        const scroller = scrollerOf(el);
        if (Math.abs(drift) > 0.5 && scroller) {
          scroller.scrollTop += drift;
          still = 0;
        } else still++;
      }
      if (still > STILL_FRAMES || performance.now() - start > MAX_MS) return finish();
      frame = requestAnimationFrame(step);
    };
    step();
    return finish;
  }, [target]);
}
