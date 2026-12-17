import type { Box, RecLine, Word } from './types.ts';

/** Digit groups of a text, with a unified decimal sign. */
const numbersIn = (s: string): string[] => s.replace(/(\d) ?[.,] ?(?=\d)/g, '$1,').match(/\d+(?:,\d+)?/g) ?? [];

/**
 * "30,0p" becomes "30,0" and "p": a unit cut short and stuck to its number must not hide the number,
 * or the table would silently show the next column instead.
 */
export function unstick(words: Word[]): Word[] {
  return words.flatMap(w => {
    const n = /^[<>]?\d+[.,]\d+(?=[A-Za-zµμ%])/.exec(w.text)?.[0].length;
    if (!n) return [w];
    const x = w.x0 + ((w.x1 - w.x0) * n) / w.text.length;
    return [{ ...w, text: w.text.slice(0, n), x1: x }, { ...w, text: w.text.slice(n), x0: x }];
  });
}

/** Cut a recognised line into words, keeping the horizontal position of each. */
export function splitWords(b: Box, l: RecLine): Word[] {
  const words: Word[] = [], h = b.y1 - b.y0;
  let cur: { t: string; a: number; z: number; c: number } | undefined;
  const flush = () => {
    if (cur) words.push({ text: cur.t, conf: cur.c, x0: Math.max(b.x0, cur.a - l.step), x1: Math.min(b.x1, cur.z + l.step), y0: b.y0, y1: b.y1 });
    cur = undefined;
  };
  l.chars.forEach((c, i) => {
    if (c === ' ') return flush();
    if (cur && l.xs[i] - cur.z > h * 0.95) flush();
    if (!cur) cur = { t: '', a: l.xs[i], z: l.xs[i], c: 1 };
    cur.t += c; cur.z = l.xs[i]; cur.c = Math.min(cur.c, l.confs[i]);
  });
  flush();
  if (l.second !== undefined) {
    // Two models agreeing on a number is strong evidence; a disagreement makes it doubtful.
    const other = numbersIn(l.second);
    for (const w of words) {
      const mine = numbersIn(w.text);
      if (!mine.length) continue;
      if (!mine.every(n => other.includes(n))) w.conf = Math.min(w.conf, 0.4);
      else if (w.conf >= 0.45) w.conf = Math.max(w.conf, 0.9);
    }
  }
  return words;
}
