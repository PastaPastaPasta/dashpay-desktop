// Whether the user agreed, on this device, to a flow's outside services: Swap's (NEAR Intents, Maya
// Protocol) and gift cards' (the sellers). Until then nothing is sent to them: the screens ask first
// (screens/services/ServicesSheet.tsx), and `asks` refuses every call that would reach one.

import { useSyncExternalStore } from "react";
import type { AppError } from "../api/generated/types";

export type ServiceFlow = "swap" | "giftCards";

const key = (flow: ServiceFlow) => `dw.services.agreed.${flow}`;
const askedKey = (flow: ServiceFlow) => `dw.services.asked.${flow}`;
/** What this run knows, whether or not storage keeps it. */
const kept = new Set<string>();
const listeners = new Set<() => void>();

function read(name: string): boolean {
  if (kept.has(name)) return true;
  try {
    return localStorage.getItem(name) === "1";
  } catch {
    return false;
  }
}

function write(name: string) {
  kept.add(name);
  try {
    localStorage.setItem(name, "1");
  } catch {
    // Without storage it is asked again on the next start.
  }
  for (const l of listeners) l();
}

export const servicesAgreed = (flow: ServiceFlow) => read(key(flow));
export const agreeToServices = (flow: ServiceFlow) => write(key(flow));

/** Whether the flow asked by itself once: after a no, only pressing something asks again. */
export const servicesAsked = (flow: ServiceFlow) => read(askedKey(flow));
export const setServicesAsked = (flow: ServiceFlow) => write(askedKey(flow));

export function useServicesAgreed(flow: ServiceFlow): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => servicesAgreed(flow),
  );
}

/** `call`, refused before it leaves the page until the user agreed to `flow`'s services. */
export function asks<A extends unknown[], T>(flow: ServiceFlow, call: (...args: A) => Promise<T>): (...args: A) => Promise<T> {
  return (...args) =>
    servicesAgreed(flow) ? call(...args) : Promise.reject({ code: "invalid_argument", message: "Agree to the services first.", data: null } satisfies AppError);
}
