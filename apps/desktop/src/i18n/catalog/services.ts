import type { Tree } from "../core";

export const services = {
  continue: "Continue",
  swap: {
    title: "Before your first swap",
    lead: "Outside services make the swap. Here is what each one gets.",
    both: "Both",
    nearRole: "Buys and sells Dash",
    mayaRole: "Sells Dash only",
    compare: "When you sell, both can get these details, whichever one makes the swap.",
    public: "Swaps are public. Anyone can link your Dash to the other address.",
  },
  giftCards: {
    title: "Before your first gift card",
    lead: "Outside companies sell the cards. The one you buy from gets your order and:",
    all: "All sellers",
    public: "The seller can link your Dash payment to you.",
    choose: "Choose sellers",
  },
  gets: {
    coins: "Coins and amount",
    dashAddress: "Your Dash address",
    otherAddress: "The other coin's address",
    ip: "Your IP address",
    ipBrowsing: "Your IP address, even while you browse",
    name: "Your name",
    email: "Your email",
    state: "Your US state",
    country: "The country you shop in",
    refundAddress: "A Dash address for refunds",
  },
} satisfies Tree;
