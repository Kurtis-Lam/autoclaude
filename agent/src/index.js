'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const nodePath = require('path');
const store = require('./store');
const T = require('./timeutil');
const chrome = require('./chrome');
const { Jobs, MODELS, EFFORTS, pick } = require('./jobs');
const { Scheduler } = require('./schedule');
const { pairingCode, lanUrls } = require('./pairing');
const power = require('./power');
const { parseReset } = require('./limit');

const VERSION = '2.10.0';
const FALLBACK_RESET = 5 * 3600e3;
const CHECK_INTERVAL = 5 * 3600e3;
const STILL_RUNNING_INTERVAL = 3600e3;
const CHAT_RE = /^https:\/\/claude\.ai\/chat\/[A-Za-z0-9-]{8,64}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const EXT_DIR = nodePath.join(__dirname, '..', '..', 'extension');

function extensionStamp(dir = EXT_DIR) {
  const hash = crypto.createHash('sha256');
  const walk = (folder) => {
    for (const name of fs.readdirSync(folder).sort()) {
      if (name.startsWith('.')) continue;
      const file = nodePath.join(folder, name);
      if (fs.statSync(file).isDirectory()) walk(file);
      else hash.update(nodePath.relative(dir, file).replace(/\\/g, '/')).update(fs.readFileSync(file));
    }
  };
  try { walk(dir); } catch (e) { return ''; }
  return hash.digest('hex').slice(0, 16);
}

