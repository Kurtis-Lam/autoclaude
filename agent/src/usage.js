'use strict';

function segment(text, startRe, len) {
  const m = text.match(startRe);
  if (!m) return null;
  const seg = text.slice(m.index, m.index + len);
  const out = {};
  const pct = seg.match(/(\d{1,3})\s*%\s*(?:used)?/i);
  if (pct) out.percentUsed = Math.min(100, Number(pct[1]));
  const rs = seg.match(/resets?\s+((?:in|at|on)\s.{2,32}?)(?=\s\d{1,3}\s*%|\sresets?\b|\sweekly|\scurrent|\slearn|\sextra|$)/i);
  if (rs) out.resets = rs[1].trim();
  return Object.keys(out).length ? out : null;
}

function parseUsage(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const out = { raw: t.slice(0, 1500) };
  const session = segment(t, /current session/i, 220) || segment(t, /session/i, 220);
  const weekly = segment(t, /weekly/i, 260);
  if (session) out.session = session;
  if (weekly) out.weekly = weekly;
  out.limitReached = !!(session && session.percentUsed >= 100) || /limit reached/i.test(t);
  return out;
}

module.exports = { parseUsage };
