// A phone sheet's title wraps at large text sizes and on narrow screens. Its last two words are drawn in a
// box of their own (`.sheet-title-end`), which moves to the next line whole, so a wrapped title of three
// words or more leaves no word alone on its last line. Where the two are wider than the sheet, the box
// breaks between them as any text does. A two-word title may always break between its words.

const LATIN = /[A-Za-z0-9]/;

/** `title` before its last two words, and those. The second is empty where they are not set apart: a title of
 * one or two words, and one a box would cut where the direction of its text runs on, inside a direction
 * isolate or between two Latin words of a right-to-left title. */
export function splitLastWords(title: string): [string, string] {
  const end = title.match(/[^ ]+ +[^ ]+ *$/);
  const head = title.slice(0, end?.index ?? 0);
  if (!end || !head.trim()) return [title, ""];
  let open = 0;
  for (const c of head) open += /[\u2066-\u2068]/.test(c) ? 1 : c === "\u2069" ? -1 : 0;
  const latin = /[\u0590-\u08ff]/.test(title) && LATIN.test(head.trim().split(/ +/).at(-1)!) && LATIN.test(end[0].split(" ")[0]);
  return open === 0 && !latin ? [head, end[0]] : [title, ""];
}
