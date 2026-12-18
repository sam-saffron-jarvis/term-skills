const { webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async () => {
  const b = await webkit.launch({ executablePath: process.env.WEBKIT_PATH, timeout: 12000 });
  try {
    const p = await b.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      colorScheme: 'light',
      serviceWorkers: 'block',
    });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.setDefaultTimeout(9000);
    await p.goto(process.argv[2] + '?skills=weather', { waitUntil: 'domcontentloaded' });
    const w = p.locator('#termSkillsWindow');
    const L = (q) => w.locator(q);
    await L('#desc').waitFor();
    await L('#status .ok').waitFor();
    await p.screenshot({ path: 'tmp/webkit.png' });
    assert(await L('#app').evaluate((e) => e.scrollWidth <= e.clientWidth));
    await L('[data-a=files]:visible').first().tap();
    await L('[data-a=open][data-v="scripts/forecast.py"]:visible').first().tap();
    await L('.cm-content').waitFor();
    await L('.expand').tap();
    await L('#query').fill('wine');
    await L('.skill[data-v="wine-cellar"]').tap();
    await L('h1').filter({ hasText: 'wine-cellar' }).waitFor();
    await L('#desc').fill('Changed from WebKit');
    await L('[data-a=save]').tap();
    await L('.saved').waitFor();
    await L('.smallback').tap();
    await w.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    console.log('PASS WebKit touch layout, drawer, script, search, update, back to chat');
  } finally {
    await b.close();
  }
})().catch((err) => {
  console.error(err.message.slice(0, 460));
  process.exitCode = 1;
});
