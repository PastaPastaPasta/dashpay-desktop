// Whether this device was told who a swap or a gift card purchase goes through, per flow.

export type ServiceFlow = "swap" | "giftCards";

const key = (flow: ServiceFlow) => `dw.services.seen.${flow}`;

export function servicesSeen(flow: ServiceFlow): boolean {
  try {
    return localStorage.getItem(key(flow)) === "1";
  } catch {
    return false;
  }
}

export function setServicesSeen(flow: ServiceFlow) {
  try {
    localStorage.setItem(key(flow), "1");
  } catch {
    // Without storage the sheet shows again next time.
  }
}
