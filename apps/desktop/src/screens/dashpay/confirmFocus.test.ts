// Confirm & pay and Claim confirmation keep focus on the step heading while start runs (#335).

import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StepHeader } from "./Registration";

describe("ConfirmStep / ClaimConfirmStep focus target (#335)", () => {
  it("makes StepHeader's heading programmatically focusable when titleRef is provided", () => {
    const ref = createRef<HTMLHeadingElement>();
    const withRef = renderToStaticMarkup(createElement(StepHeader, { n: 2, title: "Confirm", id: "step-title", titleRef: ref }));
    expect(withRef).toContain('<h2 class="registration-title" id="step-title" tabindex="-1">Confirm</h2>');

    const withoutRef = renderToStaticMarkup(createElement(StepHeader, { n: 1, title: "Choose", id: "step-1" }));
    expect(withoutRef).toContain('<h2 class="registration-title" id="step-1">Choose</h2>');
    expect(withoutRef).not.toContain('tabindex="-1"');
  });
});
