'use strict';
const T = require('./timeutil');

const COOLDOWN = 5 * 3600e3;
const ENFORCE_ACROSS_MIDNIGHT = true;

function toMin(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }
function fmt(min) { return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'); }
function dur(min) { return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`; }

function validate(schedules, dirs, nameOf) {
  const per = {};
  for (const sc of schedules) {
    if (!sc.enabled) continue;
    const targets = sc.profiles === 'all' ? (dirs.length ? dirs : ['*']) : sc.profiles;
    for (const p of targets) (per[p] = per[p] || []).push(toMin(sc.time));
  }
  for (const [p, arr] of Object.entries(per)) {
    arr.sort((a, b) => a - b);
    if (arr.length < 2) continue;
    for (let i = 0; i < arr.length; i++) {
      const a = arr[i];
      const wrap = i === arr.length - 1;
      if (wrap && !ENFORCE_ACROSS_MIDNIGHT) continue;
      const b = arr[(i + 1) % arr.length];
      const gap = ((b - a) + 1440) % 1440;
      if (gap < 300) {
        const who = p === '*' ? 'all accounts' : `"${nameOf(p)}"`;
        return `Sends at ${fmt(a)} and ${fmt(b)} for ${who} are only ${dur(gap)} apart. After each send the next one must be at least 5 hours later.`;
      }
    }
  }
  return null;
}

function cooldownUntil(lastSent, day, tz) {
  if (!lastSent) return 0;
  if (ENFORCE_ACROSS_MIDNIGHT) return lastSent + COOLDOWN;
  return lastSent >= T.dayStart(day, tz) ? lastSent + COOLDOWN : 0;
}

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
    if (now >= T.zonedEpoch(day, h, m, d.settings.tz)) d.fired[day + '|' + sc.id] = true;
  }

  tick(now = Date.now()) {
    const d = this.store.data;
    const s = d.settings;
    const day = T.parts(now, s.tz).date;
    const dirs = this.listProfiles().map((p) => p.dir);
    for (const sc of d.schedules) {
      if (!sc.enabled) continue;
      const key = day + '|' + sc.id;
      if (d.fired[key]) continue;
      const [h, m] = sc.time.split(':').map(Number);
      const t = T.zonedEpoch(day, h, m, s.tz);
      if (now < t) continue;
      d.fired[key] = true;
      if (now - t > s.graceMinutes * 60e3) {
        this.store.log(`Skipped ${sc.time} send: the computer was off or asleep at that time`);
        continue;
      }
      const targets = sc.profiles === 'all' ? dirs : sc.profiles.filter((x) => dirs.includes(x));
      for (const p of targets) {
        d.queue.push({
          id: this.store.rid(), schedId: sc.id, profile: p, message: sc.message, day,
          notBefore: Math.max(t, cooldownUntil(d.lastSent[p], day, s.tz))
        });
      }
    }
    const keepFrom = T.addDays(day, -2);
    for (const k of Object.keys(d.fired)) if (k.slice(0, 10) < keepFrom) delete d.fired[k];
    this.pump(now);
    this.store.save();
  }

  pump(now) {
    const d = this.store.data;
    const s = d.settings;
    const today = T.parts(now, s.tz).date;
    const keep = [];
    for (const it of d.queue) {
      if (it.day !== today) {
        this.store.log(`Dropped queued send for ${it.profile}: day reset at 00:00`);
        continue;
      }
      if (it.notBefore > now) { keep.push(it); continue; }
      const until = cooldownUntil(d.lastSent[it.profile], today, s.tz);
      if (until > now) {
        it.notBefore = until;
        if (until >= T.nextMidnight(today, s.tz)) {
          this.store.log(`Skipped send for ${it.profile}: 5h cooldown ends after midnight`);
        } else {
          keep.push(it);
        }
        continue;
      }
      if (this.jobs.pendingSend(it.profile)) {
        it.notBefore = now + 30e3;
        keep.push(it);
        continue;
      }
      this.jobs.submit({ type: 'send', profile: it.profile, message: it.message, source: 'schedule' });
    }
    d.queue = keep;
  }
}

module.exports = { Scheduler, validate, COOLDOWN, cooldownUntil };
