// CopyDashButton renders only its active label in the DOM (preserving exact text assertions)
// while locking minWidth on click so Receive sibling buttons do not shift sideways (#2059).

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CopyDashButton } from "./copy";

describe("CopyDashButton (#2059)", () => {
  it("renders only the initial label without duplicating Copied text into the DOM", () => {
    const html = renderToStaticMarkup(
      createElement(CopyDashButton, { variant: "tintedBlue", text: "yAddress", children: "Copy address" }),
    );
    expect(html).toContain(">Copy address</button>");
    expect(html).not.toContain("Copied");
    expect(html).not.toContain('data-testid="copied"');
  });
});