function start(opts = {}) {
  const d = store.load();
  if (opts.port !== undefined) d.settings.port = opts.port;
  d.settings.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (const c of d.continues) if (c.status === 'running') Object.assign(c, { status: 'failed', detail: 'AutoClaude restarted during the send', doneAt: Date.now() });
  const sim = process.env.AUTOCLAUDE_SIM === '1'
    ? (job, jobs) => setTimeout(() => {
      jobs.claim(job.id);
      if (/limit/.test(job.message)) jobs.report(job.id, { status: 'failed', detail: 'limit-reached', data: { text: "You've hit your limit. Your limit will reset at 3:00 PM." } });
      else if (job.type === 'continue-check') jobs.report(job.id, { status: 'done', detail: /unfinished/.test(job.message) ? 'continued' : 'session-finished' });
      else jobs.report(job.id, { status: 'done', detail: 'simulated' });
    }, 30)
    : null;
  const launch = (profile, url) => chrome.launch(profile, url);
  const onFinish = (job, ok, now) => {
    const c = job.continueId && d.continues.find((x) => x.id === job.continueId);
    if (!c) return;
    if (!c.repeat) {
      Object.assign(c, { status: ok ? 'sent' : 'failed', detail: ok ? '' : job.detail, doneAt: now });
      return;
    }
    if (job.cancelled) {
      Object.assign(c, { status: 'failed', detail: job.detail || 'Stopped from the app', doneAt: now });
      return;
    }
    if (!ok && job.detail === 'limit-reached') {
      const av = d.avail[job.profile];
      const nextAt = ((av && av.resetAt) || now + FALLBACK_RESET) + 60e3;
      Object.assign(c, {
        status: 'pending',
        phase: 'send',
        at: Math.max(nextAt, now + 60e3),
        detail: 'Limit reached again; scheduled after reset',
        doneAt: undefined
      });
      waker.force();
      return;
    }
    if (ok && job.detail === 'session-finished') {
      Object.assign(c, { status: 'sent', phase: 'done', detail: 'Session finished', doneAt: now });
      return;
    }
    if (ok && job.detail === 'still-running') {
      Object.assign(c, {
        status: 'pending',
        phase: 'check',
        at: now + STILL_RUNNING_INTERVAL,
        detail: 'Session still running; checking again in 1h',
        doneAt: undefined
      });
      waker.force();
      return;
    }
    if (ok && c.url) {
      const rounds = (c.rounds || 0) + 1;
      Object.assign(c, {
        status: 'pending',
        phase: 'check',
        at: now + CHECK_INTERVAL,
        rounds,
        detail: `Continued (${rounds}); checking again in 5h`,
        doneAt: undefined
      });
      waker.force();
      return;
    }
    Object.assign(c, { status: ok ? 'sent' : 'failed', detail: ok ? '' : job.detail, doneAt: now });
  };
  const visibleProfiles = () => {
    const all = chrome.listProfiles();
    const inc = d.settings.included;
    return Array.isArray(inc) ? all.filter((p) => inc.includes(p.dir)) : all;
  };
  const jobs = new Jobs({ store, launch, sim, onFinish, online: sim ? null : chrome.online });
  const waker = new power.Waker({ store });
  const cycle = new power.Cycle({ store, jobs, deps: opts.powerDeps });
  const scheduler = new Scheduler({ store, jobs, listProfiles: visibleProfiles });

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
    const av = d.avail[p.dir];
    const c = (d.conn || {})[p.dir];
    const limited = !!av && av.canSend === false && now < (av.resetAt || av.at + FALLBACK_RESET);
    const everOk = !!av || !!(d.lastSent && d.lastSent[p.dir]);
    const loggedOut = !!c && !c.ok && /Not logged in/i.test(c.detail || '');
    const conn = loggedOut ? 'disconnected' : c && c.ok ? 'connected' : everOk ? 'connected' : c ? 'disconnected' : 'idle';
    return {
      dir: p.dir, name: p.name, email: p.email,
      avatar: p.pic ? p.pic.mtime : 0,
      avatarUrl: p.picUrl || '',
      connection: conn,
      error: conn === 'disconnected' && c ? c.detail : '',
      usage: !av ? null : limited ? 'limited' : 'available',
      resetAt: limited ? av.resetAt || null : null,
      limitUrl: limited ? av.chatUrl || '' : '',
      limitTitle: limited ? av.chatTitle || '' : '',
      busy: jobs.recent.some((j) => j.profile === p.dir && !j.finished)
    };
  }

  function buildState() {
    const now = Date.now();
    return {
      info: { id: d.deviceId, name: d.settings.name, version: VERSION },
      now, tz: d.settings.tz,
      settings: {
        model: pick(MODELS, d.settings.model) || MODELS[0],
        effort: pick(EFFORTS, d.settings.effort) || EFFORTS[0],
        message: d.settings.defaultMessage || 'hi'
      },
      options: { models: MODELS, efforts: EFFORTS },
      profiles: visibleProfiles().map((p) => profileView(p, now)),
      schedules: d.schedules,
      continues: d.continues,
      power: Object.assign(waker.view(), cycle.view()),
      errors: (d.errors || []).slice(0, 20),
      jobs: jobs.recent.slice(0, 30).map((j) => jobs.view(j))
    };
  }

  function resolveTargets(v) {
    const dirs = visibleProfiles().map((p) => p.dir);
    if (v === 'all') return dirs;
    if (Array.isArray(v) && v.length && v.every((x) => dirs.includes(x))) return v;
    return null;
  }

  function cleanMessage(m) {
    return typeof m === 'string' && m.trim().length > 0 && m.length <= 2000 ? m.trim() : null;
  }

  const badChoice = (b) =>
    b.model !== undefined && !pick(MODELS, b.model) ? 'Model must be one of: ' + MODELS.join(', ')
      : b.effort !== undefined && !pick(EFFORTS, b.effort) ? 'Effort must be one of: ' + EFFORTS.join(', ') : null;

  function recordLimit(dir, text, now, extra) {
    const r = parseReset(text, now, d.settings.tz);
    const prev = d.avail[dir];
    const held = !!prev && prev.canSend === false && now < (prev.resetAt || prev.at + FALLBACK_RESET);
    d.avail[dir] = Object.assign({
      canSend: false,
      at: held && !r.resetAt && !prev.resetAt ? prev.at : now,
      resetText: r.resetText || (held ? prev.resetText : ''),
      resetAt: r.resetAt || (held ? prev.resetAt : null)
    }, extra);
    d.conn = d.conn || {};
    d.conn[dir] = { ok: true, at: now, detail: 'limit-reached' };
    store.save();
  }

  function addContinue({ profile, url, title, at, message, auto, repeat }) {
    const key = url || '';
    const existing = d.continues.find((c) => c.profile === profile && (c.url || '') === key && (c.status === 'pending' || c.status === 'running'));
    if (existing && existing.status === 'running') return { error: 'A continue is being sent right now' };
    const c = {
      id: store.rid(), profile, url: url || null, title: String(title || '').slice(0, 120), at: Number(at),
      status: 'pending', detail: repeat ? 'Will check again 5h after continuing' : '', message: message || undefined,
      auto: !!auto, repeat: !!repeat, phase: 'send', rounds: 0
    };
    d.continues = d.continues.filter((x) => x !== existing).concat(c);
    store.save();
    waker.force();
    return { c };
  }

  async function extContinue(req, res, path) {
    if (!String(req.headers.origin || '').startsWith('chrome-extension://')) return send(res, 403, { error: 'forbidden' });
    const b = await readBody(req);
    const now = Date.now();
    if (!CHAT_RE.test(b.url || '')) return send(res, 400, { error: 'Not a Claude chat' });
    const profiles = visibleProfiles().map((p) => ({ dir: p.dir, name: p.name, email: p.email }));
    const known = profiles.some((p) => p.dir === b.profile);
    const em = String(b.email || '').trim().toLowerCase();
    const byEmail = em ? profiles.filter((p) => String(p.email || '').toLowerCase() === em) : [];
    const guess = known ? b.profile : byEmail.length === 1 ? byEmail[0].dir : profiles.length === 1 ? profiles[0].dir : null;
    const existing = d.continues.find((c) => c.url === b.url && (c.status === 'pending' || c.status === 'running'));
    if (path === '/ext/limit') {
      const reset = parseReset(b.text, now, d.settings.tz).resetAt;
      if (guess) recordLimit(guess, b.text, now, { chatUrl: b.url, chatTitle: String(b.title || '').slice(0, 120) });
      return send(res, 200, {
        recorded: !!guess,
        profile: guess,
        resetAt: (reset || now + 5 * 3600e3) + 60e3,
        scheduled: existing ? Math.max(existing.at, now + 10 * 60e3) : null
      });
    }
    if (!guess) return send(res, 400, { error: 'Could not tell which Chrome profile this is. Run Check usage once for this profile from the app.' });
    if (!(b.at > now - 60e3 && b.at < now + 8 * 24 * 3600e3)) return send(res, 400, { error: 'Pick a time within the next 8 days' });
    const made = addContinue({ profile: guess, url: b.url, title: b.title, at: b.at, repeat: !!b.repeat });
    if (made.error) return send(res, 400, { error: made.error });
    return send(res, 200, { id: made.c.id, profile: guess });
  }

  async function api(req, res, url, path) {
    const m = req.method;
    if (path === '/api/state' && m === 'GET') return send(res, 200, buildState());
    if (path === '/api/profiles' && m === 'GET') {
      const inc = d.settings.included;
      return send(res, 200, {
        chosen: !!d.settings.profilesChosen,
        profiles: chrome.listProfiles().map((p) => ({
          dir: p.dir, name: p.name, email: p.email,
          avatar: p.pic ? p.pic.mtime : 0, avatarUrl: p.picUrl || '',
          included: Array.isArray(inc) ? inc.includes(p.dir) : true
        }))
      });
    }
    if (path === '/api/profiles' && (m === 'PUT' || m === 'POST')) {
      const b = await readBody(req);
      const all = chrome.listProfiles().map((p) => p.dir);
      const chosen = b.profiles === 'all' ? all : Array.isArray(b.profiles) ? all.filter((x) => b.profiles.includes(x)) : [];
      if (!chosen.length) return send(res, 400, { error: 'Pick at least one account' });
      d.settings.included = chosen.length === all.length ? null : chosen;
      d.settings.profilesChosen = true;
      store.save();
      return send(res, 200, buildState());
    }
    const am = path.match(/^\/api\/avatar\/(.+)$/);
    if (am && m === 'GET') {
      let dir = '';
      try { dir = decodeURIComponent(am[1]); } catch (e) { }
      const a = chrome.avatarBuffer(dir);
      if (!a) return send(res, 404, { error: 'No picture' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400', 'Access-Control-Allow-Origin': '*' });
      return res.end(a.data);
    }

    if (path === '/api/schedules' && m === 'POST') {
      const b = await readBody(req);
      const targets = resolveTargets(b.profiles);
      if (!TIME_RE.test(b.time || '')) return send(res, 400, { error: 'Time must be HH:MM (24h)' });
      if (!targets) return send(res, 400, { error: 'Pick at least one account' });
      if (badChoice(b)) return send(res, 400, { error: badChoice(b) });
      const message = b.message === undefined ? undefined : cleanMessage(b.message);
      if (b.message !== undefined && !message) return send(res, 400, { error: 'Message cannot be empty (2000 characters max)' });
      const sc = { id: store.rid(), time: b.time, profiles: targets, enabled: true, message, model: pick(MODELS, b.model) || undefined, effort: pick(EFFORTS, b.effort) || undefined };
      d.schedules.push(sc);
      scheduler.markPast(sc);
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
        store.save();
        waker.force();
        return send(res, 200, buildState());
      }
      if (m === 'PUT') {
        const b = await readBody(req);
        const sc = Object.assign({}, d.schedules[i]);
        if ('time' in b) { if (!TIME_RE.test(b.time || '')) return send(res, 400, { error: 'Time must be HH:MM (24h)' }); sc.time = b.time; }
        if ('profiles' in b) { const t = resolveTargets(b.profiles); if (!t) return send(res, 400, { error: 'Pick at least one account' }); sc.profiles = t; }
        if ('enabled' in b) sc.enabled = !!b.enabled;
        if (badChoice(b)) return send(res, 400, { error: badChoice(b) });
        if ('message' in b) {
          const mm = cleanMessage(b.message);
          if (!mm) return send(res, 400, { error: 'Message cannot be empty (2000 characters max)' });
          sc.message = mm;
        }
        if (b.model !== undefined) sc.model = pick(MODELS, b.model);
        if (b.effort !== undefined) sc.effort = pick(EFFORTS, b.effort);
        d.schedules[i] = sc;
        if ('time' in b || ('enabled' in b && sc.enabled)) scheduler.markPast(sc);
        store.save();
        waker.force();
        return send(res, 200, buildState());
      }
    }

    if (path === '/api/settings' && (m === 'PUT' || m === 'POST')) {
      const b = await readBody(req);
      if ('name' in b) {
        const v = String(b.name || '').trim();
        if (!v || v.length > 60) return send(res, 400, { error: 'Name must be 1 to 60 characters' });
        d.settings.name = v;
      }
      if ('model' in b) {
        const v = pick(MODELS, b.model);
        if (!v) return send(res, 400, { error: 'Model must be one of: ' + MODELS.join(', ') });
        d.settings.model = v;
      }
      if ('effort' in b) {
        const v = pick(EFFORTS, b.effort);
        if (!v) return send(res, 400, { error: 'Effort must be one of: ' + EFFORTS.join(', ') });
        d.settings.effort = v;
      }
      store.save();
      return send(res, 200, buildState());
    }

    if (path === '/api/errors' && m === 'DELETE') {
      d.errors = [];
      store.save();
      return send(res, 200, buildState());
    }

    if (path === '/api/continues' && m === 'POST') {
      const b = await readBody(req);
      const now = Date.now();
      if (!visibleProfiles().some((p) => p.dir === b.profile)) return send(res, 400, { error: 'Unknown account' });
      const av = d.avail[b.profile];
      const limited = !!av && av.canSend === false;
      let at = Number(b.at);
      if (!b.at) {
        if (!limited) return send(res, 400, { error: 'This account is not limited right now' });
        at = (av.resetAt || av.at + FALLBACK_RESET) + 60e3;
      }
      at = Math.max(at, now + 20e3);
      if (!(at < now + 8 * 24 * 3600e3)) return send(res, 400, { error: 'Pick a time within the next 8 days' });
      const url = limited && CHAT_RE.test(av.chatUrl || '') ? av.chatUrl : null;
      let message = b.message === undefined ? (url ? d.settings.continueMessage || 'continue' : d.settings.defaultMessage || 'hi') : cleanMessage(b.message);
      if (!message) return send(res, 400, { error: 'Invalid message' });
      const made = addContinue({ profile: b.profile, url, title: url ? av.chatTitle : 'New chat', at, message, auto: true, repeat: !!b.repeat });
      if (made.error) return send(res, 400, { error: made.error });
      return send(res, 200, buildState());
    }

    const cm = path.match(/^\/api\/continues\/([a-f0-9]+)$/);
    if (cm && m === 'DELETE') {
      const c = d.continues.find((x) => x.id === cm[1]);
      if (!c) return send(res, 404, { error: 'Continue not found' });
      d.continues = d.continues.filter((x) => x !== c);
      for (const j of jobs.recent.slice()) if (j.continueId === c.id) jobs.cancel(j.id);
      store.save();
      waker.force();
      return send(res, 200, buildState());
    }

    if (path === '/api/send' && m === 'POST') {
      const b = await readBody(req);
      const targets = resolveTargets(b.profiles || (b.profile ? [b.profile] : null));
      if (!targets) return send(res, 400, { error: 'Unknown account' });
      const msg = b.message === undefined ? 'hi' : cleanMessage(b.message);
      if (!msg) return send(res, 400, { error: 'Invalid message' });
      if (b.model !== undefined && !pick(MODELS, b.model)) return send(res, 400, { error: 'Model must be one of: ' + MODELS.join(', ') });
      if (b.effort !== undefined && !pick(EFFORTS, b.effort)) return send(res, 400, { error: 'Effort must be one of: ' + EFFORTS.join(', ') });
      const ids = targets.map((p) => jobs.submit({ type: 'send', profile: p, message: msg, model: b.model, effort: b.effort, source: 'manual' }).id);
      return send(res, 200, { jobs: ids });
    }

    if ((path === '/api/check' || path === '/api/usage') && m === 'POST') {
      const b = await readBody(req);
      const targets = resolveTargets(b.profiles || (b.profile ? [b.profile] : null));
      if (!targets) return send(res, 400, { error: 'Unknown account' });
      const ids = targets.map((p) => jobs.submit({ type: 'check', profile: p, source: b.profiles === 'all' ? 'all' : 'manual' }).id);
      return send(res, 200, { jobs: ids });
    }

    if (path === '/api/reload' && m === 'POST') {
      const targets = resolveTargets('all');
      const ids = targets.map((p) => jobs.submit({ type: 'reload', profile: p, source: 'all' }).id);
      return send(res, 200, { jobs: ids });
    }

    const jm = path.match(/^\/api\/jobs\/([a-f0-9]+)\/stop$/);
    if (jm && m === 'POST') {
      if (!jobs.cancel(jm[1])) return send(res, 404, { error: 'That task already finished' });
      return send(res, 200, buildState());
    }
    if (path === '/api/stop' && m === 'POST') {
      const b = await readBody(req);
      jobs.cancelAll(b.source);
      return send(res, 200, buildState());
    }

    return send(res, 404, { error: 'Not found' });
  }

  async function pairPage(res) {
    let img = '';
    try { img = await require('qrcode').toDataURL(pairingCode(d), { margin: 4, width: 640, errorCorrectionLevel: 'L' }); } catch (e) { }
    const code = pairingCode(d);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><title>AutoClaude pairing</title>
<body style="font:16px system-ui;max-width:520px;margin:40px auto;padding:0 16px;color:#16222e">
<h2>${d.settings.name.replace(/</g, '&lt;')}</h2><p>Device ID <b style="font-size:22px;letter-spacing:1px">${d.deviceId}</b></p>
${img ? `<img src="${img}" style="width:100%;max-width:480px;height:auto;image-rendering:pixelated" alt="pairing QR">` : '<p>QR library missing. Use the code below.</p>'}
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
        if (path === '/ext/stamp' && req.method === 'GET') return send(res, 200, { stamp: extensionStamp() });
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
        if ((path === '/ext/limit' || path === '/ext/continue') && req.method === 'POST') return await extContinue(req, res, path);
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

  const tick = () => {
    try {
      scheduler.tick();
      cycle.tick(Date.now()).catch((e) => store.error('Power', e.message));
      waker.sync(Date.now()).catch((e) => store.error('Wake-up', e.message));
    } catch (e) { store.error('Scheduler', e.message); }
  };
  cycle.startup().catch((e) => store.error('Power', e.message));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cycle.shutdown(); process.exit(0); });
  process.on('exit', () => cycle.shutdown());
  const timer = setInterval(tick, 20e3);
  setTimeout(tick, 1500);
  if (!process.env.AUTOCLAUDE_SIM) power.advertise(d.settings.port, d.deviceId);

  return { server, jobs, scheduler, waker, cycle, timer, data: d, close: () => { clearInterval(timer); server.close(); } };
}

module.exports = { start };