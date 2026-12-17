// Speed of the engine's matrix products by shape, with 1 and 4 workers. usage: pwsh -NoProfile -File bench/pin.ps1 P node bench/kernels.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { guard } from './guard.mjs';
execFileSync('cargo', ['build', '--release', '--quiet', '--features', 'profile', '--target-dir', 'target/profile'], { cwd: 'engine', stdio: 'inherit' });
await guard('noyaux');
const b = await chromium.launch({ channel: 'chrome', args: ['--disable-gpu'] }), p = await b.newPage();
console.log(await p.evaluate(async code => {
  const body = `onmessage = async ({ data: bytes }) => {
    const { instance: { exports: e } } = await WebAssembly.instantiate(bytes, { env: { now: () => 0, record() {} } });
    const go = ([k, n, what], ms) => { const r = Math.ceil((what < 2 ? 3e8 : 1e8) / (what < 2 ? k * n : 30 * k)), t = performance.now(); let c = 0; while (performance.now() - t < ms) { e.bench_dense(k, n, what, r); c += r; } return c * 8 / (performance.now() - t); };
    onmessage = ({ data }) => { go(data, 80); postMessage(go(data, 160)); };
    postMessage(0);
  };`, url = URL.createObjectURL(new Blob([body])), bytes = Uint8Array.from(atob(code), c => c.charCodeAt(0));
  const ws = Array.from({ length: 4 }, () => new Worker(url)), ask = (x, m) => new Promise(r => { x.onmessage = e => r(e.data); x.postMessage(m); });
  await Promise.all(ws.map(x => ask(x, bytes)));
  let out = '';
  for (const [k, n] of [[48, 96], [96, 192], [192, 96], [192, 384], [384, 192], [384, 768], [768, 384], [576, 16], [192, 24]]) {
    out += `${k}->${n}`.padEnd(10);
    for (const threads of [1, 4]) for (const what of [0, 1, 2, 3]) {
      const px = (await Promise.all(ws.slice(0, threads).map(x => ask(x, [k, n, what])))).reduce((a, c) => a + c) * 1000;
      out += what < 2 ? `${(px * k * n / 1e9).toFixed(0)} GMAC/s${what ? ' (tout)' : ''}  `.padStart(16) : `${(px * (what === 2 ? k : n) / 1e9).toFixed(1)} G${what === 2 ? 'quant' : 'gelu'}/s `.padStart(14);
    }
    out += '\n';
  }
  return out;
}, readFileSync('engine/target/profile/wasm32-unknown-unknown/release/lecture_engine.wasm').toString('base64')));
await b.close();
