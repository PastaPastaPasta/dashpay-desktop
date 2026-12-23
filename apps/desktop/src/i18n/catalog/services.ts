import type { Tree } from "../core";

export const services = {
  continue: "Continue",
  swap: {
    title: "Who sees your swap",
    detailsTitle: "Coins, amount and addresses",
    details: "When you sell, both can see them.",
    ipTitle: "Your IP address",
    ip: "Both see it once you open Swap.",
    publicTitle: "The swap is public",
    public: "Anyone can link your Dash to the other address.",
  },
  giftCards: {
    title: "Who sees your order",
    emailTitle: "Your email",
    email: "Goes to the seller you buy from.",
    emailPiggy: "Goes to the seller you buy from. PiggyCards also needs your name and US state.",
    orderTitle: "Your order and payment",
    order: "The same seller. Some also get a refund address.",
    ipTitle: "Your IP address",
    ip: "Every seller, even while you browse.",
    ipBitrefill: "Every seller, even while you browse. Bitrefill also sees your country.",
    choose: "Choose sellers",
  },
} satisfies Tree;
