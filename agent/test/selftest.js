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
const { Waker, Cycle, desiredWakes } = require('../src/power');
const store = require('../src/store');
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

  const app = start({ port: 0 });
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
  assert.ok(launches[1].at - launches[0].at >= 998 && launches[2].at - launches[1].at >= 998);
  assert.ok(launches[1].at - launches[0].at < 1060 && launches[2].at - launches[1].at < 1060);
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

  const stamps = [];
  const ends = [];
  const q = new Jobs({
    store: { data: { settings: {}, lastResult: {}, lastSent: {}, avail: {} }, log() {}, save() {} },
    launch: (profile) => {
      stamps.push({ profile, at: Date.now() });
      const j = q.recent.find((x) => x.profile === profile && !x.finished);
      setTimeout(() => { ends.push(Date.now()); q.finish(j, true, 'ok'); }, 150);
    }
  });
  const five = ['a', 'b', 'c', 'd', 'e'].map((profile) => q.submit({ type: 'send', profile, source: 'schedule' }));
  await sleep(1600);
  q.cancel(five[2].id);
  await sleep(4200);
  assert.deepStrictEqual(stamps.map((x) => x.profile), ['a', 'b', 'd', 'e']);
  for (let i = 1; i < stamps.length; i++) {
    assert.ok(stamps[i].at >= ends[i - 1], 'next send started before the previous one finished');
    const g = stamps[i].at - ends[i - 1];
    assert.ok(g >= 998 && g < 1060, 'gap ' + g);
  }
  five.forEach((j) => q.cancel(j.id));

  assert.strictEqual(typeof app.jobs.maybeRetry, 'undefined');
  const before = app.jobs.recent.length;
  const failing = app.jobs.submit({ type: 'send', profile: 'Default', source: 'schedule' });
  app.jobs.finish(failing, false, 'Message not confirmed as sent');
  await sleep(200);
  assert.strictEqual(app.jobs.recent.length, before + 1);
  r = await call('/api/state');
  assert.ok(r.body.errors.some((e) => /Message not confirmed/.test(e.msg)));
  r = await call('/api/errors', 'DELETE');
  assert.deepStrictEqual(r.body.errors, []);

  const calls = [];
  const fakeStore = { data: store.data, log() {}, save() {}, error: (w, m) => calls.push(['error', w, m]) };
  const when = Date.UTC(2026, 11, 14, 9, 0);
  const sdata = { settings: { tz: 'UTC' }, schedules: [{ id: 'aa', time: '09:00', enabled: true, profiles: 'all' }], continues: [{ id: 'cc', status: 'pending', at: when + 3600e3 }], fired: {}, wakeEvents: [] };
  const wakes = desiredWakes(sdata, when - 6 * 3600e3);
  assert.ok(wakes.includes(when - 120e3) && wakes.includes(when + 3600e3 - 120e3));
  const wcalls = [];
  const wk = new Waker({ store: { data: sdata, save() {}, error: (w, m) => wcalls.push(m) }, run: async (a) => { wcalls.push(a.join(' ')); throw new Error('boom'); } });
  wk.status.supported = true;
  await wk.sync(when - 6 * 3600e3);
  const n1 = wcalls.length;
  assert.ok(n1 > 1 && wk.status.ok === false);
  await wk.sync(when - 6 * 3600e3 + 20e3);
  assert.strictEqual(wcalls.length, n1);

  const mk = (idleNow, base) => {
    const log = [];
    const jobsFake = { recent: [] };
    const sd = { settings: { tz: 'UTC' }, schedules: [{ id: 'aa', time: '09:00', enabled: true }], continues: [], fired: {} };
    let idleVal = base;
    const c = new Cycle({
      store: { data: sd, log() {}, save() {}, error: (w, m) => log.push('error:' + m) },
      jobs: jobsFake,
      deps: { enabled: true, pmset: async (a) => { log.push('pmset ' + a.join(' ')); }, idle: async () => idleVal, sleepNow: async () => { log.push('sleep'); }, caffeinate: (a) => { log.push('caff'); return { kill() { log.push('kill'); } }; } }
    });
    return { c, log, jobsFake, sd, setIdle: (v) => { idleVal = v; } };
  };
  let m1 = mk(0, 3600);
  await m1.c.tick(when - 10 * 60e3);
  assert.strictEqual(m1.c.active, false);
  await m1.c.tick(when - 150e3);
  assert.strictEqual(m1.c.active, true);
  assert.ok(m1.log.includes('pmset -a disablesleep 1'));
  m1.sd.fired['2026-12-14|aa'] = true;
  m1.jobsFake.recent.push({ finished: false, source: 'schedule' });
  await m1.c.tick(when + 10e3);
  assert.strictEqual(m1.c.active, true);
  m1.jobsFake.recent[0].finished = true;
  m1.jobsFake.recent[0].finishedAt = when + 25e3;
  await m1.c.tick(when + 30e3);
  assert.strictEqual(m1.c.active, true);
  m1.setIdle(3600 + 210);
  await m1.c.tick(when + 60e3);
  assert.strictEqual(m1.c.active, false);
  assert.ok(m1.log.includes('pmset -a disablesleep 0') && m1.log.includes('sleep') && m1.c.last.slept);
  assert.ok(!m1.log.some((x) => x.startsWith('error')));

  const m2 = mk(0, 3600);
  await m2.c.tick(when - 150e3);
  m2.sd.fired['2026-12-14|aa'] = true;
  m2.setIdle(5);
  await m2.c.tick(when + 60e3);
  await m2.c.tick(when + 100e3);
  assert.strictEqual(m2.c.active, false);
  assert.ok(m2.log.includes('pmset -a disablesleep 0') && !m2.log.includes('sleep') && !m2.c.last.slept);

  const m3 = mk(0, 3600);
  m3.c.pmset = async () => { throw new Error('sudo: a password is required'); };
  m3.c.sleepNow = async () => { throw new Error('nope'); };
  await m3.c.tick(when - 150e3);
  m3.sd.fired['2026-12-14|aa'] = true;
  m3.setIdle(4000);
  await m3.c.tick(when + 60e3);
  await m3.c.tick(when + 100e3);
  assert.ok(m3.log.filter((x) => x.startsWith('error')).length >= 2 && m3.c.active === false);

  // Repeat ("keep continuing until done") flow: send -> check in 5h -> unfinished continues -> finished stops
  const rurl = 'https://claude.ai/chat/2222aaaa-bbbb';
  r = await (await ext('/ext/limit', { url: rurl, text: "You've hit your limit. Resets in 2 hr", title: 'Long task', profile: 'Default' })).json();
  assert.strictEqual(r.recorded, true);
  r = await call('/api/continues', 'POST', { profile: 'Default', repeat: true, message: 'unfinished' });
  const rc = r.body.continues.find((c) => c.url === rurl);
  assert.ok(rc && rc.repeat === true && rc.phase === 'send' && rc.status === 'pending');
  app.scheduler.tick(rc.at + 1000);
  await sleep(300);
  let rcState = (await call('/api/state')).body.continues.find((c) => c.id === rc.id);
  assert.strictEqual(rcState.status, 'pending');
  assert.strictEqual(rcState.phase, 'check');
  assert.strictEqual(rcState.rounds, 1);
  assert.ok(rcState.at > Date.now() + 4.9 * 3600e3 && rcState.at < Date.now() + 5.1 * 3600e3);
  // 5h check finds session unfinished -> continues again and schedules next 5h check
  app.scheduler.tick(rcState.at + 1000);
  await sleep(300);
  rcState = (await call('/api/state')).body.continues.find((c) => c.id === rc.id);
  assert.strictEqual(rcState.status, 'pending');
  assert.strictEqual(rcState.phase, 'check');
  assert.strictEqual(rcState.rounds, 2);
  // 5h check finds session finished -> stops and does not reschedule
  rc.message = 'done now';
  app.data.continues.find((c) => c.id === rc.id).message = 'done now';
  app.scheduler.tick(rcState.at + 1000);
  await sleep(300);
  rcState = (await call('/api/state')).body.continues.find((c) => c.id === rc.id);
  assert.strictEqual(rcState.status, 'sent');
  assert.strictEqual(rcState.phase, 'done');
  assert.strictEqual(rcState.detail, 'Session finished');

  app.close();
  console.log('selftest OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });