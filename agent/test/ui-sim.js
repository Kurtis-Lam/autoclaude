'use strict';
// Drives the phone UI (app/www) in headless Chromium against the real agent in simulation mode.
// NODE_PATH=$(npm root -g) node test/ui-sim.js [screenshot-dir]
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { chromium } = require('playwright');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acu-'));
process.env.AUTOCLAUDE_HOME = path.join(tmp, 'home');
process.env.AUTOCLAUDE_SIM = '1';
const chromeDir = path.join(tmp, 'chrome');
for (const d of ['Default', 'Profile 1', 'Profile 2']) fs.mkdirSync(path.join(chromeDir, d), { recursive: true });
fs.writeFileSync(path.join(chromeDir, 'Local State'), JSON.stringify({ profile: { info_cache: {
  Default: { name: 'Work', user_name: 'kurtis@work.example' }, 'Profile 1': { name: 'Personal', user_name: 'kurtis@example.com' }, 'Profile 2': { name: 'School', user_name: 'k@school.example' }
} } }));
process.env.AUTOCLAUDE_CHROME_DIR = chromeDir;
const { start } = require('../src/index');
const shots = process.argv[2] || path.join(tmp, 'shots');
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const www = path.join(__dirname, '..', '..', 'app', 'www');

(async () => {
  const app = start({ port: 0, noCaffeinate: true });
  await sleep(200);
  const port = app.server.address().port;
  app.data.settings.port = port;
  const web = http.createServer((q, r) => {
    let f = path.join(www, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
    if (!f.startsWith(www) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    const t = f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html';
    r.writeHead(200, { 'Content-Type': t }); r.end(fs.readFileSync(f));
  });
  await new Promise((ok) => web.listen(0, '127.0.0.1', ok));
  const webPort = web.address().port;

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const dev = [{ id: app.data.deviceId, name: 'Kurtis MacBook', token: app.data.token, urls: [`http://127.0.0.1:${port}`], macs: [], active: null }];
  await page.addInitScript((d) => { if (!localStorage.getItem('ac_devices')) localStorage.setItem('ac_devices', JSON.stringify(d)); }, dev);
  await page.goto(`http://127.0.0.1:${webPort}/`);
  await page.waitForSelector('.pill.on');
  await page.screenshot({ path: path.join(shots, '1-home.png') });

  await page.click('[data-a=open]');
  await page.waitForSelector('.acct');
  assert.strictEqual(await page.locator('.acct').count(), 3);
  assert.strictEqual(await page.locator('.acct .pill').first().innerText(), 'Not checked');
  await page.screenshot({ path: path.join(shots, '2-accounts-fresh.png'), fullPage: true });

  // Check one account -> becomes "Can send"
  await page.locator('.acct').nth(1).locator('[data-a=check]').click();
  await page.waitForFunction(() => document.querySelectorAll('.acct')[1].querySelector('.pill').innerText === 'Can send', null, { timeout: 15000 });
  console.log('ok  Check on one account -> "Can send"');

  // Send message sheet
  await page.locator('.acct').nth(0).locator('[data-a=send]').click();
  await page.waitForSelector('.sheet textarea');
  await page.screenshot({ path: path.join(shots, '3-send-sheet.png') });
  await page.fill('.sheet textarea', 'hi');
  await page.click('#m-go');
  await page.waitForFunction(() => document.querySelectorAll('.acct')[0].querySelector('.pill').innerText === 'Can send', null, { timeout: 15000 });
  console.log('ok  Send message -> "Can send"');

  // limit-reached account
  await page.locator('.acct').nth(2).locator('[data-a=send]').click();
  await page.fill('.sheet textarea', 'limit please');
  await page.click('#m-go');
  await page.waitForFunction(() => document.querySelectorAll('.acct')[2].querySelector('.pill').innerText === "Can't send", null, { timeout: 15000 });
  const txt = await page.locator('.acct').nth(2).innerText();
  assert.match(txt, /Resets .*3:00/);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(shots, '4-accounts-mixed.png'), fullPage: true });
  console.log('ok  limit -> "Can\'t send" with reset time');

  // Check all
  await page.click('.card [data-a=check][data-p="*"]');
  await page.waitForFunction(() => /3 can send/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {});

  // button sizes
  const hs = await page.$$eval('.btn', (b) => b.map((x) => Math.round(x.getBoundingClientRect().height)));
  console.log('button heights px:', [...new Set(hs)].sort().join(', '));
  assert.ok(hs.every((h) => h >= 32 && h <= 44), 'buttons should be medium sized');

  await page.click('[data-t=schedule]');
  await page.click('[data-a=sched-new]');
  await page.waitForSelector('#s-time');
  await page.fill('#s-time', '09:00');
  await page.screenshot({ path: path.join(shots, '5-schedule-sheet.png') });
  await page.click('#s-save');
  await page.waitForSelector('.timebig');
  await page.screenshot({ path: path.join(shots, '6-schedule.png'), fullPage: true });
  await page.click('[data-t=settings]');
  await page.screenshot({ path: path.join(shots, '7-settings.png'), fullPage: true });
  await page.click('[data-t=activity]');
  await page.screenshot({ path: path.join(shots, '8-activity.png'), fullPage: true });

  assert.deepStrictEqual(errors, []);
  await browser.close(); web.close(); app.close();
  console.log('ui-sim OK, screenshots in ' + shots);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });