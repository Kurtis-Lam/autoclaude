'use strict';
const crypto = require('crypto');
const { parseUsage } = require('./usage');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RUN_TIMEOUT = 120e3;
const CAPTCHA_TIMEOUT = 15 * 60e3;

class Jobs {
  constructor({ store, launch, sim }) {
    this.store = store;
    this.launchFn = launch;
    this.sim = sim || null;
    this.map = new Map();
    this.recent = [];
    this.chain = Promise.resolve();
  }

  submit(o) {
    const s = this.store.data.settings;
    const job = {
      id: crypto.randomBytes(12).toString('hex'),
      type: o.type || 'send',
      profile: o.profile,
      message: o.message || s.defaultMessage,
      model: s.model,
      effort: s.effort,
      requireEffort: s.requireEffort,
      closeWindow: s.closeWindow,
      source: o.source || 'manual',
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
    this.chain = this.chain.then(() => this.exec(job)).catch(() => {});
    return job;
  }

  pendingSend(profile) {
    return this.recent.some((j) => j.profile === profile && j.type === 'send' && !j.finished);
  }

  async exec(job) {
    const port = this.store.data.settings.port;
    const base = job.type === 'usage' ? 'https://claude.ai/settings/usage' : 'https://claude.ai/new';
    job.status = 'launching';
    job.startedAt = Date.now();
    this.arm(job, 90e3);
    try {
      if (this.sim) this.sim(job, this);
      else this.launchFn(job.profile, `${base}#autoclaude=${job.id}&port=${port}`);
    } catch (e) {
      this.finish(job, false, 'Cannot launch Chrome: ' + e.message);
    }
    await job.done;
    if (!this.sim) await sleep(3000);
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
      id: j.id, type: j.type, message: j.message, model: j.model, effort: j.effort,
      requireEffort: j.requireEffort, closeWindow: j.closeWindow, pageTimeout: 60
    };
  }

  report(id, r) {
    const j = this.map.get(id);
    if (!j || j.finished) return false;
    const status = r.status;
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
    return true;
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
    if (ok && job.type === 'send') d.lastSent[job.profile] = now;
    if (job.type === 'usage' && ok && data && data.text) d.usage[job.profile] = Object.assign({ at: now }, parseUsage(data.text));
    if (!ok && job.detail === 'limit-reached') d.usage[job.profile] = { at: now, limitReached: true, source: 'send' };
    this.store.log(`[${job.profile}] ${job.type} ${ok ? 'ok' : 'FAILED'} (${job.source})${job.detail ? ': ' + job.detail : ''}`);
    this.store.save();
    job.resolve();
  }

  view(j) {
    return {
      id: j.id, type: j.type, profile: j.profile, source: j.source, status: j.status,
      detail: j.detail, createdAt: j.createdAt, finishedAt: j.finishedAt || null
    };
  }
}

module.exports = { Jobs };
