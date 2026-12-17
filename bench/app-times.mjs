// Whole application from disk, PDF rendering included: time shown to the user for each engine.
// usage: node bench/app-times.mjs   (run alone)
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const local = u => (u.includes('jsdelivr') ? 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm' : `models/${/PaddlePaddle\/([^/]+)/.exec(u)[1]}/inference.onnx`);
const b = await chromium.launch({ channel: 'chrome', args: ['--disable-gpu'] }), ctx = await b.newContext(), p = await ctx.newPage();
await ctx.route(/huggingface|jsdelivr/, r => r.fulfill({ body: readFileSync(local(r.request().url())), headers: { 'access-control-allow-origin': '*' } }));
await p.goto('file:///' + resolve('dist/bilans.html').replaceAll('\\', '/'));
for (let round = 0; round < 3; round++) for (const [i, name] of ['optimisé', 'initial'].entries()) {
  await p.click('#openSettings'); await p.locator('#modes input').nth(i).check(); await p.click('dialog header button');
  await p.waitForTimeout(300);
  if (await p.isVisible('#setup')) { await p.click('#install'); await p.waitForSelector('#setup', { state: 'hidden' }); }
  await p.waitForTimeout(3000);
  for (const f of ['data/synth/00_ville.scan.pdf', 'data/synth/05_zebre.scan.pdf']) {
    if (await p.isVisible('#reset')) await p.click('#reset');
    await p.setInputFiles('#files', f); await p.click('#run'); await p.waitForFunction(() => !document.querySelector('#run').disabled);
    console.log(name, f.slice(11), await p.textContent('#status'));
  }
}
await b.close();
