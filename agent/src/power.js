'use strict';
const os = require('os');
const { spawn, execFile } = require('child_process');
const T = require('./timeutil');

const isMac = process.platform === 'darwin';
const OWNER = 'autoclaude';
const PMSET = '/usr/bin/pmset';

function pad(n) { return String(n).padStart(2, '0'); }

function pmsetDate(ts) {
  const d = new Date(ts);
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${pad(d.getFullYear() % 100)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function desiredWakes(d, now, days) {
  const s = d.settings;
  const lead = Math.max(1, Number(s.wakeLeadMinutes) || 2) * 60e3;
  const out = new Set();
  const today = T.parts(now, s.tz).date;
  for (const sc of d.schedules) {
    if (!sc.enabled) continue;
    const [h, m] = sc.time.split(':').map(Number);
    for (let i = 0; i < (days || 3); i++) {
      const t = T.zonedEpoch(T.addDays(today, i), h, m, s.tz);
      const w = Math.floor((t - lead) / 60e3) * 60e3;
      if (w > now + 30e3) out.add(w);
    }
  }
  for (const c of d.continues || []) {
    const w = Math.floor((c.at - lead) / 60e3) * 60e3;
    if (c.status === 'pending' && w > now + 30e3) out.add(w);
  }
  for (const q of d.queue) {
    const w = Math.floor((q.notBefore - 60e3) / 60e3) * 60e3;
    if (w > now + 30e3) out.add(w);
  }
  return [...out].sort((a, b) => a - b);
}

function pmset(args) {
  return new Promise((ok, no) => {
    execFile('sudo', ['-n', PMSET].concat(args), { timeout: 15000 }, (err, so, se) => {
      if (err) { err.stderr = String(se || ''); return no(err); }
      ok(String(so || ''));
    });
  });
}

class Waker {
  constructor({ store, run }) {
    this.store = store;
    this.run = run || pmset;
    this.lastSig = null;
    this.lastAt = 0;
    this.retryAt = 0;
    this.busy = false;
    this.status = { supported: isMac, enabled: false, ok: null, detail: isMac ? '' : 'Wake scheduling is only available on macOS', next: null };
  }

  view() {
    const d = this.store.data;
    return Object.assign({}, this.status, { enabled: !!d.settings.wakeForSchedule, events: (d.wakeEvents || []).filter((t) => t > Date.now()).slice(0, 6) });
  }

  force() { this.lastSig = null; this.retryAt = 0; }

  async sync(now) {
    now = now || Date.now();
    const d = this.store.data;
    if (!this.status.supported || this.busy || now < this.retryAt) return;
    const want = d.settings.wakeForSchedule ? desiredWakes(d, now) : [];
    const sig = want.join(',');
    if (sig === this.lastSig && now - this.lastAt < 6 * 3600e3) return;
    this.busy = true;
    try {
      const have = (d.wakeEvents || []).filter((t) => t > now);
      for (const t of have.filter((x) => !want.includes(x))) {
        await this.run(['schedule', 'cancel', 'wake', pmsetDate(t), OWNER]).catch(() => {});
      }
      for (const t of want.filter((x) => !have.includes(x))) {
        await this.run(['schedule', 'wake', pmsetDate(t), OWNER]);
      }
      d.wakeEvents = want;
      this.store.save();
      this.lastSig = sig;
      this.lastAt = now;
      this.status = { supported: true, enabled: !!d.settings.wakeForSchedule, ok: true, next: want[0] || null, detail: want.length ? '' : 'Nothing to wake for yet' };
    } catch (e) {
      const needSetup = /password|terminal|not allowed|sudoers/i.test(e.stderr || e.message || '');
      this.retryAt = now + 10 * 60e3;
      this.lastSig = null;
      this.status = {
        supported: true, enabled: !!d.settings.wakeForSchedule, ok: false, next: null,
        detail: needSetup ? 'Permission missing. On the Mac run: autoclaude wake-setup' : 'pmset failed: ' + String(e.stderr || e.message).trim().slice(0, 120)
      };
      this.store.log('Wake scheduling: ' + this.status.detail);
    } finally { this.busy = false; }
  }

  async clearAll() {
    const d = this.store.data;
    let n = 0;
    for (const t of d.wakeEvents || []) {
      if (t > Date.now()) { try { await this.run(['schedule', 'cancel', 'wake', pmsetDate(t), OWNER]); n++; } catch (e) {} }
    }
    d.wakeEvents = [];
    this.store.save();
    return n;
  }
}

let holdUntil = 0;
function holdAwake(seconds) {
  if (!isMac || Date.now() + 60e3 < holdUntil) return;
  holdUntil = Date.now() + seconds * 1000;
  try { spawn('caffeinate', ['-dis', '-t', String(seconds)], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch (e) {}
}

function wakeDisplay() {
  if (!isMac) return;
  try { spawn('caffeinate', ['-u', '-t', '8'], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch (e) {}
}

function holdIfDue(d, now) {
  if (!isMac) return;
  const day = T.parts(now, d.settings.tz).date;
  if ((d.continues || []).some((c) => c.status === 'pending' && now > c.at - 4 * 60e3 && now < c.at + 6 * 60e3)) return holdAwake(600);
  for (const sc of d.schedules) {
    if (!sc.enabled) continue;
    const [h, m] = sc.time.split(':').map(Number);
    const t = T.zonedEpoch(day, h, m, d.settings.tz);
    if (now > t - 4 * 60e3 && now < t + 6 * 60e3) return holdAwake(600);
  }
}

function advertise(port, id) {
  if (!isMac) return null;
  try {
    const c = spawn('dns-sd', ['-R', 'AutoClaude ' + id, '_autoclaude._tcp', 'local', String(port)], { stdio: 'ignore' });
    c.on('error', () => {});
    process.on('exit', () => { try { c.kill(); } catch (e) {} });
    return c;
  } catch (e) { return null; }
}

function macs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal && a.mac && a.mac !== '00:00:00:00:00:00' && !out.includes(a.mac)) out.push(a.mac);
    }
  }
  return out;
}

module.exports = { Waker, desiredWakes, pmsetDate, holdAwake, holdIfDue, wakeDisplay, advertise, macs };