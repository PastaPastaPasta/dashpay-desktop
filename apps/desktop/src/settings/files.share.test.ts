// A phone's share sheet decides whether a backup or a Core export went anywhere (`shared`): one
// that sent nothing out neither completes the backup reminder nor shows the export done; a
// computer (`null`) is as before.

import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IpcBackend } from "../api/tauri";
import { installFixture, type FixtureHandle } from "../fixture";
import { FIXTURE_PASSPHRASE as PASS, FIXTURE_WALLET_ID as A } from "../fixture/scenarios";
import { BackupModel, ExportModel } from "./files";

const completed = vi.hoisted(() => [] as string[]);
vi.mock("../app/backupReminder", () => ({ completeBackupReminder: (walletId: string) => void completed.push(walletId) }));

const AT = new Date(2026, 9, 6, 9, 5);

let fixture: FixtureHandle;
let b: IpcBackend;
beforeEach(() => {
  vi.stubGlobal("window", globalThis);
  fixture = installFixture({ scenario: "funded" });
  b = new IpcBackend("fixture", () => fixture.now, fixture.locale);
  completed.length = 0;
});
afterEach(() => {
  clearMocks();
  vi.unstubAllGlobals();
});

describe("a backup handed to the share sheet", () => {
  it.each([
    [true, [A]],
    [null, [A]],
    [false, []],
  ] as const)("shared %s: the reminder completes for %j", async (outcome, expected) => {
    fixture.world.settings.shareOutcome = outcome;
    const model = new BackupModel(b, () => AT);
    await model.backup(A, "Main", null, null);
    expect(model.error).toBeNull();
    expect(model.done?.shared).toBe(outcome);
    expect(completed).toEqual(expected);
  });
});

describe("a Core export handed to the share sheet", () => {
  it.each([true, null])("shared %s: the export is done", async (outcome) => {
    fixture.world.settings.shareOutcome = outcome;
    const model = new ExportModel(b, () => AT, A, "Main");
    await model.load();
    await model.export("dumpWallet", PASS);
    expect(model.step).toBe("done");
    expect(model.done?.shared).toBe(outcome);
  });

  it("sent nowhere (cancelled, or the sheet never showed): back to the choice, no error", async () => {
    fixture.world.settings.shareOutcome = false;
    const model = new ExportModel(b, () => AT, A, "Main");
    await model.load();
    await model.export("dumpWallet", PASS);
    expect(model.step).toBe("confirm");
    expect(model.done).toBeNull();
    expect(model.error).toBeNull();
    expect(fixture.calls).toContain("export_for_core");
  });
});
