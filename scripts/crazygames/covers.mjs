import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const specs = [
  { name: 'cover-landscape-1920x1080.png', w: 1920, h: 1080, col: false, fs: '190px', bh: '860px' },
  { name: 'cover-portrait-800x1200.png', w: 800, h: 1200, col: true, fs: '130px', bh: '640px' },
  { name: 'cover-square-800x800.png', w: 800, h: 800, col: true, fs: '92px', bh: '470px', oneLine: true },
];
for (const s of specs) {
  const p = await b.newPage({ viewport: { width: s.w, height: s.h } });
  await p.goto('http://127.0.0.1:5192/cover.html', { waitUntil: 'networkidle' });
  await p.evaluate((s) => {
    document.body.classList.toggle('col', s.col);
    document.body.style.setProperty('--fs', s.fs);
    document.body.style.setProperty('--bh', s.bh);
    if (s.oneLine) document.querySelector('h1').innerHTML = '<i>Brainrot</i> Chess';
    if (s.col) document.querySelector('h1').style.textAlign = 'center';
  }, s);
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: s.name });
  await p.close();
}
await b.close();
