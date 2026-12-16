import { describe, expect, it, vi } from "vitest";
import type { QrMatrix } from "../api/generated/types";
import { encodeQrPngFallback, qrImageFilename, qrPngDataUrl, renderQrPng, saveQrImage } from "./qrExport";

const SAMPLE: QrMatrix = {
  size: 3,
  modules: [true, false, true, false, true, false, true, false, true],
};

describe("QR image export (#1420)", () => {
  it("builds a clean PNG filename from the address", () => {
    expect(qrImageFilename("yTestAddress1234567890")).toBe("dash-qr-yTestAddress1234.png");
    expect(qrImageFilename("///")).toBe("dash-qr-payment.png");
  });

  it("encodes a valid PNG header, IHDR dimensions, and IEND trailer", async () => {
    const png = encodeQrPngFallback(SAMPLE, 4);
    expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    // (3 + 2 * 4 quiet) * 4px = 44x44
    expect(view.getUint32(16)).toBe(44);
    expect(view.getUint32(20)).toBe(44);
    expect(new TextDecoder().decode(png.slice(png.length - 8, png.length - 4))).toBe("IEND");

    const rendered = await renderQrPng(SAMPLE, "yTestAddress");
    expect([...rendered.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  });

  it("saves the QR PNG via saveFileAs with purpose qrImage", async () => {
    const saveFileAs = vi.fn(async () => "/tmp/dash-qr-yTestAddress.png");
    const saved = await saveQrImage({ saveFileAs }, SAMPLE, "yTestAddress");
    expect(saved).toBe("/tmp/dash-qr-yTestAddress.png");
    expect(saveFileAs).toHaveBeenCalledTimes(1);
    const [purpose, name, b64] = saveFileAs.mock.calls[0] as unknown as [string, string, string];
    expect(purpose).toBe("qrImage");
    expect(name).toBe("dash-qr-yTestAddress.png");
    const decoded = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    expect([...decoded.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  });

  it("builds a valid data:image/png;base64 URL synchronously for drag-out", () => {
    const url = qrPngDataUrl(SAMPLE);
    expect(url.startsWith("data:image/png;base64,")).toBe(true);
    const decoded = Uint8Array.from(atob(url.slice("data:image/png;base64,".length)), (c) => c.charCodeAt(0));
    expect([...decoded.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  });
});
