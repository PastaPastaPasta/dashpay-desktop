// MyQrTab shows QR encoder failures in the fixed QR slot while keeping Copy Link usable (#1194).

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Backend } from "../../api/backend";
import { BackendContext, keys } from "../../api/queries";
import { dashpayKeys } from "../../dashpay/queries";
import { MyQrTab } from "./AddContact";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const useSyncExternalStore: typeof react.useSyncExternalStore = (subscribe, get, server) => react.useSyncExternalStore(subscribe, get, server ?? get);
  return { ...react, default: { ...react, useSyncExternalStore }, useSyncExternalStore };
});

const LINK = "dashpay://user?id=abc&u=alice";

function renderMyQr(qrError: unknown): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(dashpayKeys.myUserLink("w1", "id1"), LINK);
  const query = client.getQueryCache().build(client, { queryKey: keys.qr(LINK) });
  query.setState({ status: "error", error: qrError, fetchStatus: "idle" });
  const backend = { kind: "fixture", locale: "en-US" } as unknown as Backend;
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(BackendContext.Provider, { value: backend }, createElement(MyQrTab, { walletId: "w1", identity: "id1", qrSize: 220 })),
    ),
  );
}

describe("MyQrTab QR encoder failure (#1194)", () => {
  it("shows tooLong error inside the fixed-size slot and keeps Copy Link available", () => {
    const html = renderMyQr({ code: "uri.too_long_for_qr", message: "too long", data: null });
    expect(html).toContain('data-testid="add-contact-qr-error"');
    expect(html).toContain("too long for a QR code");
    expect(html).not.toContain('data-testid="add-contact-qr-loading"');
    expect(html).toContain('data-testid="add-contact-copy-link"');
    expect(html).toContain(LINK);
  });

  it("shows generic QR encoder failure and keeps Copy Link available", () => {
    const html = renderMyQr({ code: "internal", message: "encoder failed", data: null });
    expect(html).toContain('data-testid="add-contact-qr-error"');
    expect(html).toContain("encoder failed");
    expect(html).not.toContain('data-testid="add-contact-qr-loading"');
    expect(html).toContain('data-testid="add-contact-copy-link"');
  });
});
