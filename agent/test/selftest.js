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
const { parseReset, limitSnippet } = require('../src/limit');
const { start } = require('../src/index');
const { Jobs } = require('../src/jobs');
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
  assert.deepStrictEqual(r.body.profiles.map((p) => p.name), ['Personal', 'Work']);
  assert.ok(r.body.profiles.every((p) => p.connection === 'idle' && p.usage === null));

  assert.strictEqual((await call('/api/schedules', 'POST', { time: '09:00', profiles: [] })).code, 400);
  assert.strictEqual((await call('/api/schedules', 'POST', { time: '09:00', profiles: ['Default', 'Profile 1'] })).code, 200);

  await call('/api/send', 'POST', { profiles: ['Default'], message: 'ping' });
  await sleep(400);
  r = await call('/api/state');
  assert.strictEqual(r.body.profiles[1].connection, 'connected');
  assert.strictEqual(r.body.profiles[1].usage, 'available');

  await call('/api/send', 'POST', { profiles: ['Profile 1'], message: 'limit please' });
  await sleep(400);
  r = await call('/api/state');
  assert.strictEqual(r.body.profiles[0].usage, 'limited');
  assert.ok(r.body.profiles[0].resetAt);

  const bad = app.jobs.submit({ type: 'check', profile: 'Default' });
  app.jobs.finish(bad, false, 'Not logged in');
  r = await call('/api/state');
  assert.strictEqual(r.body.profiles[1].connection, 'disconnected');
  await sleep(300);

  app.jobs.recent.length = 0;
  app.data.fired = {};
  const tz = app.data.settings.tz;
  const t9 = T.zonedEpoch(T.parts(Date.now(), tz).date, 9, 0, tz);
  app.scheduler.tick(t9 + 60e3);
  app.scheduler.tick(t9 + 90e3);
  assert.strictEqual(app.jobs.recent.length, 2);
  assert.ok(app.jobs.recent.every((j) => j.message === 'hi' && j.model === 'Haiku' && j.effort === 'Low'));
  await sleep(300);

  r = await call('/api/send', 'POST', { profiles: ['Default'], message: 'x', model: 'sonnet', effort: 'max' });
  const sj = app.jobs.map.get(r.body.jobs[0]);
  assert.ok(sj.model === 'Sonnet' && sj.effort === 'Max');
  assert.strictEqual((await call('/api/send', 'POST', { profiles: ['Default'], model: 'Opus' })).code, 400);
  assert.strictEqual((await call('/api/send', 'POST', { profiles: ['Default'], effort: 'Ultra' })).code, 400);
  await sleep(300);
  r = await call('/api/settings', 'PUT', { model: 'Sonnet', effort: 'Extra' });
  assert.deepStrictEqual(r.body.settings, { model: 'Sonnet', effort: 'Extra', message: 'hi' });
  assert.strictEqual((await call('/api/settings', 'PUT', { model: 'Opus' })).code, 400);
  const dj = app.jobs.submit({ type: 'send', profile: 'Default' });
  assert.ok(dj.model === 'Sonnet' && dj.effort === 'Extra');
  await sleep(300);
  await call('/api/settings', 'PUT', { model: 'Haiku', effort: 'Low' });

  app.data.conn = {};
  r = await call('/api/check', 'POST', { profiles: 'all' });
  await sleep(200);
  const usageBefore = (await call('/api/state')).body.profiles.map((p) => [p.connection, p.usage]);
  r = await call('/api/reload', 'POST', {});
  assert.strictEqual(r.body.jobs.length, 2);
  await sleep(300);
  assert.ok(r.body.jobs.every((id) => app.jobs.map.get(id).type === 'reload' && app.jobs.map.get(id).status === 'done'));
  assert.deepStrictEqual((await call('/api/state')).body.profiles.map((p) => [p.connection, p.usage]), usageBefore);
  const launches = [];
  const paced = new Jobs({ store: { data: { settings: {}, lastResult: {}, lastSent: {}, avail: {} }, log() {}, save() {} }, launch: (profile) => launches.push({ profile, at: Date.now() }) });
  const batch = ['a', 'b', 'c'].map((profile) => paced.submit({ type: 'check', profile }));
  await sleep(2400);
  assert.strictEqual(launches.length, 3);
  assert.ok(launches[1].at - launches[0].at >= 990 && launches[2].at - launches[1].at >= 990);
  batch.forEach((j) => paced.cancel(j.id));
  await sleep(200);
  r = await call('/api/stop', 'POST', { source: 'all' });
  assert.ok(r.body.jobs.every((j) => j.status === 'done' || j.status === 'failed'));
  assert.ok(r.body.profiles.every((p) => p.connection === 'connected' && !p.busy));
  const one = app.jobs.submit({ type: 'send', profile: 'Default' });
  assert.strictEqual((await call(`/api/jobs/${one.id}/stop`, 'POST')).code, 200);
  assert.strictEqual((await call(`/api/jobs/${one.id}/stop`, 'POST')).code, 404);
  await sleep(300);

  const url = 'https://claude.ai/chat/0000aaaa-bbbb';
  const ext = (p, b, o = 'chrome-extension://test') => fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: o }, body: JSON.stringify(b) });
  assert.strictEqual((await ext('/ext/continue', { url, profile: 'Default', at: Date.now() }, 'https://example.com')).status, 403);
  assert.strictEqual((await ext('/ext/continue', { url, profile: 'Default', at: Date.now() })).status, 200);
  app.scheduler.tick(Date.now() + 1000);
  await sleep(400);
  assert.strictEqual((await call('/api/state')).body.continues[0].status, 'sent');
  assert.strictEqual((await (await ext('/ext/limit', { url, text: 'limit reached, resets in 2 hours' })).json()).scheduled, null);
  const lurl = 'https://claude.ai/chat/1111aaaa-bbbb';
  r = await (await ext('/ext/limit', { url: lurl, text: "You've hit your limit \u00b7 resets in 2 hr", title: 'My chat', profile: 'Default' })).json();
  assert.strictEqual(r.recorded, true);
  r = await call('/api/state');
  let dp = r.body.profiles.find((p) => p.dir === 'Default');
  assert.strictEqual(dp.connection, 'connected');
  assert.strictEqual(dp.usage, 'limited');
  assert.ok(dp.resetAt > Date.now() + 110 * 60e3 && dp.resetAt < Date.now() + 130 * 60e3);
  assert.strictEqual(dp.limitUrl, lurl);
  assert.strictEqual(dp.limitTitle, 'My chat');
  r = await call('/api/continues', 'POST', { profile: 'Default' });
  const ac = r.body.continues.find((c) => c.auto);
  assert.ok(ac && ac.url === lurl && ac.message === 'continue' && ac.status === 'pending');
  assert.ok(Math.abs(ac.at - (dp.resetAt + 60e3)) < 1500);
  r = await call('/api/continues', 'POST', { profile: 'Default' });
  assert.strictEqual(r.body.continues.filter((c) => c.auto && c.status === 'pending').length, 1);
  assert.strictEqual((await (await ext('/ext/limit', { url: lurl, text: 'limit reached', profile: 'Default' })).json()).scheduled > 0, true);
  app.data.avail['Profile 1'] = { canSend: true, at: Date.now() };
  assert.strictEqual((await call('/api/continues', 'POST', { profile: 'Profile 1' })).code, 400);
  assert.strictEqual((await call('/api/continues', 'POST', { profile: 'Nope' })).code, 400);
  app.data.avail['Profile 1'] = { canSend: false, at: Date.now(), resetAt: Date.now() + 3600e3 };
  r = await call('/api/continues', 'POST', { profile: 'Profile 1' });
  const nc = r.body.continues.find((c) => c.profile === 'Profile 1');
  assert.ok(nc && nc.url === null && nc.message === 'hi' && nc.auto);
  app.scheduler.tick(nc.at + 1000);
  await sleep(300);
  const fired = (await call('/api/state')).body.continues.filter((c) => c.auto && c.profile === 'Profile 1');
  assert.ok(fired.every((c) => c.status === 'sent'));
  assert.strictEqual((await call('/api/state')).body.profiles.find((p) => p.dir === 'Profile 1').usage, 'available');

  r = await call('/api/schedules', 'POST', { time: '12:00', profiles: ['Default'], message: 'good morning' });
  const msc = r.body.schedules.pop();
  assert.strictEqual(msc.message, 'good morning');
  assert.strictEqual((await call('/api/schedules', 'POST', { time: '12:00', profiles: ['Default'], message: '   ' })).code, 400);
  r = await call(`/api/schedules/${msc.id}`, 'PUT', { message: 'rise and shine' });
  assert.strictEqual(r.body.schedules.find((x) => x.id === msc.id).message, 'rise and shine');
  assert.strictEqual((await call(`/api/schedules/${msc.id}`, 'PUT', { message: '' })).code, 400);
  const t12 = T.zonedEpoch(T.parts(Date.now(), app.data.settings.tz).date, 12, 0, app.data.settings.tz);
  app.data.fired = {};
  app.scheduler.tick(t12 + 60e3);
  assert.ok(app.jobs.recent.some((j) => j.message === 'rise and shine' && j.source === 'schedule'));
  await sleep(300);
  await call(`/api/schedules/${msc.id}`, 'DELETE');

  r = await call('/api/settings', 'PUT', { name: 'Desk' });
  assert.strictEqual(r.body.info.name, 'Desk');
  r = await call('/api/schedules', 'POST', { time: '10:00', profiles: ['Default'], model: 'sonnet', effort: 'high' });
  assert.strictEqual(r.body.schedules.pop().model, 'Sonnet');

  r = await call('/api/profiles');
  assert.strictEqual(r.body.chosen, false);
  assert.deepStrictEqual(r.body.profiles.map((p) => p.included), [true, true]);
  assert.strictEqual((await call('/api/profiles', 'PUT', { profiles: [] })).code, 400);
  r = await call('/api/profiles', 'PUT', { profiles: ['Profile 1'] });
  assert.deepStrictEqual(r.body.profiles.map((p) => p.dir), ['Profile 1']);
  r = await call('/api/profiles');
  assert.strictEqual(r.body.chosen, true);
  assert.deepStrictEqual(r.body.profiles.map((p) => p.included), [true, false]);
  assert.strictEqual((await call('/api/schedules', 'POST', { time: '11:00', profiles: ['Default'] })).code, 400);
  r = await call('/api/profiles', 'PUT', { profiles: 'all' });
  assert.strictEqual(r.body.profiles.length, 2);

  app.close();
  console.log('selftest OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });