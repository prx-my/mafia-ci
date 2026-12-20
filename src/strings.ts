/** `text` without its trailing slashes, in linear time (no regex backtracking). */
export function trimTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === "/") end--;
  return text.slice(0, end);
}

/** Plain UTF-16 code unit order, the order `Array.prototype.sort()` uses by default. */
export function byCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
