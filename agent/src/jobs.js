'use strict';
const crypto = require('crypto');
const { parseReset } = require('./limit');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOAD_TIMEOUT = 120e3;
const RUN_TIMEOUT = 120e3;
const ONLINE_WAIT = 90e3;
const CAPTCHA_TIMEOUT = 15 * 60e3;
const MODELS = ['Haiku', 'Sonnet'];
const EFFORTS = ['Low', 'Medium', 'High', 'Extra', 'Max'];
const LAUNCH_GAP = 1000;
const pick = (list, v) => list.find((x) => x.toLowerCase() === String(v || '').trim().toLowerCase()) || null;

class Jobs {
  constructor({ store, launch, sim, onFinish, online }) {
    this.online = online || null;
    this.onFinish = onFinish || null;
    this.store = store;
    this.launchFn = launch;
    this.sim = sim || null;
    this.map = new Map();
    this.recent = [];
    this.perProfile = new Map();
    this.lastLaunch = 0;
    this.launchQueue = [];
    this.pumping = false;
  }

  submit(o) {
    const st = this.store.data.settings;
    const model = pick(MODELS, o.model) || pick(MODELS, st.model) || MODELS[0];
    const effort = pick(EFFORTS, o.effort) || pick(EFFORTS, st.effort) || EFFORTS[0];
    const job = {
      id: crypto.randomBytes(12).toString('hex'),
      type: o.type === 'check' || o.type === 'reload' || o.type === 'continue-check' ? o.type : 'send',
      profile: o.profile,
      message: o.message || st.defaultMessage || 'hi',
      selectModel: !o.url,
      url: o.url || null,
      continueId: o.continueId || null,
      model,
      effort,
      requireEffort: true,
      closeWindow: o.source === 'schedule',
      source: o.source || 'manual',
      status: 'queued',
      detail: '',
      createdAt: Date.now(),
      finished: false,
      sending: false
    };
    job.done = new Promise((res) => { job.resolve = res; });
    for (const [id, j] of this.map) if (j.finished && Date.now() - j.finishedAt > 3600e3) this.map.delete(id);
    this.map.set(job.id, job);
    this.recent.unshift(job);
    if (this.recent.length > 30) this.recent.length = 30;
    this.runOn(job);
    return job;
  }

  runOn(job) {
    const prev = this.perProfile.get(job.profile) || Promise.resolve();
    const p = prev.then(() => this.exec(job)).catch(() => { });
    this.perProfile.set(job.profile, p);
    p.then(() => { if (this.perProfile.get(job.profile) === p) this.perProfile.delete(job.profile); });
    return p;
  }

  stagger(job) {
    return new Promise((ok) => {
      this.launchQueue.push({ job, ok });
      this.pump();
    });
  }

