// Print the text lines of a saved page. usage: node bench/lines.ts <file> <page> [regex]
import { readFileSync } from 'node:fs';
import { toLines } from '../src/parse.ts';
const [f, p, re = '.'] = process.argv.slice(2);
for (const l of toLines(JSON.parse(readFileSync(f, 'utf8')).pages[+p - 1].words)) {
  const s = l.words.map((w, i) => (i && w.x0 - l.words[i - 1].x1 > l.h * 0.75 ? '   ' : ' ') + w.text + (w.conf < 0.8 ? `{${w.conf.toFixed(2)}}` : '')).join('');
  if (new RegExp(re, 'i').test(s)) console.log(Math.round(l.cy), Math.round(l.x0), s);
}
