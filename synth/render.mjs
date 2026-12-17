// Print every synthetic HTML report to PDF with the installed Chrome.
import { chromium } from 'playwright-core';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
const dir = process.argv[2] ?? 'data/synth', b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage();
for (const f of readdirSync(dir).filter(f => f.endsWith('.html'))) {
  await p.goto('file:///' + resolve(dir, f).replaceAll('\\', '/'));
  await p.pdf({ path: `${dir}/${f.replace('.html', '.digital.pdf')}`, preferCSSPageSize: true, printBackground: true });
}
await b.close();
