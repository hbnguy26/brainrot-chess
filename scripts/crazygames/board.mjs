import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
await p.goto('http://127.0.0.1:5191/index.html', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(1500);
await p.getByText('Horse Kingdom').click();
await p.getByText('Play the bot').click();
await p.getByRole('button', { name: 'Play', exact: true }).click();
await p.waitForTimeout(800);
const sq = p.locator('.board button');
let rng = 7; const rand = (n) => { rng = (rng * 1103515245 + 12345) % 2147483648; return rng % n; };
for (let mv = 0; mv < 7; mv++) {
  for (let tries = 0; tries < 60; tries++) {
    const i = rand(64);
    const has = await sq.nth(i).locator('.piece.w').count();
    if (!has) continue;
    await sq.nth(i).click();
    const dots = p.locator('.board button:has(.dot), .board button:has(.ring)');
    const n = await dots.count();
    if (!n) continue;
    await dots.nth(rand(n)).click();
    break;
  }
  await p.waitForTimeout(300);
  await p.getByText('White to move').waitFor({ timeout: 30000 }).catch(() => {});
}
await p.locator('.board').screenshot({ path: 'board.png' });
await p.screenshot({ path: 'full.png' });
await b.close();
