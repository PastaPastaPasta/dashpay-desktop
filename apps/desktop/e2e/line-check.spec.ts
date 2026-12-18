import { expect, test } from "@playwright/test";
import { ellipsisFits, LONG_NAME, lineFits } from "./sheetFits";

// The line checks on lines built for them: a name that a box hides, or that only scrolling a box sideways shows,
// never passes as whole; an ellipsis row passes only when its own ellipsis is all that cuts it.
type Verdict = "fits" | "fails";
const LINES: Record<string, [string, Verdict, Verdict]> = {
  "a name in a box that clips it, without an ellipsis": [`<div style="width:200px;overflow:hidden"><span id="t" style="display:inline-block;white-space:nowrap">${LONG_NAME}</span></div>`, "fails", "fails"],
  "a name in a box that clips it and keeps it on one line": [`<div style="width:200px;overflow:hidden;white-space:nowrap"><span id="t">${LONG_NAME}</span></div>`, "fails", "fails"],
  "an ellipsis row inside a narrower box that clips it": [`<div style="width:100px;overflow:hidden"><div id="t" style="width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${LONG_NAME}</div></div>`, "fails", "fails"],
  "a name clamped to two lines": [`<div id="t" style="width:120px;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow-wrap:anywhere">${LONG_NAME}</div>`, "fails", "fails"],
  "a name in a box that scrolls sideways": [`<div style="width:200px;overflow-x:auto;white-space:nowrap"><span id="t">${LONG_NAME}</span></div>`, "fails", "fails"],
  "a name cut by its own ellipsis": [`<div id="t" style="width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${LONG_NAME}</div>`, "fails", "fits"],
  "a name that fits": [`<div style="width:760px"><span id="t">${LONG_NAME}</span></div>`, "fits", "fails"],
  "a name that wraps inside a box that clips": [`<div style="width:200px;overflow:hidden"><span id="t" style="overflow-wrap:anywhere">${LONG_NAME}</span></div>`, "fits", "fails"],
  "a name that fits its own box that clips": [`<div id="t" style="width:760px;overflow:hidden">${LONG_NAME}</div>`, "fits", "fails"],
  "a name that fits, below the fold of a box that scrolls": [`<div style="height:40px;width:760px;overflow-y:auto"><div style="height:400px"></div><span id="t">${LONG_NAME}</span></div>`, "fits", "fails"],
  "a name in a row that scrolls sideways by design": [`<div class="tabs" style="width:200px;overflow-x:auto;white-space:nowrap"><span id="t">${LONG_NAME}</span></div>`, "fits", "fails"],
};

const verdict = (check: () => Promise<void>): Promise<Verdict> => check().then(() => "fits", () => "fails");

for (const [line, [html, whole, ellipsis]] of Object.entries(LINES))
  test(`${line}: lineFits ${whole}, ellipsisFits ${ellipsis}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.setContent(`<body style="margin:20px;font:16px sans-serif">${html}</body>`);
    expect(await verdict(() => lineFits(page, line, "#t", LONG_NAME)), "lineFits").toBe(whole);
    expect(await verdict(() => ellipsisFits(page, line, "#t")), "ellipsisFits").toBe(ellipsis);
  });
