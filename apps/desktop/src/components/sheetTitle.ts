// A phone sheet's title wraps at large text sizes and on narrow screens. Its last two words are kept
// together (a no-break space), so a wrapped title of three words or more never leaves one word alone
// on its last line; a two-word title may still break between its words, since gluing them could leave
// it wider than the sheet.
export function keepLastWordsTogether(title: string): string {
  const words = title.trim().split(/ +/);
  if (words.length < 3) return title;
  const at = title.lastIndexOf(" ", title.trimEnd().length - 1);
  return `${title.slice(0, at)} ${title.slice(at + 1)}`;
}
