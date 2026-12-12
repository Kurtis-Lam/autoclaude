'use strict';
const T = require('./timeutil');

const LIMIT_RE = /(upgrade to keep chatting|keep chatting with claude|you(?:\u2019|'|\s)?(?:ve|have)?\s*(?:hit|reached) (?:your|the|a)[^.]{0,40}limit|limit (?:reached|hit)|(?:out of|run out of) (?:free )?(?:messages|usage)|you(?:'|\u2019)re out of (?:free )?(?:messages|usage)|free (?:messages|usage) (?:return|reset|renew)[^.]{0,40}|(?:usage|message|session|daily|free)[a-z ]{0,12}limit[^.]{0,80}reset)/i;

function limitSnippet(text) {
  const t = String(text || '').replace(/\s+/g, ' ');
  const m = t.match(LIMIT_RE);
  if (!m) return null;
  return t.slice(Math.max(0, m.index - 40), m.index + 220);
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function parseReset(text, now, tz) {
  const t = String(text || '').replace(/\s+/g, ' ');
  const out = { resetText: '', resetAt: null };
  const rel = t.match(/\b(?:in|after)\s+(?:(\d+)\s*(?:hours?|hrs?|h)\b)?\s*(?:and\s+)?(?:(\d+)\s*(?:minutes?|mins?|m)\b)?/i);
  if (rel && (rel[1] || rel[2])) {
    const ms = ((+rel[1] || 0) * 60 + (+rel[2] || 0)) * 60e3;
    out.resetAt = now + ms;
    out.resetText = rel[0].trim();
    return out;
  }
  const wd = t.match(/reset(?:s)?\s+(?:on\s+)?(tomorrow|sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?,?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (wd) {
    let h = +wd[2];
    const mi = +(wd[3] || 0);
    const ap = wd[4].toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    if (h <= 23 && mi <= 59) {
      const day = T.parts(now, tz).date;
      const key = wd[1].toLowerCase();
      let ahead = 1;
      if (key !== 'tomorrow') {
        const today = new Date(day + 'T00:00:00Z').getUTCDay();
        ahead = (DAYS.indexOf(key) - today + 7) % 7;
      }
      let ts = T.zonedEpoch(T.addDays(day, ahead), h, mi, tz);
      if (ts <= now) ts = T.zonedEpoch(T.addDays(day, ahead + 7), h, mi, tz);
      out.resetAt = ts;
      out.resetText = wd[0].replace(/^resets?\s+(on\s+)?/i, '').trim();
      return out;
    }
  }
  const abs = t.match(/(?:at|until|after|reset(?:s)?)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (abs) {
    let h = +abs[1];
    const mi = +(abs[2] || 0);
    const ap = (abs[3] || '').toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    if (h <= 23 && mi <= 59 && (ap || abs[2])) {
      const day = T.parts(now, tz).date;
      let ts = T.zonedEpoch(day, h, mi, tz);
      if (ts <= now) ts = T.zonedEpoch(T.addDays(day, 1), h, mi, tz);
      out.resetAt = ts;
      out.resetText = abs[0].replace(/^(at|until|after|resets?)\s+/i, '').trim();
    }
  }
  return out;
}

module.exports = { limitSnippet, parseReset, LIMIT_RE };