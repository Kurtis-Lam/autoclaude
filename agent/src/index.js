'use strict';
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const store = require('./store');
const T = require('./timeutil');
const chrome = require('./chrome');
const { Jobs } = require('./jobs');
const { Scheduler, validate, COOLDOWN } = require('./schedule');
const { pairingCode, lanUrls } = require('./pairing');
const power = require('./power');

const VERSION = '1.2.0';
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function start(opts = {}) {
  const d = store.load();
  if (opts.port) d.settings.port = opts.port;
  const sim = process.env.AUTOCLAUDE_SIM === '1'
    ? (job, jobs) => setTimeout(() => {
        jobs.claim(job.id);
        if (/limit/.test(job.message)) jobs.report(job.id, { status: 'failed', detail: 'limit-reached', data: { text: "You've hit your limit. Your limit will reset at 3:00 PM." } });
        else jobs.report(job.id, { status: 'done', detail: 'simulated' });
      }, 30)
    : null;
  const launch = (profile, url) => {
    power.holdAwake(300);
    power.wakeDisplay();
    chrome.launch(profile, url);
  };
  const jobs = new Jobs({ store, launch, sim });
  const waker = new power.Waker({ store });
  const scheduler = new Scheduler({ store, jobs, listProfiles: chrome.listProfiles });

  const nameOf = (dir) => {
    const p = chrome.listProfiles().find((x) => x.dir === dir);
    return p ? p.name : dir;
  };

  function send(res, code, obj, extra) {
    res.writeHead(code, Object.assign({
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Private-Network': 'true'
    }, extra || {}));
    res.end(JSON.stringify(obj));
  }

  function readBody(req) {
    return new Promise((ok, no) => {
      let s = '';
      req.on('data', (c) => { s += c; if (s.length > 1e5) { no(new Error('Body too large')); req.destroy(); } });
      req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { no(new Error('Invalid JSON')); } });
      req.on('error', no);
    });
  }

  function authed(req, url) {
    const h = req.headers.authorization || '';
    const t = h.startsWith('Bearer ') ? h.slice(7) : url.searchParams.get('token') || '';
    const a = Buffer.from(t);
    const b = Buffer.from(d.token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  function isLoopback(req) {
    const a = req.socket.remoteAddress || '';
    return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
  }

  function profileView(p, now) {
    const ls = d.lastSent[p.dir] || 0;
    const av = d.avail[p.dir] || null;
    const sessionActive = ls && now < ls + COOLDOWN;
    let status = 'unknown';
    if (av && av.canSend) status = 'can_send';
    else if (av && av.canSend === false) {
      const until = av.resetAt || av.at + COOLDOWN;
      status = now < until ? 'cant_send' : 'unknown';
    }
    return {
      dir: p.dir, name: p.name, email: p.email,
      avatar: p.pic ? p.pic.mtime : 0,
      avatarUrl: p.picUrl || '',
      status,
      checkedAt: av ? av.at : null,
      resetText: status === 'cant_send' && av ? av.resetText || '' : '',
      resetAt: status === 'cant_send' && av ? av.resetAt || null : null,
      lastSentAt: ls || null,
      nextAutoAllowedAt: sessionActive ? ls + COOLDOWN : null,
      lastResult: d.lastResult[p.dir] || null,
      busy: jobs.recent.some((j) => j.profile === p.dir && !j.finished)
    };
  }

  function buildState() {
    const now = Date.now();
    return {
      info: { id: d.deviceId, name: d.settings.name, platform: process.platform, version: VERSION, macs: power.macs() },
      power: waker.view(),
      now, tz: d.settings.tz,
      settings: d.settings,
      profiles: chrome.listProfiles().map((p) => profileView(p, now)),
      schedules: d.schedules,
      queue: d.queue.map((q) => ({ profile: q.profile, notBefore: q.notBefore, schedId: q.schedId })),
      jobs: jobs.recent.slice(0, 12).map((j) => jobs.view(j)),
      log: d.log.slice(0, 40)
    };
  }

  function resolveTargets(v) {
    const dirs = chrome.listProfiles().map((p) => p.dir);
    if (v === 'all') return dirs;
    if (Array.isArray(v) && v.length && v.every((x) => dirs.includes(x))) return v;
    return null;
  }

  function cleanMessage(m) {
    return typeof m === 'string' && m.trim().length > 0 && m.length <= 2000 ? m.trim() : null;
  }

  async function api(req, res, url, path) {
    const m = req.method;
    if (path === '/api/state' && m === 'GET') return send(res, 200, buildState());
    if (path === '/api/log' && m === 'GET') return send(res, 200, d.log);

    const am = path.match(/^\/api\/avatar\/(.+)$/);
    if (am && m === 'GET') {
      let dir = '';
      try { dir = decodeURIComponent(am[1]); } catch (e) {}
      const a = chrome.avatarBuffer(dir);
      if (!a) return send(res, 404, { error: 'No picture' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400', 'Access-Control-Allow-Origin': '*' });
      return res.end(a.data);
    }

    if (path === '/api/settings' && m === 'PUT') {
      const b = await readBody(req);
      const s = d.settings;
      if ('name' in b) { if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 60) return send(res, 400, { error: 'Invalid name' }); s.name = b.name.trim(); }
      if ('tz' in b) { if (typeof b.tz !== 'string' || !T.validTz(b.tz)) return send(res, 400, { error: 'Unknown time zone' }); s.tz = b.tz; }
      for (const k of ['model', 'effort']) {
        if (k in b) { if (typeof b[k] !== 'string' || !b[k].trim() || b[k].length > 40 || /["\\]/.test(b[k])) return send(res, 400, { error: 'Invalid ' + k }); s[k] = b[k].trim(); }
      }
      if ('defaultMessage' in b) { const mm = cleanMessage(b.defaultMessage); if (!mm) return send(res, 400, { error: 'Invalid default message' }); s.defaultMessage = mm; }
      for (const k of ['selectModel', 'requireEffort', 'closeWindow', 'keepAwake', 'wakeForSchedule']) if (k in b) s[k] = !!b[k];
      waker.force();
      if ('graceMinutes' in b) { const g = Number(b.graceMinutes); if (!(g >= 0 && g <= 720)) return send(res, 400, { error: 'Invalid grace' }); s.graceMinutes = g; }
      if ('publicUrl' in b) { if (typeof b.publicUrl !== 'string' || (b.publicUrl && !/^https?:\/\//.test(b.publicUrl))) return send(res, 400, { error: 'Invalid URL' }); s.publicUrl = b.publicUrl.trim(); }
      store.save();
      return send(res, 200, buildState());
    }

    if (path === '/api/schedules' && m === 'POST') {
      const b = await readBody(req);
      const targets = b.profiles === 'all' ? 'all' : resolveTargets(b.profiles);
      const msg = cleanMessage(b.message);
      if (!TIME_RE.test(b.time || '')) return send(res, 400, { error: 'Time must be HH:MM (24h)' });
      if (!msg) return send(res, 400, { error: 'Message is required (max 2000 chars)' });
      if (!targets) return send(res, 400, { error: 'Pick "all" or valid accounts' });
      const sc = { id: store.rid(), time: b.time, message: msg, profiles: targets, enabled: b.enabled !== false };
      const err = validate([...d.schedules, sc], chrome.listProfiles().map((p) => p.dir), nameOf);
      if (err) return send(res, 400, { error: err });
      d.schedules.push(sc);
      scheduler.markPast(sc);
      store.log(`Schedule added: ${sc.time}`);
      store.save();
      waker.force();
      return send(res, 200, buildState());
    }

    const sm = path.match(/^\/api\/schedules\/([a-f0-9]+)$/);
    if (sm) {
      const i = d.schedules.findIndex((x) => x.id === sm[1]);
      if (i < 0) return send(res, 404, { error: 'Schedule not found' });
      if (m === 'DELETE') {
        d.schedules.splice(i, 1);
        d.queue = d.queue.filter((q) => q.schedId !== sm[1]);
        store.save();
        waker.force();
        return send(res, 200, buildState());
      }
      if (m === 'PUT') {
        const b = await readBody(req);
        const sc = Object.assign({}, d.schedules[i]);
        if ('time' in b) { if (!TIME_RE.test(b.time || '')) return send(res, 400, { error: 'Time must be HH:MM (24h)' }); sc.time = b.time; }
        if ('message' in b) { const mm = cleanMessage(b.message); if (!mm) return send(res, 400, { error: 'Message is required' }); sc.message = mm; }
        if ('profiles' in b) { const t = b.profiles === 'all' ? 'all' : resolveTargets(b.profiles); if (!t) return send(res, 400, { error: 'Invalid accounts' }); sc.profiles = t; }
        if ('enabled' in b) sc.enabled = !!b.enabled;
        const next = d.schedules.slice();
        next[i] = sc;
        const err = validate(next, chrome.listProfiles().map((p) => p.dir), nameOf);
        if (err) return send(res, 400, { error: err });
        d.schedules[i] = sc;
        if ('time' in b || ('enabled' in b && sc.enabled)) scheduler.markPast(sc);
        store.save();
        waker.force();
        return send(res, 200, buildState());
      }
    }

    if (path === '/api/send' && m === 'POST') {
      const b = await readBody(req);
      const targets = resolveTargets(b.profiles || (b.profile ? [b.profile] : null));
      if (!targets) return send(res, 400, { error: 'Unknown account' });
      const msg = b.message === undefined ? d.settings.defaultMessage : cleanMessage(b.message);
      if (!msg) return send(res, 400, { error: 'Invalid message' });
      const ids = targets.map((p) => jobs.submit({ type: 'send', profile: p, message: msg, source: 'manual' }).id);
      return send(res, 200, { jobs: ids });
    }

    if ((path === '/api/check' || path === '/api/usage') && m === 'POST') {
      const b = await readBody(req);
      const targets = resolveTargets(b.profiles || (b.profile ? [b.profile] : null));
      if (!targets) return send(res, 400, { error: 'Unknown account' });
      const ids = targets.map((p) => jobs.submit({ type: 'check', profile: p, source: 'manual' }).id);
      return send(res, 200, { jobs: ids });
    }

    const jm = path.match(/^\/api\/jobs\/([a-f0-9]+)\/stop$/);
    if (jm && m === 'POST') {
      if (!jobs.cancel(jm[1])) return send(res, 404, { error: 'That task already finished' });
      return send(res, 200, buildState());
    }
    if (path === '/api/stop' && m === 'POST') {
      const n = jobs.cancelAll();
      d.queue = [];
      store.save();
      return send(res, 200, Object.assign(buildState(), { stopped: n }));
    }

    return send(res, 404, { error: 'Not found' });
  }

  async function pairPage(res) {
    let img = '';
    try { img = await require('qrcode').toDataURL(pairingCode(d), { margin: 1, width: 360, errorCorrectionLevel: 'M' }); } catch (e) {}
    const code = pairingCode(d);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><title>AutoClaude pairing</title>
<body style="font:16px system-ui;max-width:520px;margin:40px auto;padding:0 16px;color:#16222e">
<h2>${d.settings.name.replace(/</g, '&lt;')}</h2><p>Device ID <b style="font-size:22px;letter-spacing:1px">${d.deviceId}</b></p>
${img ? `<img src="${img}" width="320" height="320" alt="pairing QR">` : '<p>QR library missing. Use the code below.</p>'}
<p>In the AutoClaude app choose <b>Add device</b> and scan this code.</p>
<p>Or paste this pairing code:</p><textarea readonly rows="6" style="width:100%;font:12px monospace">${code}</textarea>
<p style="color:#555">Keep this page private: the code gives full control of this agent.</p></body>`);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      const path = url.pathname;
      if (req.method === 'OPTIONS') return send(res, 204, {});
      if (path === '/ping') return send(res, 200, { app: 'autoclaude', id: d.deviceId, name: d.settings.name });
      if (path === '/pair') return isLoopback(req) ? pairPage(res) : send(res, 403, { error: 'Open this page on the laptop itself' });
      if (path.startsWith('/ext/')) {
        if (!isLoopback(req)) return send(res, 403, { error: 'forbidden' });
        if (path === '/ext/job' && req.method === 'GET') {
          const id = url.searchParams.get('id') || '';
          if (jobs.isCancelled(id)) return send(res, 410, { error: 'cancelled' });
          const job = jobs.claim(id);
          return job ? send(res, 200, job) : send(res, 404, { error: 'No such job' });
        }
        if (path === '/ext/report' && req.method === 'POST') {
          const b = await readBody(req);
          const r = jobs.report(String(b.id || ''), b);
          return send(res, 200, { ok: !!r.ok, cancelled: !!r.cancelled });
        }
        return send(res, 404, { error: 'Not found' });
      }
      if (path.startsWith('/api/')) {
        if (!authed(req, url)) return send(res, 401, { error: 'Unauthorized' });
        return await api(req, res, url, path);
      }
      return send(res, 404, { error: 'Not found' });
    } catch (e) {
      return send(res, 500, { error: e.message });
    }
  });

  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${d.settings.port} is already in use (is AutoClaude already running?)` : e.message);
    process.exit(1);
  });
  server.listen(d.settings.port, '0.0.0.0', () => {
    store.log(`Agent ${d.deviceId} listening on ${lanUrls(d.settings.port, d.settings.publicUrl).join(', ') || 'localhost'}:${d.settings.port}`);
  });

  if (process.platform === 'darwin' && d.settings.keepAwake !== false && !opts.noCaffeinate) {
    try { spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore', detached: true }).unref(); } catch (e) {}
  }

  const tick = () => {
    try { scheduler.tick(); power.holdIfDue(d, Date.now()); waker.sync(Date.now()).catch(() => {}); }
    catch (e) { store.log('scheduler error: ' + e.message); }
  };
  const timer = setInterval(tick, 20e3);
  setTimeout(tick, 1500);
  if (!process.env.AUTOCLAUDE_SIM) power.advertise(d.settings.port, d.deviceId);

  return { server, jobs, scheduler, waker, timer, data: d, close: () => { clearInterval(timer); server.close(); } };
}

module.exports = { start };