'use strict';
const crypto = require('crypto');
const { parseReset } = require('./limit');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RUN_TIMEOUT = 120e3;
const CAPTCHA_TIMEOUT = 15 * 60e3;
const MODELS = ['Haiku', 'Sonnet'];
const EFFORTS = ['Low', 'Medium', 'High', 'Extra', 'Max'];
const RETRY_DELAYS = [45e3, 120e3];
const NO_RETRY = /limit-reached|Not logged in|Human verification|Stopped from the app|Cannot launch Chrome/i;
const pick = (list, v) => list.find((x) => x.toLowerCase() === String(v || '').trim().toLowerCase()) || null;

class Jobs {
  constructor({ store, launch, sim, onFinish }) {
    this.onFinish = onFinish || null;
    this.store = store;
    this.launchFn = launch;
    this.sim = sim || null;
    this.map = new Map();
    this.recent = [];
    this.chain = Promise.resolve();
    this.checkChain = Promise.resolve();
    this.perProfile = new Map();
    this.nextLaunch = 0;
  }

  submit(o) {
    const st = this.store.data.settings;
    const model = pick(MODELS, o.model) || pick(MODELS, st.model) || MODELS[0];
    const effort = pick(EFFORTS, o.effort) || pick(EFFORTS, st.effort) || EFFORTS[0];
    const job = {
      id: crypto.randomBytes(12).toString('hex'),
      type: o.type === 'check' ? 'check' : 'send',
      profile: o.profile,
      message: o.message || st.defaultMessage || 'hi',
      selectModel: !o.url,
      url: o.url || null,
      continueId: o.continueId || null,
      model,
      effort,
      requireEffort: true,
      closeWindow: o.source === 'schedule',
      attempt: o.attempt || 1,
      source: o.source || 'manual',
      parallel: (o.type === 'check' && o.source !== 'all') || o.source === 'continue',
      status: 'queued',
      detail: '',
      createdAt: Date.now(),
      finished: false,
      claimed: false
    };
    job.done = new Promise((res) => { job.resolve = res; });
    for (const [id, j] of this.map) if (j.finished && Date.now() - j.finishedAt > 3600e3) this.map.delete(id);
    this.map.set(job.id, job);
    this.recent.unshift(job);
    if (this.recent.length > 30) this.recent.length = 30;
    if (job.parallel) this.runOn(job);
    else if (job.type === 'check') this.checkChain = this.checkChain.then(() => this.runOn(job)).catch(() => {});
    else this.chain = this.chain.then(() => this.runOn(job)).catch(() => {});
    return job;
  }

  runOn(job) {
    const prev = this.perProfile.get(job.profile) || Promise.resolve();
    const p = prev.then(() => this.exec(job)).catch(() => {});
    this.perProfile.set(job.profile, p);
    p.then(() => { if (this.perProfile.get(job.profile) === p) this.perProfile.delete(job.profile); });
    return p;
  }

  async stagger() {
    const now = Date.now();
    const wait = Math.max(0, this.nextLaunch - now);
    this.nextLaunch = Math.max(now, this.nextLaunch) + 400;
    if (wait) await sleep(wait);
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
    if (job.parallel && !this.sim) {
      await this.stagger();
      if (job.finished) return;
    }
    this.arm(job, 90e3);
    try {
      if (this.sim) this.sim(job, this);
      else this.launchFn(job.profile, `${base}#autoclaude=${job.id}&port=${port}`);
    } catch (e) {
      this.finish(job, false, 'Cannot launch Chrome: ' + e.message);
    }
    await job.done;
    if (!this.sim && !job.cancelled && !job.parallel) await sleep(3000);
  }

  arm(job, ms) {
    clearTimeout(job.timer);
    job.timer = setTimeout(() => {
      const hint = job.status === 'launching'
        ? 'Timed out. Is the AutoClaude Helper extension installed and enabled in this Chrome profile?'
        : 'Timed out while ' + job.status;
      this.finish(job, false, hint);
    }, ms);
  }

  claim(id) {
    const j = this.map.get(id);
    if (!j || j.finished || j.claimed) return null;
    j.claimed = true;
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
      return { ok: false, cancelled: !!j.cancelled };
    }
    if (status === 'heartbeat') return { ok: true, cancelled: false };
    if (status === 'progress' || status === 'running') {
      j.status = 'running';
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
    d.lastResult[job.profile] = { at: now, ok, type: job.type, detail: job.detail, source: job.source };
    d.conn = d.conn || {};
    if (!job.cancelled) d.conn[job.profile] = { ok: ok || job.detail === 'limit-reached', at: now, detail: job.detail };
    if (ok) {
      if (job.type === 'send') d.lastSent[job.profile] = now;
      d.avail[job.profile] = { canSend: true, at: now };
    } else if (job.detail === 'limit-reached') {
      const r = parseReset(data && data.text, now, d.settings.tz);
      const prev = d.avail[job.profile];
      const keep = prev && prev.canSend === false && prev.chatUrl && now < (prev.resetAt || prev.at + 5 * 3600e3) ? { chatUrl: prev.chatUrl, chatTitle: prev.chatTitle } : {};
      d.avail[job.profile] = Object.assign({ canSend: false, at: now, resetText: r.resetText, resetAt: r.resetAt }, keep);
    }
    this.store.log(`[${job.profile}] ${job.type} ${ok ? 'ok' : job.cancelled ? 'STOPPED' : 'FAILED'} (${job.source})${job.detail ? ': ' + job.detail : ''}`);
    if (this.onFinish) this.onFinish(job, ok, now);
    this.store.save();
    this.maybeRetry(job, ok);
    job.resolve();
  }

  maybeRetry(job, ok) {
    if (ok || job.cancelled || job.source !== 'schedule' || job.type !== 'send') return;
    if (NO_RETRY.test(job.detail || '')) return;
    const delay = RETRY_DELAYS[job.attempt - 1];
    if (delay === undefined) return;
    this.store.log(`[${job.profile}] retry ${job.attempt + 1} of ${RETRY_DELAYS.length + 1} in ${Math.round(delay / 1000)}s`);
    const t = setTimeout(() => {
      this.submit({ type: 'send', profile: job.profile, message: job.message, model: job.model, effort: job.effort, source: 'schedule', attempt: job.attempt + 1 });
    }, delay);
    if (t.unref) t.unref();
  }

  view(j) {
    return {
      id: j.id, type: j.type, profile: j.profile, source: j.source, status: j.status,
      detail: j.detail, createdAt: j.createdAt, finishedAt: j.finishedAt || null
    };
  }
}

module.exports = { Jobs, MODELS, EFFORTS, pick };