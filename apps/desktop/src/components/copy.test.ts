// CopyDashButton keeps a fixed width across its normal and "Copied" states so neighboring buttons
// on Receive do not shift sideways (#2059).

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CopyDashButton } from "./copy";

describe("CopyDashButton (#2059)", () => {
  it("overlays the label and an aria-hidden Copied sizer in one grid stack without exposing data-testid=copied until copied", () => {
    const html = renderToStaticMarkup(
      createElement(CopyDashButton, { variant: "tintedBlue", text: "yAddress", children: "Copy address" }),
    );
    expect(html).toContain('class="copy-dash-label"');
    expect(html).toContain("Copy address");
    expect(html).toContain('class="copy-dash-slot is-hidden" aria-hidden="true"');
    expect(html).not.toContain('data-testid="copied"');
  });
});
