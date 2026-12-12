'use strict';
const os = require('os');
const { spawn, execFile, execFileSync } = require('child_process');
const T = require('./timeutil');

const isMac = process.platform === 'darwin';
const OWNER = 'autoclaude';
const PMSET = '/usr/bin/pmset';
const WAKE_LEAD = 2 * 60e3;
const WINDOW_BEFORE = 3 * 60e3;
const SETTLE = 30e3;
const WINDOW_MAX = 60 * 60e3;

function pad(n) { return String(n).padStart(2, '0'); }

function pmsetDate(ts) {
  const d = new Date(ts);
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${pad(d.getFullYear() % 100)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function desiredWakes(d, now, days) {
  const out = new Set();
  const today = T.parts(now, d.settings.tz).date;
  for (const sc of d.schedules) {
    if (!sc.enabled) continue;
    const [h, m] = sc.time.split(':').map(Number);
    for (let i = 0; i < (days || 3); i++) {
      const t = T.zonedEpoch(T.addDays(today, i), h, m, d.settings.tz);
      const w = Math.floor((t - WAKE_LEAD) / 60e3) * 60e3;
      if (w > now + 30e3) out.add(w);
    }
  }
  for (const c of d.continues || []) {
    const w = Math.floor((c.at - WAKE_LEAD) / 60e3) * 60e3;
    if (c.status === 'pending' && w > now + 30e3) out.add(w);
  }
  return [...out].sort((a, b) => a - b);
}

function runFile(file, args, timeout) {
  return new Promise((ok, no) => {
    execFile(file, args, { timeout: timeout || 15000, maxBuffer: 4e6 }, (err, so, se) => {
      if (err) { err.stderr = String(se || ''); return no(err); }
      ok(String(so || ''));
    });
  });
}

const pmset = (args) => runFile('sudo', ['-n', PMSET].concat(args));

function why(e) {
  const t = String((e && (e.stderr || e.message)) || e || '').trim();
  return /password|terminal|not allowed|sudoers/i.test(t) ? 'permission missing, run on the Mac: autoclaude wake-setup' : t.slice(0, 160);
}

async function hidIdle() {
  try {
    const m = (await runFile('/usr/sbin/ioreg', ['-c', 'IOHIDSystem'], 5000)).match(/"HIDIdleTime"\s*=\s*(\d+)/);
    return m ? Number(m[1]) / 1e9 : null;
  } catch (e) { return null; }
}

async function sleepNow() {
  try { await runFile(PMSET, ['sleepnow']); }
  catch (e) { await pmset(['sleepnow']); }
}

function caffeinate(args) {
  try {
    const c = spawn('/usr/bin/caffeinate', args, { stdio: 'ignore' });
    c.on('error', () => {});
    return c;
  } catch (e) { return null; }
}

class Waker {
  constructor({ store, run }) {
    this.store = store;
    this.run = run || pmset;
    this.lastSig = null;
    this.busy = false;
    this.status = { supported: isMac, ok: null, detail: isMac ? '' : 'Wake scheduling is only available on macOS', next: null };
  }

  view() {
    const d = this.store.data;
    return Object.assign({}, this.status, { enabled: isMac, events: (d.wakeEvents || []).filter((t) => t > Date.now()).slice(0, 6) });
  }

  force() { this.lastSig = null; }

  async sync(now) {
    now = now || Date.now();
    const d = this.store.data;
    if (!this.status.supported || this.busy) return;
    const want = desiredWakes(d, now);
    const sig = want.join(',');
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    this.busy = true;
    const errs = [];
    try {
      const have = (d.wakeEvents || []).filter((t) => t > now);
      const keep = new Set(have);
      for (const t of have.filter((x) => !want.includes(x))) {
        await this.run(['schedule', 'cancel', 'wake', pmsetDate(t), OWNER]).catch(() => {});
        keep.delete(t);
      }
      for (const t of want.filter((x) => !have.includes(x))) {
        try { await this.run(['schedule', 'wake', pmsetDate(t), OWNER]); keep.add(t); }
        catch (e) { errs.push(why(e)); }
      }
      d.wakeEvents = [...keep].sort((a, b) => a - b);
      this.store.save();
      if (errs.length) {
        const detail = 'Could not schedule the wake-up: ' + errs[0];
        this.status = { supported: true, ok: false, next: d.wakeEvents[0] || null, detail };
        this.store.error('Wake-up', detail);
      } else {
        this.status = { supported: true, ok: true, next: want[0] || null, detail: want.length ? '' : 'Nothing to wake for yet' };
      }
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

class Cycle {
  constructor({ store, jobs, deps }) {
    this.store = store;
    this.jobs = jobs;
    const x = deps || {};
    this.enabled = x.enabled === undefined ? isMac : x.enabled;
    this.pmset = x.pmset || pmset;
    this.idle = x.idle || hidIdle;
    this.sleepNow = x.sleepNow || sleepNow;
    this.caffeinate = x.caffeinate || caffeinate;
    this.active = false;
    this.busy = false;
    this.startedAt = 0;
    this.lastBusy = 0;
    this.lastInput = null;
    this.hold = null;
    this.lidHeld = false;
    this.last = null;
  }

  view() { return { phase: this.active ? 'running' : 'idle', last: this.last }; }

  due(now) {
    const d = this.store.data;
    const day = T.parts(now, d.settings.tz).date;
    for (const i of [0, 1]) {
      const dd = T.addDays(day, i);
      for (const sc of d.schedules) {
        if (!sc.enabled || d.fired[dd + '|' + sc.id]) continue;
        const [h, m] = sc.time.split(':').map(Number);
        if (T.zonedEpoch(dd, h, m, d.settings.tz) - now <= WINDOW_BEFORE) return true;
      }
    }
    return (d.continues || []).some((c) => c.status === 'pending' && c.at - now <= WINDOW_BEFORE);
  }

  scheduledJobs() { return this.jobs.recent.some((j) => !j.finished && (j.source === 'schedule' || j.source === 'continue')); }
  anyJobs() { return this.jobs.recent.some((j) => !j.finished); }

  async tick(now) {
    now = now || Date.now();
    if (!this.enabled || this.busy) return;
    this.busy = true;
    try {
      const work = this.due(now) || this.scheduledJobs();
      if (!this.active) {
        if (work) await this.begin(now);
        return;
      }
      if (work || this.anyJobs()) this.lastBusy = now;
      for (const j of this.jobs.recent) if (j.finishedAt && j.finishedAt > this.lastBusy) this.lastBusy = j.finishedAt;
      if (now - this.startedAt > WINDOW_MAX) await this.end(now, 'The run took longer than 60 minutes');
      else if (!work && !this.anyJobs() && now - this.lastBusy >= SETTLE) await this.end(now);
    } catch (e) {
      this.store.error('Power', 'Unexpected: ' + (e && e.message));
    } finally { this.busy = false; }
  }

  async begin(now) {
    this.active = true;
    this.startedAt = now;
    this.lastBusy = now;
    const idle = await this.idle();
    this.lastInput = idle === null ? null : now - idle * 1000;
    this.caffeinate(['-u', '-t', '10']);
    this.hold = this.caffeinate(['-i', '-m', '-s', '-t', String(WINDOW_MAX / 1000 + 60)]);
    try {
      await this.pmset(['-a', 'disablesleep', '1']);
      this.lidHeld = true;
      this.store.data.lidHeld = true;
      this.store.save();
    } catch (e) {
      this.store.error('Power', 'Could not keep the Mac awake with the lid closed: ' + why(e));
    }
    this.store.log('Awake for scheduled work');
  }

  async end(now, problem) {
    this.active = false;
    if (this.hold) { try { this.hold.kill(); } catch (e) {} this.hold = null; }
    await this.restoreLid();
    const last = { at: now, slept: false, note: '' };
    this.last = last;
    if (problem) this.store.error('Power', problem);
    const idle = await this.idle();
    if (idle === null || this.lastInput === null) {
      last.note = 'Left awake: could not tell whether you were using the Mac';
      this.store.error('Power', last.note);
      return;
    }
    if (now - idle * 1000 > this.lastInput + 5e3) {
      last.note = 'Left awake: you used the Mac during the run';
      this.store.log(last.note);
      return;
    }
    try {
      await this.sleepNow();
      last.slept = true;
      last.note = 'Put back to sleep';
      this.store.log(last.note);
    } catch (e) {
      last.note = 'Could not put the Mac to sleep: ' + why(e);
      this.store.error('Power', last.note);
    }
  }

  async restoreLid() {
    if (!this.lidHeld && !this.store.data.lidHeld) return;
    try {
      await this.pmset(['-a', 'disablesleep', '0']);
      this.lidHeld = false;
      this.store.data.lidHeld = false;
      this.store.save();
    } catch (e) {
      this.store.error('Power', 'Could not turn closed-lid sleep back on (run on the Mac: sudo pmset -a disablesleep 0): ' + why(e));
    }
  }

  async startup() {
    if (this.enabled) await this.restoreLid();
  }

  shutdown() {
    if (!this.enabled || !this.lidHeld) return;
    try { execFileSync('sudo', ['-n', PMSET, '-a', 'disablesleep', '0'], { timeout: 5000, stdio: 'ignore' }); } catch (e) {}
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

module.exports = { Waker, Cycle, desiredWakes, pmsetDate, advertise, macs, WAKE_LEAD };