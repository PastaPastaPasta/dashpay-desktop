import { describe, expect, it } from "vitest";
import { navigate, openActivity, openPayContact, openPayWallet, switchWallet, ui } from "./ui";

describe("the masternode Activity filter", () => {
  it("ends on a wallet switch, and stays while other pages are visited", () => {
    ui.set({ route: "activity", walletId: "a", activityFilter: { kind: "generated" } });
    switchWallet("b");
    expect(ui.get()).toMatchObject({ walletId: "b", activityFilter: null, detail: null });
    navigate("activity", { activityFilter: { kind: "txids", title: "t", txids: ["x"] } });
    expect(ui.get().activityFilter).toEqual({ kind: "txids", title: "t", txids: ["x"] });
    navigate("home");
    navigate("activity");
    expect(ui.get().activityFilter).toEqual({ kind: "txids", title: "t", txids: ["x"] });
  });
});

describe("Pay across navigation", () => {
  it("keeps its payee when the user leaves and comes back", () => {
    const payContact = { walletId: "a", identity: "i", contact: "c" };
    navigate("pay", { payContact });
    navigate("receive");
    navigate("pay");
    expect(ui.get().payContact).toEqual(payContact);
  });

  it("starts a fresh form for a payee picked elsewhere", () => {
    navigate("contacts");
    const links = ui.get().payLinks;
    openPayContact({ walletId: "a", identity: "i", contact: "d" });
    expect(ui.get()).toMatchObject({ route: "pay", payLinks: links + 1, payContact: { contact: "d" }, payPrefill: null, payCoins: null });
  });

  it("drops the coins of the last wallet on a wallet switch, and keeps a payment link", () => {
    const payPrefill = { address: "x", amount: null, label: null, message: null, username: null, memo: null };
    ui.set({ walletId: "a", payPrefill, payCoins: ["t:0"] });
    switchWallet("b");
    expect(ui.get()).toMatchObject({ payPrefill, payCoins: null });
  });

  it("drops the contact picked on Pay on a wallet switch", () => {
    ui.set({ walletId: "a", payContact: { walletId: "a", identity: "i", contact: "c" } });
    switchWallet("b");
    switchWallet("a");
    expect(ui.get().payContact).toBeNull();
  });

  it("keeps a picked target wallet across page navigation and clears it on wallet switch or fresh pay", () => {
    const links = ui.get().payLinks;
    openPayWallet({ walletId: "a", targetWalletId: "b" });
    expect(ui.get()).toMatchObject({ route: "pay", payLinks: links + 1, payWallet: { walletId: "a", targetWalletId: "b" }, payContact: null, payPrefill: null, payCoins: null });
    navigate("receive");
    navigate("pay");
    expect(ui.get().payWallet).toEqual({ walletId: "a", targetWalletId: "b" });
    switchWallet("b");
    expect(ui.get().payWallet).toBeNull();
  });
});

describe("openActivity", () => {
  it("shows the whole history, dropping a route filter", () => {
    navigate("activity", { activityFilter: { kind: "generated" } });
    navigate("home");
    openActivity({ detail: "tx" });
    expect(ui.get()).toMatchObject({ route: "activity", activityFilter: null, detail: "tx" });
  });
});
