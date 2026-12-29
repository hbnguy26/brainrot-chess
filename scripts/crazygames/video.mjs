import { chromium } from 'playwright';
const [name, w, h] = [process.argv[2], +process.argv[3], +process.argv[4]]; const z = 1.5;
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: Math.round(w / z), height: Math.round(h / z) + 88 }, recordVideo: { dir: 'vid-' + name, size: { width: Math.round(w / z), height: Math.round(h / z) + 88 } } });
const p = await ctx.newPage();
await p.goto('http://127.0.0.1:5191/index.html', { waitUntil: 'networkidle' });
await p.evaluate(() => document.fonts.ready);
await p.waitForTimeout(1200);
for (const preset of ['Everyone is a Queen', 'Horse Pawns', 'Upside Down', 'Horse Kingdom']) {
  await p.getByText(preset, { exact: true }).click();
  await p.waitForTimeout(900);
}
await p.getByText('Play the bot').click();
await p.getByRole('button', { name: 'Play', exact: true }).click();
await p.waitForTimeout(900);
const sq = p.locator('.board button');
let rng = 11; const rand = (n) => { rng = (rng * 1103515245 + 12345) % 2147483648; return rng % n; };
const t0 = Date.now();
while (Date.now() - t0 < 12000) {
  for (let tries = 0; tries < 80; tries++) {
    const i = rand(64);
    if (!(await sq.nth(i).locator('.piece.w').count())) continue;
    await sq.nth(i).click();
    const dots = p.locator('.board button:has(.dot), .board button:has(.ring)');
    const n = await dots.count();
    if (!n) continue;
    await p.waitForTimeout(500);
    const caps = p.locator('.board button:has(.ring)');
    await ((await caps.count()) ? caps.first() : dots.nth(rand(n))).click();
    break;
  }
  await p.getByText('White to move').waitFor({ timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(500);
}
await ctx.close(); await b.close();
