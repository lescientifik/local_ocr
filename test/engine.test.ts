// The fast engine inside a page opened from disk in real Chrome, under the application's own security policy.
// Run "node tools/build-engine.mjs" first.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright-core';
import { bundle, endBundling, parts } from '../tools/bundle.mjs';
import { unstick } from '../src/words.ts';

interface Row { id: string; page: number; value: string; warnings: string[] }
const dir = mkdtempSync(join(tmpdir(), 'moteur-')), b64 = (f: string) => readFileSync(f).toString('base64');
let browser: Browser, page: Page;
const table = (pdf: string, turns = 0): Promise<Row[]> => page.evaluate(([p, t]) => (window as unknown as { table(p: string, t: number): Promise<Row[]> }).table(p as string, t as number), [b64(pdf), turns]);
const truth = (f: string) => (JSON.parse(readFileSync(f, 'utf8')) as { rows: { value: string }[] }).rows.map(r => r.value).sort();

before(async () => {
  const { pdfWorker, binaries } = await parts(), from = (f: string) => `engine/dist/${f}`;
  const data = { pdfWorker, binaries, worker: readFileSync(from('worker.js'), 'utf8'), chars: JSON.parse(readFileSync(from('chars.json'), 'utf8')), files: { code: b64(from('engine.wasm')), det: b64(from('det.bin')), light: b64(from('light.bin')), careful: b64(from('careful.bin')) } };
  const policy = /<meta http-equiv="Content-Security-Policy"[^>]*>/.exec(readFileSync('src/index.html', 'utf8'))![0];
  const code = `const DATA=${JSON.stringify(data)};\n${await bundle('test/engine-page.ts')}`.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3c!--');
  await endBundling();
  writeFileSync(join(dir, 'page.html'), `<!doctype html><meta charset="utf-8">${policy}<script>${code}</script>`);
  browser = await chromium.launch({ channel: 'chrome', args: ['--disable-gpu'] });
  page = await browser.newPage();
  await page.goto('file:///' + join(dir, 'page.html').replaceAll('\\', '/'));
});
after(async () => { await browser.close(); rmSync(dir, { recursive: true, force: true }); });

test('reads every printed value of a scan, from a page opened from disk', { timeout: 60000 }, async () => {
  assert.deepEqual((await table('data/synth/00_ville.scan.pdf')).map(r => r.value).sort(), truth('data/synth/00_ville.json'));
});

for (const [turns, name] of [[1, 'sideways'], [2, 'upside down']] as const) test(`a page scanned ${name} gives the same table`, { timeout: 60000 }, async () => {
  assert.deepEqual((await table('data/synth/00_ville.scan.pdf', turns)).map(r => r.value).sort(), truth('data/synth/00_ville.json'));
});

test('a pale underlined number is never shown truncated without a warning', { timeout: 60000 }, async () => {
  // The detector marks only a part of these two numbers; both readers then agree on "61" and "37".
  const rows = await table('data/synth_final2/34_parentheses.scan.pdf'), expected: Record<string, string> = { ca153: '161,5', ca199: '137,5' };
  for (const [id, value] of Object.entries(expected)) {
    const r = rows.find(r => r.id.replace(/[^a-z0-9]/g, '') === id);
    assert.ok(r, `${id} absent`);
    assert.ok(r.value === value || r.warnings.length > 0, `${id} : ${r.value} sans avertissement`);
  }
});

test('a number stuck to a cut unit is still a number', () => {
  const word = (text: string) => ({ text, conf: 1, x0: 0, x1: 100, y0: 0, y1: 10 });
  assert.deepEqual(unstick([word('30,0p'), word('B12'), word('4,28')]).map(w => w.text), ['30,0', 'p', 'B12', '4,28']);
});
