import { describe, expect, it } from "vitest";
import { DETAIL_FIGURE_FLOOR, fitDetailHeading } from "./DetailAmount";

describe("fitDetailHeading (#2481)", () => {
  it("leaves headings that fit untouched", () => {
    expect(fitDetailHeading(34, 280, 220, 328)).toEqual({ px: null, stacked: false });
    expect(fitDetailHeading(34, 328.4, 260, 328)).toEqual({ px: null, stacked: false });
  });

  it("shrinks a too-wide heading step-by-step while the unit stays at least 11 px", () => {
    // 34 * (328 / 400) = 27.88 -> 27.75 px (unit >= 11 px)
    expect(fitDetailHeading(34, 400, 310, 328, 1)).toEqual({ px: 27.75, stacked: false });
  });

  it("stacks the unit under the figure once shrinking would drop the unit below 11 px", () => {
    // 20 * (200 / 400) = 10 px < 11 px -> stacks; figure 280 > 200 -> 20 * (200 / 280) = 14.25 px
    expect(fitDetailHeading(20, 400, 280, 200, 1)).toEqual({ px: 14.25, stacked: true });
    // If figure alone fits without scaling, keeps natural size while stacked
    expect(fitDetailHeading(20, 400, 180, 200, 1)).toEqual({ px: null, stacked: true });
    // Never scales figure below floor
    expect(fitDetailHeading(20, 900, 700, 150, 1)).toEqual({ px: DETAIL_FIGURE_FLOOR, stacked: true });
  });
});
