// Android's WebView (Chromium 133 seen) does not send the accessibility tree of a subtree whose
// `inert` is removed: after a sheet or dialog closes, the tree TalkBack and the other accessibility
// clients read holds the screen's root with nothing under it until something else changes it (a
// touch). Hiding that
// subtree for two frames makes Chromium serialize it again.

import { device } from "./device";

/** Rebuilds `el`'s accessibility subtree: `aria-hidden` for two frames, unless it already had one. */
export function refreshSubtree(el: Element, frame: (run: () => void) => void = requestAnimationFrame) {
  if (el.hasAttribute("aria-hidden")) return;
  el.setAttribute("aria-hidden", "true");
  frame(() => frame(() => el.getAttribute("aria-hidden") === "true" && el.removeAttribute("aria-hidden")));
}

/** The elements whose `inert` came off in `records` (and stays off). */
export function inertLifted(records: readonly Pick<MutationRecord, "oldValue" | "target">[]): Element[] {
  return records.flatMap((r) => {
    const el = r.target as Element;
    return r.oldValue !== null && el.nodeType === 1 && !el.hasAttribute("inert") ? [el] : [];
  });
}

/** Refreshes each element whose `inert` comes off, under `root`. Returns the stop. */
export function watchInertRemoval(root: Node, refresh: (el: Element) => void = (el) => refreshSubtree(el)): () => void {
  const watch = new MutationObserver((records) => inertLifted(records).forEach(refresh));
  watch.observe(root, { attributes: true, attributeFilter: ["inert"], attributeOldValue: true, subtree: true });
  return () => watch.disconnect();
}

/** Android only: the other web views send the tree. */
export function installA11yRefresh(doc: Document = document) {
  if (device.info.os !== "android") return;
  watchInertRemoval(doc.documentElement);
}
