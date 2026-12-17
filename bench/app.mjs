// Drive the built page from disk (file://) in real Chrome, like a user would. Writes screenshots to bench/out.
import { chromium } from 'playwright-core';
import { resolve } from 'node:path';
import { rmSync } from 'node:fs';
const profile = resolve('bench/out/profile');
if (!process.argv.includes('--keep')) rmSync(profile, { recursive: true, force: true });
const mobile = process.argv.includes('--mobile');
const open = () => chromium.launchPersistentContext(profile, { channel: 'chrome', args: ['--disable-gpu'], viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
let ctx = await open(), p = ctx.pages()[0] ?? await ctx.newPage();
const watch = p => { p.on('pageerror', e => console.log('PAGE ERROR', e.message)); p.on('console', m => ['error', 'warning'].includes(m.type()) && console.log('CONSOLE', m.text().slice(0, 300))); };
watch(p);
const url = 'file:///' + resolve('dist/bilans.html').replaceAll('\\', '/'), tag = mobile ? 'm' : 'd';
await p.goto(url); await p.waitForTimeout(800);
await p.screenshot({ path: `bench/out/${tag}1.png` });
const files = process.argv.slice(2).filter(a => !a.startsWith('--'));
for (const f of files) {
  await p.setInputFiles('#files', f.split('+')); await p.click('#run');
  await p.waitForFunction(() => !document.querySelector('#run').disabled && document.querySelector('#runBar').hidden, null, { timeout: 180000 });
  console.log(f, '->', await p.textContent('#status'), '|', await p.locator('tbody tr:not(.group)').count(), 'lignes');
  await p.click('#copy'); console.log('  copié :', await p.evaluate(() => navigator.clipboard.readText()));
  await p.waitForTimeout(200); await p.screenshot({ path: `bench/out/${tag}2.png` });
  await p.locator('td.see button').nth(2).click(); await p.locator('tr.proof').scrollIntoViewIfNeeded(); await p.screenshot({ path: `bench/out/${tag}3.png` });
  await p.click('#openSettings'); await p.waitForTimeout(200); await p.screenshot({ path: `bench/out/${tag}4.png` }); await p.click('dialog header button');
  await p.click('#reset');
}
await ctx.close();
