import { useEffect, useRef, useState } from "react";
import { HERO_SYNC } from "../format/homeBalance";

const SYNCING_AFTER_MS = 1_000;
const SYNCING: readonly string[] = [HERO_SYNC.syncing, HERO_SYNC.unknownSyncing];

/** Home's sync line for its chip: a syncing line shows once syncing has lasted a second (from the
 * chip's start too), the line before it staying meanwhile; any other line shows at once. */
export function useLateSyncing(line: string): string {
  const syncing = SYNCING.includes(line);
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
