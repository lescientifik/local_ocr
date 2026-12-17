// Build the class -> character table of a PP-OCR recogniser, keeping only what a French report can contain.
import { readFileSync } from 'node:fs';
const KEEP = /^[0-9A-Za-zÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸàâäçéèêëîïôöùûüÿŒœÆæ .,;:!?'"()\[\]{}<>≤≥=+\-–—±*/\\%°²³µμ&@#_|~^€$§«»’•·…↑↓▲▼×αβγ]$/u;
export function charset(yml) {
  const lines = readFileSync(yml, 'utf8').split(/\r?\n/), at = lines.findIndex(l => /character_dict:/.test(l)), all = [];
  for (const l of lines.slice(at + 1)) {
    const m = /^ *- (.*)$/.exec(l);
    if (!m) break;
    let c = m[1];
    if (/^'.*'$/s.test(c) && c.length > 1) c = c.slice(1, -1).replace(/''/g, "'");
    else if (/^".*"$/s.test(c) && c.length > 1) c = JSON.parse(c);
    all.push(c);
  }
  all.unshift(''); all.push(' ');
  return all.map((c, i) => (i === 0 || KEEP.test(c) ? c : undefined));
}
