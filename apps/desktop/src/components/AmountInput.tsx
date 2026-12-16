// The one field every amount is typed into (Send, a contact's payment, Transfer, Receive's request).
// In a window it is a plain decimal <input>, exactly what the forms drew before. On a phone it is
// the same input with the app's own keypad in place of the OS keyboard: digits, the decimal point
// and delete, always in the same place, under the thumb, with the amount and its Review above it.
// The OS decimal pad varies by OS and locale (a comma on some, no point at all on others), covers
// the pinned action on iOS and has no Done key; the keypad avoids all three.
//
//   <AmountInput value={text} onValue={setText} inputRef={ref} data-testid="pay-amount" … />
//
// `onValue` gets the new text, typed or keyed. Every other prop is the <input>'s own.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { placePageFocus } from "../app/currentPage";
import { device } from "../app/device";
import { clearKeypadInset, setKeypadInset, useCompact } from "../app/layout";
import { useT } from "../i18n";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "inputMode" | "type"> & {
  value: string;
  onValue: (text: string) => void;
  inputRef?: Ref<HTMLInputElement>;
  /** On a phone, the keypad comes up by itself when this turns true (Send, once a recipient is set);
   * a window ignores it. */
  dock?: boolean;
  /** On a phone the amount is a display, not a box: this follows the digits (the Dash glyph, or the
   * code of the currency being typed). A window ignores it. */
  unit?: ReactNode;
};

/** How large a phone draws an amount of `chars` characters: a step past six (B-23) and a second past ten,
 * on the same box and baseline (compact-amount.css), so the longest amount (8 digits each side of the
 * point) stays whole on a 360-wide phone. An amount of six or fewer that does not fit its track at the
 * large size takes the first step too (AmountInput measures it). Past the track the digits scroll in
 * their own clip: the end in view while the field has focus, the start once it has not. */
export const AMOUNT_STEP_AT = 6;
export const AMOUNT_SECOND_STEP_AT = 10;
export function amountSize(chars: number): "l" | "s" | "xs" {
  return chars > AMOUNT_SECOND_STEP_AT ? "xs" : chars > AMOUNT_STEP_AT ? "s" : "l";
}

/** What a key press makes of `text` with `selected` of it chosen: a whole selection is replaced. */
export function keyed(text: string, key: string, selected: boolean): string {
  if (key === "delete") return selected ? "" : text.slice(0, -1);
  const base = selected ? "" : text;
  if (key === ".") {
    if (base.includes(".")) return base;
    return base === "" ? "0." : `${base}.`;
  }
  // No leading zeros: "0" then "5" is "5", not "05".
  return base === "0" ? key : base + key;
}

/** A long amount's clip: its end in view while the field has focus, its start otherwise. */
function showEnds(el: HTMLInputElement) {
  el.scrollLeft = el.ownerDocument.activeElement === el ? el.scrollWidth : 0;
}

function assign<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === "function") ref(value);
  else if (ref) (ref as { current: T | null }).current = value;
}

// One keypad at a time: the field focused last owns it, so moving from one amount to the next
// swaps what the keypad types into without a second keypad, or a gap, in between.
let activeField: string | null = null;
const activeWatchers = new Set<() => void>();
function activate(field: string | null) {
  activeField = field;
  for (const w of activeWatchers) w();
}
const subscribeActive = (w: () => void) => {
  activeWatchers.add(w);
  return () => void activeWatchers.delete(w);
};

/** Whether the app's keypad stands in for the OS keyboard: a phone, in the phone layout. */
export function useKeypad(): boolean {
  return useCompact() && device.info.mobile;
}

type Press = (e: { preventDefault: () => void }) => void;

/** Props for a button beside an amount field (Max, the unit switch): with the keypad up, a press on
 * it keeps the focus, and so the keypad, on the field. A window's button behaves as before. */
export function useKeepsKeypad(): { onPointerDown?: Press; onMouseDown?: Press } {
  const keypad = useKeypad();
  if (!keypad) return {};
  const keep: Press = (e) => {
    if (activeField !== null) e.preventDefault();
  };
  return { onPointerDown: keep, onMouseDown: keep };
}

