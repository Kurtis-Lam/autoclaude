'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-'));
process.env.AUTOCLAUDE_HOME = path.join(tmp, 'home');
process.env.AUTOCLAUDE_SIM = '1';
const chromeDir = path.join(tmp, 'chrome');
fs.mkdirSync(path.join(chromeDir, 'Default'), { recursive: true });
fs.mkdirSync(path.join(chromeDir, 'Profile 1'), { recursive: true });
fs.writeFileSync(path.join(chromeDir, 'Local State'), JSON.stringify({ profile: { info_cache: {
  Default: { name: 'Work', user_name: 'a@example.com' }, 'Profile 1': { name: 'Personal', user_name: 'b@example.com' }
} } }));
process.env.AUTOCLAUDE_CHROME_DIR = chromeDir;

const T = require('../src/timeutil');
const { validate } = require('../src/schedule');
const { parseUsage } = require('../src/usage');
const { start } = require('../src/index');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  assert.strictEqual(T.zonedEpoch('2026-03-08', 12, 0, 'America/New_York'), Date.UTC(2026, 2, 8, 16, 0));
  assert.strictEqual(T.zonedEpoch('2026-12-06', 0, 0, 'Asia/Hong_Kong'), Date.UTC(2026, 11, 5, 16, 0));
  assert.strictEqual(T.parts(Date.UTC(2026, 11, 5, 16, 30), 'Asia/Hong_Kong').date, '2026-12-06');

  const u = parseUsage('Plan usage limits Current session Resets in 2 hr 10 min 100% used Weekly limits Resets Thu 9:00 AM 12% used');
  assert.strictEqual(u.session.percentUsed, 100);
  assert.ok(u.limitReached);

  const nm = (x) => x;
  assert.ok(validate([{ enabled: true, time: '01:00', profiles: 'all' }, { enabled: true, time: '05:59', profiles: 'all' }], ['A'], nm));
  assert.strictEqual(validate([{ enabled: true, time: '01:00', profiles: 'all' }, { enabled: true, time: '06:00', profiles: 'all' }, { enabled: true, time: '11:00', profiles: 'all' }, { enabled: true, time: '16:00', profiles: 'all' }], ['A'], nm), null);
  assert.ok(validate([{ enabled: true, time: '01:00', profiles: 'all' }, { enabled: true, time: '06:00', profiles: 'all' }, { enabled: true, time: '11:00', profiles: 'all' }, { enabled: true, time: '16:00', profiles: 'all' }, { enabled: true, time: '21:00', profiles: 'all' }], ['A'], nm));

  const app = start({ port: 0, noCaffeinate: true });
  await sleep(200);
  const port = app.server.address().port;
  app.data.settings.port = port;
  const H = { Authorization: 'Bearer ' + app.data.token, 'Content-Type': 'application/json' };
  const call = async (p, m = 'GET', b) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined });
    return { code: r.status, body: await r.json() };
  };

  assert.strictEqual((await fetch(`http://127.0.0.1:${port}/api/state`)).status, 401);
  assert.strictEqual((await fetch(`http://127.0.0.1:${port}/ping`)).status, 200);

  let r = await call('/api/state');
  assert.deepStrictEqual(r.body.profiles.map((p) => p.name), ['Work', 'Personal']);
  assert.match(r.body.info.id, /^AC-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  r = await call('/api/schedules', 'POST', { time: '09:00', message: 'hi', profiles: 'all' });
  assert.strictEqual(r.code, 200);
  r = await call('/api/schedules', 'POST', { time: '12:00', message: 'hi', profiles: 'all' });
  assert.strictEqual(r.code, 400);
  assert.match(r.body.error, /5 hours/);
  r = await call('/api/schedules', 'POST', { time: '14:00', message: 'second', profiles: ['Profile 1'] });
  assert.strictEqual(r.code, 200);

  r = await call('/api/send', 'POST', { profile: 'Default', message: 'ping' });
  assert.strictEqual(r.code, 200);
  await sleep(400);
  r = await call('/api/state');
  const w = r.body.profiles.find((p) => p.dir === 'Default');
  assert.ok(w.lastSentAt);
  assert.strictEqual(w.status, 'session_active');
  assert.ok(w.sessionEstimatedEndAt - w.lastSentAt === 5 * 3600e3);

  r = await call('/api/usage', 'POST', { profiles: 'all' });
  await sleep(600);
  r = await call('/api/state');
  assert.strictEqual(r.body.profiles[1].usage.session.percentUsed, 37);

  app.data.schedules = [];
  app.data.lastSent = {};
  app.data.queue = [];
  app.data.fired = {};
  app.jobs.recent.length = 0;
  app.data.schedules.push({ id: 'aaaaaa', time: '09:00', message: 'hi', profiles: 'all', enabled: true });
  const tz = app.data.settings.tz;
  const day = T.parts(Date.now(), tz).date;
  const t9 = T.zonedEpoch(day, 9, 0, tz);
  app.data.lastSent.Default = t9 - 3600e3;
  app.scheduler.tick(t9 + 60e3);
  assert.strictEqual(app.data.queue.length, 1);
  assert.strictEqual(app.data.queue[0].profile, 'Default');
  assert.strictEqual(app.data.queue[0].notBefore, t9 - 3600e3 + 5 * 3600e3);
  assert.strictEqual(app.jobs.recent.filter((j) => j.profile === 'Profile 1').length, 1);
  app.scheduler.tick(t9 + 60e3);
  assert.strictEqual(app.jobs.recent.filter((j) => j.profile === 'Profile 1').length, 1);

  app.data.queue = [];
  app.data.fired = {};
  app.scheduler.tick(t9 + 2 * 3600e3 + 61 * 60e3);
  assert.strictEqual(app.data.queue.length, 0);

  app.close();
  console.log('selftest OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
