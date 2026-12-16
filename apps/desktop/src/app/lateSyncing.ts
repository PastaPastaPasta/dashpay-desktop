import { useEffect, useRef, useState } from "react";

const SYNCING_AFTER_MS = 1_000;

/** Home's sync line for its chip: while `syncing` (the line is a syncing one), it shows once syncing
 * has lasted a second (from the chip's start too), the line before it staying meanwhile; any other
 * line shows at once. */
export function useLateSyncing(line: string, syncing: boolean): string {
  const before = useRef(syncing ? "" : line);
  if (!syncing) before.current = line;
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (!syncing) return;
    const t = window.setTimeout(() => setLate(true), SYNCING_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [syncing]);
  return !syncing || late ? line : before.current;
}
