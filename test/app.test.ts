// The built page, opened from disk in real Chrome as on the target computer. Run "npm run build" first.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type BrowserContext, type Page } from 'playwright-core';

const profile = mkdtempSync(join(tmpdir(), 'bilans-')), url = 'file:///' + resolve('dist/bilans.html').replaceAll('\\', '/');
let ctx: BrowserContext, page: Page;
const launch = async () => { ctx = await chromium.launchPersistentContext(profile, { channel: 'chrome', args: ['--disable-gpu'], permissions: ['clipboard-read', 'clipboard-write'] }); page = ctx.pages()[0] ?? await ctx.newPage(); };
const local = (u: string) => (u.includes('jsdelivr') ? 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm' : `models/${/PaddlePaddle\/([^/]+)/.exec(u)![1]}/inference.onnx`);
async function read(...files: string[]): Promise<void> {
  await page.setInputFiles('#files', files);
  await page.click('#run');
  await page.waitForFunction(() => !(document.querySelector('#run') as HTMLButtonElement).disabled);
}
before(launch);
after(async () => { await ctx.close(); rmSync(profile, { recursive: true, force: true }); });

/** Tick one of the engines in the settings. */
async function choose(name: string): Promise<void> {
  await page.click('#openSettings');
  await page.getByRole('radio', { name: new RegExp(`^${name} (?:\\(recommandé\\) ?)?(?=[A-Z0-9])`) }).check();
  await page.click('dialog header button');
}
const ready = (name: string) => page.waitForFunction(n => document.querySelector('#engine')!.textContent!.endsWith(n.toLowerCase()), name);
const values = () => page.locator('td.val input').evaluateAll(all => all.map(i => (i as HTMLInputElement).value).sort());
const printed = (f: string) => (JSON.parse(readFileSync(f, 'utf8')) as { rows: { value: string }[] }).rows.map(r => r.value).sort();

test('works offline from the very first launch, with nothing to download', { timeout: 60000 }, async () => {
  await ctx.setOffline(true);
  await page.goto(url);
  await ready('Moteur optimisé');
  assert.equal(await page.isVisible('#setup'), false);
  await read('data/synth/00_ville.scan.pdf');
  assert.deepEqual(await values(), printed('data/synth/00_ville.json'));
  await ctx.setOffline(false);
});

test('the original engine can be chosen: installed once, kept after a restart, and it reads the same values', { timeout: 120000 }, async () => {
  await ctx.route(/huggingface|jsdelivr/, r => r.fulfill({ body: readFileSync(local(r.request().url())), headers: { 'access-control-allow-origin': '*' } }));
  await choose('Moteur initial');
  await page.click('#install');
  await page.waitForSelector('#setup', { state: 'hidden', timeout: 60000 });
  await ctx.close();
  await launch();
  await ctx.setOffline(true);
  await page.goto(url);
  await ready('Moteur initial');
  assert.equal(await page.isVisible('#setup'), false);
  await read('data/synth/00_ville.scan.pdf');
  assert.match((await page.textContent('#status'))!, /\(moteur initial\)$/);
  assert.deepEqual(await values(), printed('data/synth/00_ville.json'));
});

test('switching back to the optimised engine needs no reload', { timeout: 60000 }, async () => {
  await choose('Moteur optimisé');
  await ready('Moteur optimisé');
  await page.click('#run');
  await page.waitForFunction(() => document.querySelector('#status')!.textContent!.includes('moteur optimisé'));
  assert.deepEqual(await values(), printed('data/synth/00_ville.json'));
});

test('the favourites are ready to paste after a reading', async () => {
  await page.click('#copy');
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^Bio du 22\/07\/2026 : Hb 12,3 g\/dL ; GB 13,39 G\/L/);
});

test('favourites chosen in the settings survive a reload', { timeout: 60000 }, async () => {
  await page.click('#openSettings');
  await page.fill('#search', 'ferritine');
  await page.check('#favs input');
  await page.reload();
  await page.click('#openSettings');
  await page.fill('#search', 'ferritine');
  assert.equal(await page.isChecked('#favs input'), true);
  await page.click('dialog header button');
});

test('warns when the files seem to belong to two patients', { timeout: 120000 }, async () => {
  await read('data/synth/00_ville.scan.pdf', 'data/synth/07_minmax.scan.pdf');
  assert.equal(await page.isVisible('#mixed'), true);
});
