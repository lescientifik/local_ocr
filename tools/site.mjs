// Static demo site for GitHub Pages: node tools/site.mjs -> site/index.html (demo page), site/bilans.html (download)
// and site/licences.txt (THIRD_PARTY_NOTICES.md).
// Needs only the committed dist/bilans.html and site/exemples/ (fictitious reports); run by .github/workflows/pages.yml.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { EXAMPLES, demoPage } from './examples.mjs';

for (const name of Object.values(EXAMPLES)) if (!existsSync(`site/exemples/${name}.pdf`)) throw new Error(`Exemple absent : site/exemples/${name}.pdf`);
writeFileSync('site/index.html', demoPage(readFileSync('dist/bilans.html', 'utf8')));
copyFileSync('dist/bilans.html', 'site/bilans.html');
copyFileSync('THIRD_PARTY_NOTICES.md', 'site/licences.txt');
console.log('site/ prêt :', Object.keys(EXAMPLES).length, 'exemples fictifs');
