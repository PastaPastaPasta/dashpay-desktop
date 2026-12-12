// dw-fixture-module: never in a production build (vite.config.ts, noFixtureModules).

import type { AppError } from "../api/generated/commands";
import type { HardwareReason, TrezorPrompt } from "../api/generated/types";
import type { Handlers } from "./handlers";
import type { World } from "./scenarios";

export interface FixtureTrezor {
  pin?: string;
  passphrase?: boolean;
  hidden?: boolean;
}

const TREZOR_OPERATIONS: ReadonlySet<string> = new Set(["trezor_account", "trezor_verify_address", "trezor_sign_message", "trezor_sign_psbt"]);

const MAX_BYTES = 50;

interface Operation {
  prompt: TrezorPrompt | null;
  rest: TrezorPrompt["kind"][];
  end(error?: AppError): void;
}

const operations = new Map<string, Operation>();
let promptSeq = 0;

const hardware = (reason: HardwareReason): AppError => ({ code: "hardware", message: reason, data: { kind: "hardware", reason } });

function next(op: Operation) {
  const kind = op.rest.shift();
  if (kind === undefined) {
    op.prompt = null;
    return op.end();
  }
  op.prompt = { promptId: `prompt-${++promptSeq}`, kind };
}

export function trezorPromptsFor(world: World, command: string, payload: unknown): Promise<void> | null {
  if (!TREZOR_OPERATIONS.has(command)) return null;
  const { operationId } = (payload ?? {}) as { operationId?: unknown };
  if (typeof operationId !== "string" || operationId === "" || operations.has(operationId)) {
    return Promise.reject<void>({ code: "invalid_argument", message: "the fixture needs a new Trezor operation id", data: null } satisfies AppError);
  }
  const device = world.settings.trezor;
  const rest: TrezorPrompt["kind"][] = [];
  if (device?.pin) rest.push("pin");
  if (device?.passphrase) rest.push(command === "trezor_account" ? "pairPassphrase" : "passphrase");
  if (rest.length === 0) return null;
  return new Promise<void>((resolve, reject) => {
    const op: Operation = {
      prompt: null,
      rest,
      end: (error) => {
        operations.delete(operationId);
        if (error) reject(error);
        else resolve();
      },
    };
    operations.set(operationId, op);
    next(op);
  });
}

function refusal(kind: TrezorPrompt["kind"], answer: string, confirmation: string | null, device: FixtureTrezor): HardwareReason | null {
  if (kind === "pin") {
    if (confirmation !== null || !/^[1-9]{1,50}$/.test(answer)) return "invalidInput";
    return answer === device.pin ? null : "wrongPin";
  }
  if (answer.includes("\0") || answer !== answer.normalize("NFKD") || new TextEncoder().encode(answer).length > MAX_BYTES) return "invalidInput";
  if (kind === "pairPassphrase") {
    if (answer === "") return confirmation === null ? null : "invalidInput";
    return confirmation === answer ? null : "passphraseMismatch";
  }
  if (confirmation !== null) return "invalidInput";
  return (answer !== "") === (device.hidden === true) ? null : "mismatch";
}

export function trezorHandlers(): Handlers {
  return {
    trezor_prompt: ({ operationId }) => {
      const prompt = operations.get(operationId)?.prompt;
      return prompt ? { ...prompt } : null;
    },
    trezor_reply: ({ operationId, promptId, answer, confirmation }, { world }) => {
      const op = operations.get(operationId);
      if (!op || op.prompt?.promptId !== promptId) return false;
      const { kind } = op.prompt;
      op.prompt = null;
      if (answer === null) {
        op.end(hardware("cancelled"));
        return true;
      }
      const device = world.settings.trezor ?? {};
      const refused = refusal(kind, answer, confirmation, device);
      if (refused) {
        op.end(hardware(refused));
        return true;
      }
      if (kind === "pairPassphrase") device.hidden = answer !== "";
      next(op);
      return true;
    },
  };
}
