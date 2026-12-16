// Copy buttons that answer on the button itself (DEC-1058 #3): a check mark and "Copied" for
// about 1.5 s after the copy worked. The toast stays (copyWithToast).

import { useCallback, useEffect, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { device } from "../app/device";
import { useT } from "../i18n";
import { DashButton } from "./basics";
import { iconFiles } from "./icons";
import { copyWithToast } from "./toast";

/** How long the button says "Copied". */
export const COPIED_MS = 1500;

/** `copied` is true for `COPIED_MS` after `copy(text)` worked; a second copy restarts it. */
export function useCopy(ms: number = COPIED_MS, secret = false): { copied: boolean; copy: (text: string) => Promise<boolean> } {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = useCallback(
    async (text: string) => {
      const ok = await copyWithToast(text, secret);
      device.haptic(ok ? "success" : "error");
      window.clearTimeout(timer.current);
      setCopied(ok);
      if (ok) timer.current = window.setTimeout(() => setCopied(false), ms);
      return ok;
    },
    [ms, secret],
  );
  return { copied, copy };
}

/** The label of a copy button while it says "Copied". */
export function CopiedLabel({ sizer = false }: { sizer?: boolean } = {}) {
  const t = useT();
  return (
    <span className="copied-label" data-testid={sizer ? undefined : "copied"}>
      <span aria-hidden="true">✓</span> {t("components.copy.copied")}
    </span>
  );
}

/** A text button (DashButton) that copies `text`. `children` is its label; "Copied" replaces it
 * for a moment without changing the button's width (#2059). */
export function CopyDashButton({ text, children, ...rest }: { text: string | null; children: ReactNode } & Omit<ComponentProps<typeof DashButton>, "onClick" | "children">) {
  const { copied, copy } = useCopy();
  return (
    <DashButton {...rest} onClick={() => text !== null && void copy(text)} data-copied={copied || undefined}>
      <span className="copy-dash-label">
        <span className={copied ? "copy-dash-slot is-hidden" : "copy-dash-slot"} aria-hidden={copied || undefined}>
          {children}
        </span>
        <span className={copied ? "copy-dash-slot" : "copy-dash-slot is-hidden"} aria-hidden={!copied || undefined}>
          <CopiedLabel sizer={!copied} />
        </span>
      </span>
    </DashButton>
  );
}

/** The small icon button beside a value. Copy confirmation also uses the shared toast. */
export function CopyIconButton({ text, label, title, size = 20, testId, secret = false }: { text: string; label: string; title?: string; size?: number; testId?: string; secret?: boolean }) {
  const { copied, copy } = useCopy(COPIED_MS, secret);
  const style = { width: size, height: size, "--copy-icon-url": `url("${iconFiles.copy.light}")` } as CSSProperties;
  return (
    <button type="button" className="copy-button" aria-label={label} title={title ?? label} data-copied={copied || undefined} data-testid={testId} onClick={() => void copy(text)}>
      <span className={copied ? "copy-icon-check" : "copy-icon"} style={style} aria-hidden="true">
        {copied ? "✓" : null}
      </span>
    </button>
  );
}
