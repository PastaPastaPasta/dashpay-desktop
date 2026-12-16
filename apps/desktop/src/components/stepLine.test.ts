import { describe, expect, it } from "vitest";
import { grantCapDuffs, lineDuffs, lineForGrant } from "./sheet";

describe("a PIN step's line against its grant", () => {
  it("reads the review's figure in its unit, to the duff", () => {
    expect(lineDuffs("Total 0.20162852 tDASH")).toBe(20_162_852n);
    expect(lineDuffs("Total, up to 1.845 tDASH")).toBe(184_500_000n);
    expect(lineDuffs("Total 12 345.5 mDASH")).toBe(1_234_550_000n);
    expect(lineDuffs("Total 1.25 μtDASH")).toBe(125n);
    expect(lineDuffs("Total 4 200 duffs")).toBe(4_200n);
    expect(lineDuffs("Total ••••")).toBeNull();
    expect(lineDuffs("Total 12.00 USD")).toBeNull();
    expect(lineDuffs("Total 0.123456789 tDASH")).toBeNull();
  });

  it("takes a grant's duffs and its credits rounded up to the duff; a grant without an amount has no cap", () => {
    expect(grantCapDuffs([{ kind: "spend", maxDuffs: 150_000_226 }])).toBe(150_000_226n);
    expect(grantCapDuffs([{ kind: "platformOp", maxDuffs: 1_000, maxCredits: "20161851001" }])).toBe(20_162_852n);
    expect(grantCapDuffs([{ kind: "governance" }])).toBeNull();
    expect(grantCapDuffs([])).toBeNull();
  });

  it("shows the review's total only when it is the grant's cap", () => {
    const spend = [{ kind: "spend" as const, maxDuffs: 184_500_000 }];
    expect(lineForGrant("Total, up to 1.845 tDASH", spend)).toBe("Total, up to 1.845 tDASH");
    expect(lineForGrant("Total, up to 1.844 tDASH", spend)).toBe("");
    expect(lineForGrant("Total 1.845 tDASH", [{ kind: "governance" }])).toBe("");
    expect(lineForGrant("", spend)).toBe("");
  });
});
