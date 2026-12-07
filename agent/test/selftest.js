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
const { parseReset, limitSnippet } = require('../src/limit');
const { start } = require('../src/index');
const power = require('../src/power');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  assert.strictEqual(T.zonedEpoch('2026-03-08', 12, 0, 'America/New_York'), Date.UTC(2026, 2, 8, 16, 0));
  assert.strictEqual(T.zonedEpoch('2026-12-06', 0, 0, 'Asia/Hong_Kong'), Date.UTC(2026, 11, 5, 16, 0));
  assert.strictEqual(T.parts(Date.UTC(2026, 11, 5, 16, 30), 'Asia/Hong_Kong').date, '2026-12-06');

  const nowT = Date.UTC(2026, 11, 6, 2, 0);
  const r1 = parseReset("You've hit your limit. Your limit will reset at 3:00 PM.", nowT, 'Asia/Hong_Kong');
  assert.strictEqual(r1.resetAt, T.zonedEpoch('2026-12-06', 15, 0, 'Asia/Hong_Kong'));
  const r2 = parseReset('Usage limit reached. Resets in 2 hours 30 minutes', nowT, 'Asia/Hong_Kong');
  assert.strictEqual(r2.resetAt, nowT + 150 * 60e3);
  assert.strictEqual(parseReset('Something else entirely', nowT, 'UTC').resetAt, null);
  assert.ok(limitSnippet("Sorry. You've reached your usage limit until later"));
  assert.strictEqual(limitSnippet('How can I help you today?'), null);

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
  assert.strictEqual(w.status, 'can_send');
  assert.ok(w.nextAutoAllowedAt - w.lastSentAt === 5 * 3600e3);

  r = await call('/api/check', 'POST', { profiles: ['Profile 1'] });
  assert.strictEqual(r.code, 200);
  await sleep(500);
  r = await call('/api/state');
  assert.strictEqual(r.body.profiles[1].status, 'can_send');
  assert.ok(r.body.profiles[1].checkedAt);

  app.jobs.recent.length = 0;
  r = await call('/api/send', 'POST', { profile: 'Profile 1', message: 'limit please' });
  await sleep(500);
  r = await call('/api/state');
  const lim = r.body.profiles[1];
  assert.strictEqual(lim.status, 'cant_send');
  assert.ok(lim.resetAt > Date.now() - 1000);
  assert.match(lim.resetText, /3:00/);
  app.data.avail['Profile 1'].resetAt = Date.now() - 1000;
  r = await call('/api/state');
  assert.strictEqual(r.body.profiles[1].status, 'unknown');

  app.data.lastSent = {};
  app.jobs.recent.length = 0;
  r = await call('/api/send', 'POST', { profiles: 'all', message: 'x' });
  const [, j2] = r.body.jobs;
  r = await call(`/api/jobs/${j2}/stop`, 'POST');
  assert.strictEqual(r.code, 200);
  await sleep(400);
  r = await call('/api/state');
  const jv = r.body.jobs.find((j) => j.id === j2);
  assert.ok(jv.cancelled);
  assert.strictEqual(jv.status, 'failed');
  assert.ok(r.body.profiles.find((p) => p.dir === 'Default').lastSentAt);
  assert.ok(!r.body.profiles.find((p) => p.dir === 'Profile 1').lastSentAt);
  assert.strictEqual((await call(`/api/jobs/${j2}/stop`, 'POST')).code, 404);
  const ext = (p, m = 'GET', b) => fetch(`http://127.0.0.1:${port}${p}`, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  assert.strictEqual((await ext(`/ext/job?id=${j2}`)).status, 410);
  let er = await (await ext('/ext/report', 'POST', { id: j2, status: 'heartbeat' })).json();
  assert.strictEqual(er.cancelled, true);
  await ext('/ext/report', 'POST', { id: j2, status: 'done', detail: 'sent' });
  r = await call('/api/state');
  assert.ok(r.body.profiles.find((p) => p.dir === 'Profile 1').lastSentAt);

  app.jobs.recent.length = 0;
  r = await call('/api/send', 'POST', { profiles: 'all', message: 'y' });
  r = await call('/api/stop', 'POST');
  assert.ok(r.body.stopped >= 1);
  assert.ok(r.body.jobs.every((j) => j.status === 'done' || j.status === 'failed'));
  await sleep(300);

  r = await call('/api/state');
  assert.ok(Array.isArray(r.body.info.macs));
  assert.strictEqual(r.body.power.supported, process.platform === 'darwin');

  const hk = { settings: { tz: 'Asia/Hong_Kong', wakeLeadMinutes: 2 }, queue: [], schedules: [
    { id: 'a', time: '06:00', enabled: true }, { id: 'b', time: '11:00', enabled: false } ] };
  const nowHk = T.zonedEpoch('2026-12-06', 5, 0, 'Asia/Hong_Kong');
  const wk = power.desiredWakes(hk, nowHk, 2);
  assert.deepStrictEqual(wk, [T.zonedEpoch('2026-12-06', 5, 58, 'Asia/Hong_Kong'), T.zonedEpoch('2026-12-07', 5, 58, 'Asia/Hong_Kong')]);
  assert.deepStrictEqual(power.desiredWakes(hk, T.zonedEpoch('2026-12-06', 5, 59, 'Asia/Hong_Kong'), 1), []);
  assert.match(power.pmsetDate(new Date(2026, 11, 6, 5, 58, 0).getTime()), /^12\/06\/26 05:58:00$/);

  const calls = [];
  const fake = { data: { settings: { tz: 'Asia/Hong_Kong', wakeLeadMinutes: 2, wakeForSchedule: true }, schedules: hk.schedules, queue: [], wakeEvents: [] }, save() {}, log() {} };
  const wkr = new power.Waker({ store: fake, run: async (a) => { calls.push(a); return ''; } });
  wkr.status.supported = true;
  await wkr.sync(nowHk);
  assert.strictEqual(calls.filter((c) => c[1] === 'wake').length, 3);
  assert.strictEqual(wkr.status.ok, true);
  const before = calls.length;
  await wkr.sync(nowHk + 1000);
  assert.strictEqual(calls.length, before);
  fake.data.schedules = [];
  wkr.force();
  await wkr.sync(nowHk + 2000);
  assert.strictEqual(calls.filter((c) => c[1] === 'cancel').length, 3);
  fake.data.schedules = hk.schedules;
  const bad = new power.Waker({ store: fake, run: async () => { const e = new Error('x'); e.stderr = 'sudo: a password is required'; throw e; } });
  bad.status.supported = true;
  await bad.sync(nowHk);
  assert.strictEqual(bad.status.ok, false);
  assert.match(bad.status.detail, /wake-setup/);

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