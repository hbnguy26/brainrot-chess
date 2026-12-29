// Builds ai-level-1.html from template.html and data.json (made by ml/src/explainer-data.ts).
//   node docs/explainer/build.mjs
import fs from 'node:fs';
const dir = new URL('.', import.meta.url);
const t = fs.readFileSync(new URL('template.html', dir), 'utf8');
const data = fs.readFileSync(new URL('data.json', dir), 'utf8').trim();
fs.writeFileSync(new URL('ai-level-1.html', dir), t.replace('__DATA__', data));
