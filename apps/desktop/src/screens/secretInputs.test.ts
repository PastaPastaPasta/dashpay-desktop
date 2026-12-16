// Regression tests for #165: capture protection on invitation paste, Open URI invitation refusal,
// and secret console commands.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { BackendContext } from "../api/queries";
import type { Backend } from "../api/backend";
import { isInvitationLink } from "../app/shellBridge";
import { ui, type Protection } from "../app/ui";
import { isSecretConsoleInput } from "../tools/console";
import { InvitationPasteSheet } from "./dashpay/Claim";

const stubBackend = { locale: "en-US" } as unknown as Backend;

function renderPaste(protection: Protection, secrets: number) {
  ui.set({ protection, secrets });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    createElement(
      BackendContext.Provider,
      { value: stubBackend },
      createElement(QueryClientProvider, { client }, createElement(InvitationPasteSheet, { onClose: () => {} })),
    ),
  );
}

describe("capture protection on secret inputs (#165)", () => {
  afterEach(() => {
    ui.set({ protection: "pending", secrets: 0 });
  });

  it("InvitationPasteSheet hides claim-paste-field while protection is pending or failed", () => {
    const pending = renderPaste("pending", 1);
    expect(pending).toContain('data-testid="protection-pending"');
    expect(pending).not.toContain('data-testid="claim-paste-field"');

    const failed = renderPaste("failed", 1);
    expect(failed).toContain('data-testid="protection-failed"');
    expect(failed).toContain("invitation link field");
    expect(failed).not.toContain('data-testid="claim-paste-field"');

    const on = renderPaste("on", 1);
    expect(on).toContain('data-testid="claim-paste-field"');

    const unavailable = renderPaste("unavailable", 1);
    expect(unavailable).toContain('data-testid="claim-paste-field"');
    expect(unavailable).not.toContain('data-testid="protection-pending"');
  });

  it("isInvitationLink matches invitation URIs and excludes non-invitation links", () => {
    expect(isInvitationLink("dashpay://invite?du=bob&pk=cMadeUpKey")).toBe(true);
    expect(isInvitationLink("https://invitations.dashpay.io/applink?pk=secret")).toBe(true);
    expect(isInvitationLink("https://dash.onelink.me/abc?deep_link_value=dashpay%3A%2F%2Finvite%3Fpk%3D1")).toBe(true);
    expect(isInvitationLink("dash:yMsgnH1xKGa85n4bq2imrZbG2KgrmGttAV?amount=1")).toBe(false);
    expect(isInvitationLink("dashpay://user?id=abc&username=alice")).toBe(false);
    expect(isInvitationLink("dashpay://connect?v=2&fixture=1")).toBe(false);
  });

  it("isSecretConsoleInput detects commands carrying private keys or seeds", () => {
    expect(isSecretConsoleInput("signmessagewithprivkey cSecretKey hello")).toBe(true);
    expect(isSecretConsoleInput("  SIGNMESSAGEWITHPRIVKEY   cSecretKey")).toBe(true);
    expect(isSecretConsoleInput("/wallet/main importprivkey cSecretKey")).toBe(true);
    expect(isSecretConsoleInput("sethdseed true cSeed")).toBe(true);
    expect(isSecretConsoleInput("getblockchaininfo")).toBe(false);
    expect(isSecretConsoleInput("signmessage yAddr hello")).toBe(false);
    expect(isSecretConsoleInput("")).toBe(false);
  });
});
