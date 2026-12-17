// Page sets of the engine benchmark. A set is a list of { doc, truth, pages }.
import { readFileSync } from 'node:fs';
const series = s => JSON.parse(readFileSync(`bench/out/pages/${s}/index.json`, 'utf8')).map(d => ({ ...d, doc: `${s}-${d.doc}` }));
const pick = (s, re) => series(s).filter(d => re.test(d.doc));
/** First page only, for a quick look at many layouts. */
const first = docs => docs.map(d => ({ ...d, pages: d.pages.slice(0, 1) }));

/** Two-page document read first, engine cold: the usual case for a user. */
export const COLD = () => pick('synth', /08_ville/);

export function pages(name) {
  // Screening: the 8 synthetic layouts with various scan qualities, and 4 genuine excerpts.
  if (name === 'tri') return [...first(pick('synth', /0[0-7]_/)), ...pick('real', /nfs_normale_bureau|lipides_fax|hepatique_perturbe_bureau|nfs_anemie_pale/)];
  // Half of it, for sessions that include the original engine on a busy machine.
  if (name === 'demi') return [...first(pick('synth', /0[0257]_/)), ...pick('real', /nfs_normale_bureau|lipides_fax/)];
  // "serie" or "serie:2/5" (second of five chunks).
  const [, s, part, of] = /^([\w]+)(?::(\d+)\/(\d+))?$/.exec(name), all = series(s);
  return part ? all.filter((_, i) => i % of === part - 1) : all;
}