export function AmountInput({ value, onValue, inputRef, onFocus, onBlur, disabled, dock = false, unit, ...rest }: Props) {
  const keypad = useKeypad();
  const field = useId();
  const active = useSyncExternalStore(subscribeActive, () => activeField === field, () => false);
  const own = useRef<HTMLInputElement | null>(null);
  // Where the keypad draws: the sheet the field is in (so a screen reader inside the sheet reaches
  // it), else the page. `null` while closed.
  const [host, setHost] = useState<HTMLElement | null>(null);
  // A held delete repeats on the newest text, not the text its press began on.
  const current = useRef(value);
  current.current = value;
  const bind = useCallback(
    (el: HTMLInputElement | null) => {
      own.current = el;
      assign(inputRef, el);
    },
    [inputRef],
  );
  const shown = keypad && active && host !== null && !disabled;
  // A phone sizes the field to its text, so the unit sits right after the digits.
  const sized = value || (typeof rest.placeholder === "string" ? rest.placeholder : "");
  // The large size's text that did not fit its track: it takes the first step.
  const [overflowed, setOverflowed] = useState<string | null>(null);
  const counted = amountSize(sized.length);
  const size = counted === "l" && overflowed === sized ? "s" : counted;
  useLayoutEffect(() => {
    const el = own.current;
    if (keypad && el && size === "l" && el.scrollWidth > el.clientWidth) setOverflowed(sized);
  }, [keypad, sized, size]);
  // A long amount, however it got there (typed, Max, a link), shows its end while the field has focus (the
  // digit just typed) and its start otherwise (the leading digits say what it is).
  useLayoutEffect(() => {
    const el = own.current;
    if (keypad && el) showEnds(el);
  }, [keypad, value, size]);
  useEffect(() => () => {
    if (activeField === field) activate(null);
  }, [field]);
  useEffect(() => {
    if (dock && keypad && !disabled) placePageFocus(own.current, { preventScroll: true });
  }, [dock, keypad, disabled]);
  const press = (key: string) => {
    const el = own.current;
    if (!el) return;
    const selected = el.selectionStart === 0 && el.selectionEnd === el.value.length && el.value !== "";
    const next = keyed(current.current, key, selected);
    if (next !== current.current) onValue(next);
    device.haptic("selection");
    requestAnimationFrame(() => {
      const at = el.value.length;
      el.setSelectionRange?.(at, at);
      showEnds(el);
    });
  };
  const input = (
      <input
        {...rest}
        ref={bind}
        value={value}
        disabled={disabled}
        inputMode={keypad ? "none" : "decimal"}
        // A number reads left to right in every language; a right-to-left field would turn the ends `showEnds` scrolls to.
        dir={keypad ? "ltr" : undefined}
        // The phone's display sizes the field to its text (`.amount-sizer`), not to a default width.
        size={keypad ? 1 : undefined}
        onChange={(e) => onValue(e.target.value)}
        onFocus={(e) => {
          if (keypad) showEnds(e.currentTarget);
          setHost(e.currentTarget.closest<HTMLElement>('[aria-modal="true"]') ?? document.body);
          activate(field);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          const el = e.currentTarget;
          if (keypad) el.scrollLeft = 0;
          closeAfterPress(() => {
            if (document.activeElement === el) return;
            setHost(null);
            if (activeField === field) activate(null);
          });
          onBlur?.(e);
        }}
      />
  );
  return (
    <>
      {keypad ? (
        <span className="amount-display" data-size={size}>
          <span className="amount-sizer" data-value={sized}>
            {input}
          </span>
          {unit && (
            <span className="amount-unit" aria-hidden="true">
              {unit}
            </span>
          )}
        </span>
      ) : (
        input
      )}
      {shown && <Keypad host={host} onKey={press} />}
    </>
  );
}

// A blur closes the keypad only once the press that moved focus is over: closing it at once would
// move the page under the finger between press and release (a tap's focus change lands between
// them on Android), and the press would land on something else, or nowhere.
function closeAfterPress(close: () => void) {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    window.removeEventListener("click", after, true);
    close();
  };
  const after = () => setTimeout(finish, 0);
  window.addEventListener("click", after, true);
  setTimeout(finish, 350);
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "delete"] as const;

