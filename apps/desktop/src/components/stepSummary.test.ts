// A PIN step says what it approves (components/stepSummary.tsx). vitest runs in node: a panel is a stub.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertNamed, MiddleCut, NO_SUMMARY, readSummary, reviewChanged, summaryMark } from "./stepSummary";
import { NO_STEP_LINE } from "./sheet";

afterEach(() => vi.unstubAllEnvs());

describe("a PIN step's summary", () => {
  it("is read from the review's one mark, and from none where there are two", () => {
    const marks: { dataset: Record<string, string> }[] = [];
    const panel = { querySelectorAll: () => marks } as unknown as Element;
    const mark = (head: string, tail: string) => {
      const attrs = summaryMark(head, tail);
      marks.push({ dataset: { stepSummary: attrs["data-step-summary"], stepSummaryTail: attrs["data-step-summary-tail"] } });
    };
    expect(readSummary(panel)).toEqual(NO_SUMMARY);
    mark("Send 0.10 tDASH", "to Bob Builder");
    expect(readSummary(panel)).toEqual({ head: "Send 0.10 tDASH", tail: "to Bob Builder" });
    mark("Vote Yes", "on dash-incubator-nov");
    expect(readSummary(panel)).toEqual(NO_SUMMARY);
  });

  it("cuts a name in the middle: its start and its last characters stay, whole when it fits", () => {
    const html = renderToStaticMarkup(createElement(MiddleCut, { text: "yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf" }));
    expect(html).toContain('title="yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf"');
    expect(html).toContain('<span class="middle-cut-start">yNPbcFfabtNmmxKdGwhHomdYfV</span><span class="middle-cut-end">s6gikbPf</span>');
  });

  it("cuts by character: a name ending in an emoji keeps it whole", () => {
    const html = renderToStaticMarkup(createElement(MiddleCut, { text: "Bob Builder 👷🏽" }));
    expect(html).toContain('<span class="middle-cut-start">Bob Bui</span><span class="middle-cut-end">lder 👷🏽</span>');
  });

  it("holds while the review says what it said: gone for a moment is not a change, anything else is", () => {
    const pressed = { summary: { head: "Withdraw 0.10 tDASH", tail: "to yAddr" }, total: "Total 0.10003 tDASH" };
    expect(reviewChanged(pressed, pressed)).toBe(false);
    expect(reviewChanged({ summary: NO_SUMMARY, total: "" }, pressed)).toBe(false);
    expect(reviewChanged({ summary: NO_SUMMARY, total: pressed.total }, pressed)).toBe(false);
    expect(reviewChanged({ ...pressed, total: "Total 9.99 tDASH" }, pressed)).toBe(true);
    expect(reviewChanged({ ...pressed, summary: { head: "Withdraw 0.20 tDASH", tail: "to yAddr" } }, pressed)).toBe(true);
    expect(reviewChanged({ ...pressed, summary: { head: "Withdraw 0.10 tDASH", tail: "to yOther" } }, pressed)).toBe(true);
    expect(reviewChanged({ summary: NO_SUMMARY, total: "Total 9.99 tDASH" }, pressed)).toBe(true);
  });

  it("names nothing: the fixture build, which every e2e run draws, refuses the step", () => {
    vi.stubEnv("MODE", "fixture");
    expect(() => assertNamed(NO_SUMMARY, NO_STEP_LINE, "a sheet")).toThrow(/names nothing it approves \(a sheet\)/);
    expect(() => assertNamed({ head: "Send 0.10 tDASH", tail: "" }, NO_STEP_LINE, "a sheet")).not.toThrow();
    expect(() => assertNamed(NO_SUMMARY, { label: "Total", figure: "1.00 tDASH", text: "Total 1.00 tDASH" }, "a sheet")).not.toThrow();
    vi.stubEnv("MODE", "production");
    expect(() => assertNamed(NO_SUMMARY, NO_STEP_LINE, "a sheet")).not.toThrow();
  });
});
