import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Backend } from "../../api/backend";
import type { NetworkInfo } from "../../api/generated/types";
import { BackendContext } from "../../api/queries";
import { GrantModel } from "../../tools/grant";
import { pickerPurpose, SignVerifyTab } from "./SignVerify";

const TESTNET: NetworkInfo = { kind: "testnet", dirName: "testnet", unitName: "tDASH", addressPrefix: "y" } as unknown as NetworkInfo;

describe("Sign & Verify address book pickers (#1430)", () => {
  it("opens receiving addresses for Sign and sending addresses for Verify", () => {
    expect(pickerPurpose("sign")).toBe("receive");
    expect(pickerPurpose("verify")).toBe("send");
  });

  it("renders Choose buttons for both Sign and Verify address fields", () => {
    const backend = { kind: "fixture", locale: "en-US" } as unknown as Backend;
    const grants = new GrantModel(backend);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          BackendContext.Provider,
          { value: backend },
          createElement(SignVerifyTab, { grants, walletId: "w1", network: TESTNET }),
        ),
      ),
    );
    expect(html).toContain('data-testid="sign-choose"');
    expect(html).toContain('data-testid="verify-choose"');
  });
});
