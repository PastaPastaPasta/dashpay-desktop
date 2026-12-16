// A Paste whose clipboard read answers late must not change a field the user has since edited, or a
// field that is gone (its form closed, its sheet moved on to Review).

export interface PasteGuard {
  /** The Paste button was pressed: its answer is for the field as it is now. */
  start(): void;
  /** The field was edited by hand: an answer still out is stale. */
  edit(): void;
  /** The field is shown again (a remount). */
  open(): void;
  /** The field is gone: no answer still out may apply. */
  close(): void;
  /** Whether an answer arriving now may fill the field; each start is answered once. */
  accept(): boolean;
}

export function pasteGuard(): PasteGuard {
  let generation = 0;
  let started: number | null = null;
  let shown = true;
  return {
    start: () => void (started = generation),
    edit: () => void generation++,
    open: () => void (shown = true),
    close: () => void (shown = false),
    accept: () => {
      const ok = shown && (started === null || started === generation);
      started = null;
      return ok;
    },
  };
}
