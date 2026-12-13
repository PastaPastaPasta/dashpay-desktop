import { expect, type Locator } from "@playwright/test";

// The acceptance test for the shared grouped-list row (styles/compact-list.css `ph-item`): one height
// family, one inset for the glyph tile and the text, one value style, one chevron edge, and a
// hairline that starts where the text starts and runs to the card's edge. Measured in CSS px from
// the row's own card, mirrored for a right-to-left page.

export type GroupedRow = {
  id: string;
  height: number;
  /** Distances from the card's start edge (its left, or its right when right-to-left). */
  icon: number | null;
  text: number;
  /** The hairline's start and end from the card's start and end edges; null on a group's first row. */
  hairline: { start: number; end: number } | null;
  /** The first visible row of its group (or of a card nested in it). */
  first: boolean;
  /** The chevron's end from the card's end edge. */
  chevron: number | null;
  /** The chevron is drawn mirrored (it points left). */
  chevronMirrored: boolean | null;
  rtl: boolean;
  titleSize: number;
  value: { size: number; color: string } | null;
  secondary: string;
};

const GROUP = ".ph-group, .settings-card, .more-group";
/** A card nested in a group starts its own run of rows (Settings ▸ Wallets' wallet and Remove cards). */
const RUN = `${GROUP}, .settings-wallet-actions, .settings-wallet-danger`;

/** Every visible shared row under `root`, measured against its card. */
export async function groupedRows(root: Locator): Promise<GroupedRow[]> {
  return root.evaluate((el, [group, run]) => {
    const rtl = document.documentElement.dir === "rtl";
    const visible = (e: Element | null) => !!e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
    const probe = document.createElement("span");
    probe.style.color = "var(--dw-role-text-secondary)";
    document.body.append(probe);
    const secondary = getComputedStyle(probe).color;
    probe.remove();
    return [...el.querySelectorAll<HTMLElement>(".ph-item")]
      .filter((row) => visible(row) && row.closest(group))
      .map((row, i, all) => {
        const card = row.closest(group)!.getBoundingClientRect();
        const runOf = row.closest(run);
        const first = !all.slice(0, i).some((other) => other.closest(run) === runOf);
        const r = row.getBoundingClientRect();
        const fromStart = (b: DOMRect) => (rtl ? card.right - b.right : b.left - card.left);
        const fromEnd = (b: DOMRect) => (rtl ? b.left - card.left : card.right - b.right);
        const icon = row.querySelector(":scope > .more-row-icon");
        const title = row.querySelector<HTMLElement>(".ph-item-title")!;
        const chevron = row.querySelector(":scope > .ph-item-chevron");
        const value = row.querySelector<HTMLElement>(":scope > .ph-item-value");
        const before = getComputedStyle(row, "::before");
        const drawn = before.content !== "none" && before.content !== "" && before.borderTopStyle !== "none";
        const left = r.left + parseFloat(before.left);
        const right = r.right - parseFloat(before.right);
        const hairline = drawn ? { start: rtl ? card.right - right : left - card.left, end: rtl ? left - card.left : card.right - right } : null;
        return {
          id: row.dataset.testid ?? `row #${i}`,
          height: r.height,
          icon: visible(icon) ? fromStart(icon!.getBoundingClientRect()) : null,
          text: fromStart(title.getBoundingClientRect()),
          hairline,
          first,
          chevron: visible(chevron) ? fromEnd(chevron!.getBoundingClientRect()) : null,
          chevronMirrored: visible(chevron) && !chevron!.classList.contains("more-row-external") ? /^matrix\(-1,/.test(getComputedStyle(chevron!).transform.replace(/\s/g, "")) : null,
          rtl,
          titleSize: parseFloat(getComputedStyle(title).fontSize),
          value: visible(value) ? { size: parseFloat(getComputedStyle(value!).fontSize), color: getComputedStyle(value!).color } : null,
          secondary,
        };
      });
  }, [GROUP, RUN] as const);
}

/** The spec: at least 52 high; tile at 16, text at 58 after a tile or at 16; hairline from the
 * text to the card's edge; chevron ending 16 from the edge; value at the title's size, secondary. */
export function expectGroupedRows(rows: GroupedRow[], tolerance = 1) {
  expect(rows.length, "rows measured").toBeGreaterThan(0);
  for (const r of rows) {
    expect(r.height, `${r.id}: height`).toBeGreaterThanOrEqual(52 - 0.5);
    if (r.icon !== null) expect(Math.abs(r.icon - 16), `${r.id}: tile at ${r.icon}`).toBeLessThanOrEqual(tolerance);
    const text = r.icon !== null ? 58 : 16;
    expect(Math.abs(r.text - text), `${r.id}: text at ${r.text}, not ${text}`).toBeLessThanOrEqual(tolerance);
    expect(r.hairline === null, `${r.id}: ${r.first ? "a group's first row has no hairline" : "a hairline above every other row"}`).toBe(r.first);
    if (r.hairline) {
      expect(Math.abs(r.hairline.start - r.text), `${r.id}: hairline starts at ${r.hairline.start}, text at ${r.text}`).toBeLessThanOrEqual(tolerance);
      expect(Math.abs(r.hairline.end), `${r.id}: hairline ends ${r.hairline.end} short of the card`).toBeLessThanOrEqual(tolerance);
    }
    if (r.chevron !== null) expect(Math.abs(r.chevron - 16), `${r.id}: chevron ends ${r.chevron} from the edge`).toBeLessThanOrEqual(tolerance);
    // At the row's inline end, pointing the reading direction: mirrored right to left only.
    if (r.chevronMirrored !== null) expect(r.chevronMirrored, `${r.id}: chevron points ${r.chevronMirrored ? "left" : "right"}`).toBe(r.rtl);
    if (r.value) {
      expect(r.value.size, `${r.id}: value size`).toBe(r.titleSize);
      expect(r.value.color, `${r.id}: value colour`).toBe(r.secondary);
    }
  }
}
