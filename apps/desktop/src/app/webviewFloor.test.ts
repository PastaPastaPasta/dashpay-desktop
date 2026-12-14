import { parse, type Node } from "acorn";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

// public/webview-floor.js runs before the bundle (index.html), on web views too old for it: it must
// itself be ES5, and it shows its line only on a phone whose web view lacks what the bundle needs.

const source = readFileSync(new URL("../../public/webview-floor.js", import.meta.url), "utf8");
const ANDROID = "Mozilla/5.0 (Linux; Android 11; sdk_gphone_x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/83.0.4103.106 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const DESKTOP = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)";

interface FakeElement {
  tag: string;
  style: Record<string, string>;
  attributes: Record<string, string>;
  children: (FakeElement | string)[];
  type?: string;
  onclick?: () => void;
  setAttribute(name: string, value: string): void;
  appendChild(child: FakeElement | string): void;
}

function element(tag: string): FakeElement {
  return {
    tag,
    style: {},
    attributes: {},
    children: [],
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    appendChild(child) {
      this.children.push(child);
    },
  };
}

const text = (e: FakeElement): string => e.children.map((c) => (typeof c === "string" ? c : text(c))).join("");

/** Runs the script in a fresh context: `ua`, and what the engine lacks. */
function run({ ua, syntax = true, toSorted = true, colorMix = true, dark = false }: { ua: string; syntax?: boolean; toSorted?: boolean; colorMix?: boolean; dark?: boolean }) {
  const body = element("body");
  const invoked: [string, unknown][] = [];
  const window: Record<string, unknown> = {
    CSS: { supports: (_: string, value: string) => colorMix || !value.startsWith("color-mix(") },
    matchMedia: (query: string) => ({ matches: dark && query === "(prefers-color-scheme: dark)" }),
    __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => (invoked.push([cmd, args]), Promise.resolve(null)) },
  };
  const context = createContext({
    window,
    navigator: { userAgent: ua },
    document: { body, createElement: element, createTextNode: (s: string) => s, addEventListener: () => {} },
  });
  if (!toSorted) runInContext("delete Array.prototype.toSorted", context);
  if (!syntax)
    runInContext("Function = function () { throw new SyntaxError(\"Unexpected token '='\"); }", context);
  runInContext(source, context);
  const page = body.children.find((c): c is FakeElement => typeof c !== "string" && c.attributes["data-testid"] === "webview-floor");
  const button = page?.children.find((c): c is FakeElement => typeof c !== "string" && c.tag === "button");
  return { flagged: window.__dwOldWebView === true, page, button, invoked };
}

/** The string the script hands `new Function`: the syntax it tests. */
function syntaxProbe(): string {
  const found: string[] = [];
  const literal = (n: Node): string | null =>
    n.type === "Literal" ? String((n as unknown as { value: unknown }).value) : n.type === "BinaryExpression" ? concat(n as unknown as { left: Node; right: Node }) : null;
  const concat = (n: { left: Node; right: Node }) => {
    const l = literal(n.left);
    const r = literal(n.right);
    return l === null || r === null ? null : l + r;
  };
  const walk = (n: unknown) => {
    if (!n || typeof n !== "object") return;
    const node = n as Node & { callee?: { name?: string }; arguments?: Node[] };
    if (node.type === "NewExpression" && node.callee?.name === "Function" && node.arguments?.length) {
      const s = literal(node.arguments[0]);
      if (s !== null) found.push(s);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else walk(value);
    }
  };
  walk(parse(source, { ecmaVersion: 5, sourceType: "script" }));
  expect(found).toHaveLength(1);
  return found[0];
}

describe("public/webview-floor.js", () => {
  it("is ES5 a too-old engine can run", () => {
    expect(() => parse(source, { ecmaVersion: 5, sourceType: "script" })).not.toThrow();
    // The control: a strict ES5 parse refuses what came after.
    expect(() => parse("let a = () => 1;", { ecmaVersion: 5, sourceType: "script" })).toThrow();
  });

  it("tests the bundle's newest syntax: WebView 83 (ES2020) cannot parse it, ES2022 can", () => {
    const probe = `(function () {${syntaxProbe()}})`;
    expect(() => parse(probe, { ecmaVersion: 2020, sourceType: "script" })).toThrow();
    expect(() => parse(probe, { ecmaVersion: 2022, sourceType: "script" })).not.toThrow();
  });

  it("on a capable Android web view: nothing shows and the app starts", () => {
    const r = run({ ua: ANDROID });
    expect(r.page).toBeUndefined();
    expect(r.flagged).toBe(false);
  });

  for (const [name, lacks] of [
    ["the bundle's syntax (WebView 83)", { syntax: false }],
    ["Array.prototype.toSorted (WebView 109)", { toSorted: false }],
    ["CSS color-mix()", { colorMix: false }],
  ] as const) {
    it(`an Android web view without ${name}: the update line and button, and no app`, () => {
      const r = run({ ua: ANDROID, ...lacks });
      expect(r.flagged).toBe(true);
      expect(r.page).toBeDefined();
      expect(text(r.page!)).toBe("Update Android System WebViewUpdate");
      expect(text(r.button!)).toBe("Update");
      expect(r.page!.style.position).toBe("fixed");
    });
  }

  it("the button opens the WebView's Play Store page through dw-app", () => {
    const r = run({ ua: ANDROID, toSorted: false });
    r.button!.onclick!();
    expect(r.invoked.at(-1)).toEqual(["open_project_link", { link: "webViewUpdate" }]);
  });

  it("sets the system bars' icons to match the page", () => {
    expect(run({ ua: ANDROID, syntax: false }).invoked).toEqual([["device_set_status_bar", { style: "dark" }]]);
    expect(run({ ua: ANDROID, syntax: false, dark: true }).invoked).toEqual([["device_set_status_bar", { style: "light" }]]);
    expect(run({ ua: ANDROID }).invoked).toEqual([]);
  });

  it("follows the phone's dark mode", () => {
    expect(run({ ua: ANDROID, syntax: false }).page!.style.background).toBe("#F7F7F7");
    expect(run({ ua: ANDROID, syntax: false, dark: true }).page!.style.background).toBe("#0D0D0F");
  });

  it("an old iOS web view: one line, no button", () => {
    const r = run({ ua: IPHONE, toSorted: false });
    expect(text(r.page!)).toBe("Update iOS");
    expect(r.button).toBeUndefined();
  });

  it("a desktop never shows it, whatever its engine", () => {
    const r = run({ ua: DESKTOP, syntax: false, toSorted: false, colorMix: false });
    expect(r.page).toBeUndefined();
    expect(r.flagged).toBe(false);
  });
});