  async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.launchQueue.length) {
        const { job, ok } = this.launchQueue.shift();
        if (job.finished) { ok(false); continue; }
        if (this.online) job.offline = !(await this.waitOnline(job));
        const wait = this.lastLaunch + LAUNCH_GAP - Date.now();
        if (wait > 0) await sleep(wait);
        if (job.finished) { ok(false); continue; }
        this.lastLaunch = Date.now();
        ok(true);
        if (job.type === 'send' || job.type === 'continue-check') {
          await job.done;
          this.lastLaunch = Date.now();
        }
      }
    } finally { this.pumping = false; }
  }

  async waitOnline(job) {
    const end = Date.now() + ONLINE_WAIT;
    while (!job.finished) {
      if (await this.online().catch(() => false)) return true;
      if (Date.now() >= end) break;
      await sleep(3000);
    }
    return false;
  }

  isCancelled(id) {
    const j = this.map.get(id);
    return !!(j && j.cancelled);
  }

  cancel(id) {
    const j = this.map.get(id);
    if (!j || j.finished) return false;
    j.cancelled = true;
    this.finish(j, false, 'Stopped from the app');
    return true;
  }

  cancelAll(source) {
    let n = 0;
    for (const j of this.recent.slice()) if ((!source || j.source === source) && this.cancel(j.id)) n++;
    return n;
  }

  async exec(job) {
    if (job.finished) return;
    const port = this.store.data.settings.port;
    const base = job.url || 'https://claude.ai/new';
    job.status = 'launching';
    job.startedAt = Date.now();
    if (!this.sim) {
      if (!(await this.stagger(job))) return;
    }
    this.arm(job, LOAD_TIMEOUT);
    try {
      if (this.sim) this.sim(job, this);
      else this.launchFn(job.profile, `${base}#autoclaude=${job.id}&port=${port}`);
    } catch (e) {
      this.finish(job, false, 'Cannot launch Chrome: ' + e.message);
    }
    await job.done;
    if (!this.sim && !job.cancelled) await sleep(3000);
  }

  arm(job, ms) {
    clearTimeout(job.timer);
    job.timer = setTimeout(() => {
      const cause = job.offline
        ? 'claude.ai could not be reached from this computer. Check the internet connection or VPN.'
        : 'Check that claude.ai opens in this Chrome profile and that AutoClaude Helper is installed and enabled there.';
      const hint = job.status === 'launching'
        ? 'Timed out. The Claude page never contacted AutoClaude. ' + cause
        : 'Timed out while ' + job.status + (job.detail ? ' (last step: ' + job.detail + ')' : '');
      job.timedOut = true;
      this.finish(job, false, hint);
    }, ms);
  }

  claim(id) {
    const j = this.map.get(id);
    if (!j || j.finished || j.sending) return null;
    j.status = 'running';
    this.arm(j, RUN_TIMEOUT);
    return {
      id: j.id, profile: j.profile, chat: !!j.url, type: j.type, message: j.message, selectModel: j.selectModel, model: j.model, effort: j.effort,
      requireEffort: j.requireEffort, closeWindow: j.closeWindow, pageTimeout: 60
    };
  }

  report(id, r) {
    const j = this.map.get(id);
    if (!j) return { ok: false, cancelled: false };
    const status = r.status;
    if (j.finished) {
      if (j.cancelled && status === 'done') {
        j.cancelled = false;
        j.finished = false;
        this.finish(j, true, 'sent before the stop arrived');
        return { ok: false, cancelled: true };
      }
      return { ok: false, cancelled: !!(j.cancelled || j.timedOut) };
    }
    if (status === 'heartbeat') return { ok: true, cancelled: false };
    if (status === 'progress' || status === 'running') {
      j.status = 'running';
      if (r.detail === 'sending') j.sending = true;
      if (r.detail) j.detail = String(r.detail).slice(0, 200);
      this.arm(j, RUN_TIMEOUT);
    } else if (status === 'captcha') {
      j.status = 'captcha';
      j.detail = 'Human verification is open in Chrome. Complete it yourself.';
      this.arm(j, CAPTCHA_TIMEOUT);
    } else if (status === 'done') {
      this.finish(j, true, r.detail, r.data);
    } else if (status === 'failed') {
      this.finish(j, false, r.detail, r.data);
    }
    return { ok: true, cancelled: false };
  }

  finish(job, ok, detail, data) {
    if (job.finished) return;
    clearTimeout(job.timer);
    const d = this.store.data;
    const now = Date.now();
    job.finished = true;
    job.finishedAt = now;
    job.status = ok ? 'done' : 'failed';
    job.detail = String(detail || '').slice(0, 300);
    if (job.type !== 'reload') this.record(job, ok, now, data);
    this.store.log(`[${job.profile}] ${job.type} ${ok ? 'ok' : job.cancelled ? 'STOPPED' : 'FAILED'} (${job.source})${job.detail ? ': ' + job.detail : ''}`);
    if (this.onFinish) this.onFinish(job, ok, now);
    if (!ok && !job.cancelled && job.detail !== 'limit-reached' && this.store.error) this.store.error(`${job.source} ${job.type} [${job.profile}]`, job.detail || 'failed');
    this.store.save();
    job.resolve();
  }

  record(job, ok, now, data) {
    const d = this.store.data;
    d.lastResult[job.profile] = { at: now, ok, type: job.type, detail: job.detail, source: job.source };
    d.conn = d.conn || {};
    if (!job.cancelled) d.conn[job.profile] = { ok: ok || job.detail === 'limit-reached', at: now, detail: job.detail };
    if (ok) {
      if (job.type === 'send' || (job.type === 'continue-check' && job.detail === 'continued')) d.lastSent[job.profile] = now;
      d.avail[job.profile] = { canSend: true, at: now };
    } else if (job.detail === 'limit-reached') {
      const r = parseReset(data && data.text, now, d.settings.tz);
      const prev = d.avail[job.profile];
      const keep = prev && prev.canSend === false && prev.chatUrl && now < (prev.resetAt || prev.at + 5 * 3600e3) ? { chatUrl: prev.chatUrl, chatTitle: prev.chatTitle } : {};
      d.avail[job.profile] = Object.assign({ canSend: false, at: now, resetText: r.resetText, resetAt: r.resetAt }, keep);
    }
  }

  view(j) {
    return {
      id: j.id, type: j.type, profile: j.profile, source: j.source, status: j.status,
      detail: j.detail, createdAt: j.createdAt, finishedAt: j.finishedAt || null
    };
  }
}

module.exports = { Jobs, MODELS, EFFORTS, pick };