/** A typed decimal with "." for its point ("12,50" is "12.50"), or `null` for what is no plain decimal or could be two
 * numbers: "1,234" is 1234 to one reader and 1.234 to another, so it is refused, never guessed; "0,234" and "1234,567"
 * are clear. A point is always the point, as the app writes amounts in every language, except where the field stands
 * beside numbers grouped with points (`pointGroups`): there "1.234" is refused too. */
export function typedDecimal(text: string, pointGroups = false): string | null {
  const m = /^(\d*)(?:([.,])(\d*))?$/.exec(text.trim());
  if (!m) return null;
  const [, whole, mark, part] = m;
  if (mark === undefined) return whole;
  if ((mark === "," || pointGroups) && part.length === 3 && /^[1-9]\d{0,2}$/.test(whole)) return null;
  return `${whole}.${part}`;
}