function Keypad({ host, onKey }: { host: HTMLElement; onKey: (key: string) => void }) {
  const t = useT();
  const panel = useRef<HTMLDivElement>(null);
  const owner = useRef({});
  const repeat = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const release = () => {
    if (repeat.current) clearTimeout(repeat.current);
    repeat.current = null;
  };
  // A sheet still sliding in has a transform that would trap position:fixed inside it. Mount into
  // its non-transformed parent (.sheet-scrim) while it slides so --keyboard-inset is reserved on
  // the first frame and the sheet never jumps after its slide (#2438), then move into the sheet
  // (without replaying the entrance animation) so screen readers inside aria-modal reach it.
  // Keep the portal container stable while a pointer press is in flight so a tap or held Delete
  // spanning settlement never loses its click or strands a repeat timer.
  const [wasAnimating] = useState(() => host.getAnimations().length > 0);
  const [settled, setSettled] = useState(() => !wasAnimating);
  const [pressing, setPressing] = useState(false);
  const [inHost, setInHost] = useState(() => !wasAnimating);
  useEffect(() => {
    if (settled) return;
    let live = true;
    void Promise.all(host.getAnimations().map((a) => a.finished.catch(() => undefined))).then(() => live && setSettled(true));
    return () => void (live = false);
  }, [host, settled]);
  useEffect(() => {
    if (settled && !pressing && !inHost) setInHost(true);
  }, [settled, pressing, inHost]);
  const target = inHost ? host : (host.parentElement ?? document.body);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const currentOwner = owner.current;
    const measure = () => setKeypadInset(currentOwner, el.getBoundingClientRect().height);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [target]);
  useLayoutEffect(() => {
    const currentOwner = owner.current;
    return () => clearKeypadInset(currentOwner);
  }, []);
  useEffect(() => () => release(), [target]);
  useEffect(() => () => {
    if (endPressTimer.current) clearTimeout(endPressTimer.current);
  }, []);
  useEffect(() => {
    if (!pressing) return;
    const finish = () => {
      release();
      if (endPressTimer.current) clearTimeout(endPressTimer.current);
      // Defer past the click that follows pointerup so the pressed button stays mounted for it.
      endPressTimer.current = setTimeout(() => {
        endPressTimer.current = null;
        setPressing(false);
      }, 50);
    };
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("pointercancel", finish, true);
    window.addEventListener("blur", finish);
    return () => {
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("pointercancel", finish, true);
      window.removeEventListener("blur", finish);
    };
  }, [pressing]);
  const keep = (e: { preventDefault: () => void }) => e.preventDefault();
  const beginPress = () => {
    if (endPressTimer.current) {
      clearTimeout(endPressTimer.current);
      endPressTimer.current = null;
    }
    if (!inHost) setPressing(true);
  };
  // Held, delete repeats as the OS keyboard's does.
  const hold = (key: string) => {
    beginPress();
    if (key !== "delete") return;
    release();
    const again = (wait: number) => {
      repeat.current = setTimeout(() => {
        onKey("delete");
        again(80);
      }, wait);
    };
    again(420);
  };
  return createPortal(
    <div
      ref={panel}
      className="amount-keypad"
      style={wasAnimating && inHost ? { animation: "none" } : undefined}
      role="group"
      aria-label={t("components.keypad.label")}
      data-testid="amount-keypad"
      onPointerDown={(e) => {
        keep(e);
        beginPress();
      }}
      onMouseDown={keep}
    >
      {KEYS.map((key) => (
        <button
          key={key}
          type="button"
          tabIndex={-1}
          className={`amount-key${key === "delete" ? " is-delete" : ""}`}
          data-testid={`amount-key-${key === "." ? "point" : key}`}
          aria-label={key === "delete" ? t("components.keypad.delete") : key === "." ? t("components.keypad.point") : undefined}
          onPointerDown={() => hold(key)}
          onPointerUp={release}
          onPointerLeave={release}
          onPointerCancel={release}
          onClick={() => onKey(key)}
        >
          {key === "delete" ? (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 5h10.5A1.5 1.5 0 0 1 21 6.5v11a1.5 1.5 0 0 1-1.5 1.5H9l-6-7 6-7Z" />
              <path d="m12.5 9.5 5 5m0-5-5 5" />
            </svg>
          ) : (
            key
          )}
        </button>
      ))}
    </div>,
    target,
  );
}
