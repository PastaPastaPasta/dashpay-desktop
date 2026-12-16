// What a PIN step approves, said on the step itself. The review a PIN authorises marks the element
// that draws it with `summaryMark` (the action with its amount, and to whom or on what), built from
// the same values the review draws. The press that asks for the PIN reads it once (components/sheet.tsx
// `noteLines`) and the step shows it frozen above its dots: the amount whole on the first line, a
// name or an address on the second, cut in the middle. While the step shows, the review stays in
// the DOM under it; if what it says changes (a quote read again, a status), the step closes back to
// the review rather than keep saying what was pressed.

import { useEffect, useRef, useState } from "react";
import { stepLine, type StepLine } from "./sheet";

/** `head`: the action with its amount or choice ("Send 0.10 tDASH", "Vote Yes"), never cut; `tail`:
 * to whom or on what ("to Bob Builder", "on dash-incubator-nov"), one line cut in the middle. */
export type StepSummary = { head: string; tail: string };
export const NO_SUMMARY: StepSummary = { head: "", tail: "" };

/** The attributes that mark a review's summary, on the element that draws it. */
export function summaryMark(head: string, tail = ""): { "data-step-summary": string; "data-step-summary-tail": string } {
  return { "data-step-summary": head, "data-step-summary-tail": tail };
}

/** `panel`'s summary as it reads now: its one marked element's, or none (no mark, or more than one). */
export function readSummary(panel: Element | null, at?: Element): StepSummary {
  // A press inside a marked row (one of a list's) is that row's.
  const near = at?.closest<HTMLElement>("[data-step-summary]");
  const marks = near && panel?.contains(near) ? [near] : panel ? [...panel.querySelectorAll<HTMLElement>("[data-step-summary]")] : [];
  if (marks.length !== 1) return NO_SUMMARY;
  return { head: marks[0].dataset.stepSummary ?? "", tail: marks[0].dataset.stepSummaryTail ?? "" };
}

export const summaryText = (s: StepSummary) => [s.head, s.tail].filter(Boolean).join(" ");

/** A PIN step that says nothing of what it approves (no summary, no total line) is a defect: the
 * fixture build, which every e2e run draws, refuses to draw one, so a new sheet cannot ship it. */
export function assertNamed(summary: StepSummary, line: StepLine, where: string) {
  if (import.meta.env.MODE === "fixture" && !summary.head && !line.text) throw new Error(`A PIN step names nothing it approves (${where})`);
}

/** A name or an address on one line: whole where it fits, else cut in the middle (its start and its
 * last characters stay), never broken into chunks. */
export function MiddleCut({ text, className }: { text: string; className?: string }) {
  // By grapheme, so an emoji (and its modifiers) is never split.
  const chars = typeof Intl.Segmenter === "function" ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment) : Array.from(text);
  const keep = Math.min(8, Math.floor(chars.length / 2));
  const cut = chars.length - keep;
  return (
    <bdi className={className ? `middle-cut ${className}` : "middle-cut"} title={text}>
      <span className="middle-cut-start">{chars.slice(0, cut).join("")}</span>
      <span className="middle-cut-end">{chars.slice(cut).join("")}</span>
    </bdi>
  );
}

/** A PIN step's summary above its total line: what the PIN approves, at most two lines. */
/** An amount with its unit, as the app writes one in every language. */
const AMOUNT = /\d[\d.,\u00a0\u2009\u202f\u066b\u066c]*\s?(?:[mμ]?t?DASH|t?duffs)/u;

/** The head with its amount held on one line, wherever the words around it break. */
function Head({ text }: { text: string }) {
  const at = AMOUNT.exec(text);
  if (!at) return <span className="pin-step-summary-head">{text}</span>;
  return (
    <span className="pin-step-summary-head">
      {text.slice(0, at.index)}
      <span className="pin-step-summary-amount">{at[0]}</span>
      {text.slice(at.index + at[0].length)}
    </span>
  );
}

export function PinStepSummary({ summary, testId }: { summary: StepSummary; testId: string }) {
  if (!summary.head) return null;
  return (
    <p className="pin-step-summary" data-testid={testId}>
      <Head text={summary.head} />
      {summary.tail && <MiddleCut className="pin-step-summary-tail" text={summary.tail} />}
    </p>
  );
}

type Held = { summary: StepSummary; total: string };

/** Whether a review now says something other than at the press. A summary or total that is gone
 * (a quote being read again) is not a change: what comes back is compared. */
export function reviewChanged(now: Held, pressed: Held): boolean {
  const summary = now.summary.head !== "" && (now.summary.head !== pressed.summary.head || now.summary.tail !== pressed.summary.tail);
  return summary || (now.total !== "" && now.total !== pressed.total);
}

/** While a PIN step shows over `panel`'s review, what it said at the press (its summary and its
 * total line) must still be what the review says: on a change, `leave` (the step closes back to the
 * review). A summary or total that is gone for a moment (a quote being read again) is not a change;
 * what comes back is compared. A review not yet drawn at the press (a step asked from another
 * sheet's row) holds what it first says, which is returned for the step to show. While `busy` (a
 * PIN or biometric check), leaving waits for its end. */
export function useReviewHeld(panel: HTMLElement | null, pressed: Held | null, leave: () => void, busy: boolean): StepSummary | null {
  const leaving = useRef(leave);
  leaving.current = leave;
  const [first, setFirst] = useState<Held | null>(null);
  const held = first ?? pressed;
  useEffect(() => {
    if (!panel || !held || busy) return;
    const drawn = !!held.summary.head || !!held.total;
    // True once the step has nothing more to watch for.
    const check = () => {
      const now = { summary: readSummary(panel), total: stepLine(panel).text };
      if (!drawn) {
        if (now.summary.head) setFirst(now);
        return !!now.summary.head;
      }
      if (!reviewChanged(now, held)) return false;
      leaving.current();
      return true;
    };
    if (check()) return;
    const watch = new MutationObserver(() => {
      if (check()) watch.disconnect();
    });
    watch.observe(panel, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["data-step-summary", "data-step-summary-tail", "class"] });
    return () => watch.disconnect();
  }, [panel, held, busy]);
  return first?.summary ?? null;
}
