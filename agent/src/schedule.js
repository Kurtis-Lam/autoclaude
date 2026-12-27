'use strict';
const T = require('./timeutil');

const GRACE = 60 * 60e3;

class Scheduler {
  constructor({ store, jobs, listProfiles }) {
    this.store = store;
    this.jobs = jobs;
    this.listProfiles = listProfiles;
  }

  markPast(sc, now = Date.now()) {
    const d = this.store.data;
    const day = T.parts(now, d.settings.tz).date;
    const [h, m] = sc.time.split(':').map(Number);
    const key = day + '|' + sc.id;
    if (now >= T.zonedEpoch(day, h, m, d.settings.tz)) d.fired[key] = true;
    else delete d.fired[key];
  }

  tick(now = Date.now()) {
    const d = this.store.data;
    const day = T.parts(now, d.settings.tz).date;
    for (const sc of d.schedules) {
      const key = day + '|' + sc.id;
      if (!sc.enabled || d.fired[key]) continue;
      const [h, m] = sc.time.split(':').map(Number);
      const t = T.zonedEpoch(day, h, m, d.settings.tz);
      if (now < t) continue;
      d.fired[key] = true;
      if (now - t > GRACE) {
        this.store.error('Schedule ' + sc.time, 'Missed: the Mac was off or asleep at that time');
        continue;
      }
      for (const p of this.listProfiles()) {
        if (sc.profiles === 'all' || sc.profiles.includes(p.dir)) this.jobs.submit({ type: 'send', profile: p.dir, model: sc.model, effort: sc.effort, message: sc.message, source: 'schedule' });
      }
    }
    for (const c of d.continues) {
      if (c.status !== 'pending' || now < c.at) continue;
      if (now - c.at > GRACE) {
        Object.assign(c, { status: 'failed', detail: 'Missed: the computer was off or asleep', doneAt: now });
        this.store.error('Continue', 'Missed: the Mac was off or asleep at that time');
        continue;
      }
      c.status = 'running';
      const type = c.phase === 'check' && c.url ? 'continue-check' : 'send';
      this.jobs.submit({ type, profile: c.profile, message: c.message || (c.url ? 'continue' : undefined), url: c.url || undefined, continueId: c.id, source: 'continue' });
    }
    d.continues = d.continues.filter((c) => !c.doneAt || now - c.doneAt < 24 * 3600e3);
    const keepFrom = T.addDays(day, -2);
    for (const k of Object.keys(d.fired)) if (k.slice(0, 10) < keepFrom) delete d.fired[k];
    this.store.save();
  }
}

module.exports = { Scheduler };