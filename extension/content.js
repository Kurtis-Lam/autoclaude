(function () {
  const KEY = '__autoclaude_job';
  let ctx = null;
  const m = location.hash.match(/autoclaude=([a-f0-9]{16,64})(?:&port=(\d+))?/);
  if (m) {
    ctx = { id: m[1], port: m[2] || '7788' };
    try { sessionStorage.setItem(KEY, JSON.stringify(ctx)); } catch (e) {}
  } else {
    try { ctx = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) {}
  }
  if (!ctx || window.__acRunning) return;
  window.__acRunning = true;

  class Stopped extends Error {}
  let stopped = false;
  let beat = null;
  let clicked = false;
  const sleep = async (ms) => {
    await new Promise((r) => setTimeout(r, ms));
    if (stopped) throw new Stopped();
  };
  const ask = (msg) => chrome.runtime.sendMessage(Object.assign({ id: ctx.id, port: ctx.port }, msg));
  const report = async (status, detail, data) => {
    const r = await ask({ t: 'report', status, detail, data }).catch(() => null);
    if (r && r.cancelled) stopped = true;
    if (stopped) throw new Stopped();
  };
  const finish = async (ok, detail, data) => {
    clearInterval(beat);
    try { sessionStorage.removeItem(KEY); } catch (e) {}
    await ask({ t: 'report', status: ok ? 'done' : 'failed', detail, data }).catch(() => null);
  };

  const fire = (e) => {
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((t) => {
      const C = t.indexOf('pointer') === 0 ? PointerEvent : MouseEvent;
      e.dispatchEvent(new C(t, { bubbles: true, cancelable: true, view: window, button: 0, pointerId: 1, isPrimary: true }));
    });
  };
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
  const norm = (s) => s.toLowerCase().replace(/\s+/g, '');
  const find = (sel, fn) => {
    const l = document.querySelectorAll(sel);
    for (let i = 0; i < l.length; i++) if (vis(l[i]) && fn(txt(l[i]), l[i])) return l[i];
    return null;
  };
  const starts = (t, w) => {
    t = t.toLowerCase(); w = w.toLowerCase();
    return t.indexOf(w) === 0 && !/[a-z]/.test(t.charAt(w.length));
  };
  const composer = () => document.querySelector('div[contenteditable="true"]');
  const selector = () =>
    document.querySelector('[data-testid="model-selector-dropdown"]') ||
    find('button', (t) => /(haiku|sonnet|opus|fable|mythos)/i.test(t));
  const bodyText = () => (document.body ? document.body.innerText : '');
  const MENU = '[role=menuitem],[role=option],[role=menuitemradio],[data-radix-collection-item]';

  const captcha = () => {
    const t = bodyText().toLowerCase();
    const f = [].slice.call(document.querySelectorAll('iframe')).some((x) => /captcha|challenge|turnstile|recaptcha|hcaptcha/i.test(x.src || ''));
    return f || /verify you are human|confirm you are human|checking your browser|security verification|captcha/.test(t);
  };

  async function waitFor(fn, seconds) {
    for (let i = 0; i < seconds * 2; i++) {
      if (captcha()) {
        await report('captcha');
        while (captcha()) { await sleep(3000); await report('captcha'); }
        await report('progress', 'verification cleared');
      }
      const v = fn();
      if (v) return v;
      await sleep(500);
    }
    return null;
  }

  const limitHit = () =>
    /(you(?:'|’)ve (?:hit|reached) your (?:usage |message |session )?limit|usage limit reached|you(?:'|’)re out of (?:free )?messages|you(?:'|’)ve run out of)/i.test(bodyText());

  async function runUsage(job) {
    await report('progress', 'reading usage page');
    const ok = await waitFor(() => /usage/i.test(bodyText()) && /%/.test(bodyText()), 45);
    if (!ok) return finish(false, 'Usage page did not show percentages (not logged in, or layout changed)');
    await sleep(1500);
    return finish(true, 'usage read', { text: bodyText().slice(0, 6000) });
  }

  async function runSend(job) {
    await report('progress', 'waiting for chat box');
    const c = await waitFor(() => { const e = composer(); return e && vis(e) ? e : null; }, job.pageTimeout || 60);
    if (!c) return finish(false, 'Chat box not found (not logged in to claude.ai in this profile?)');
    await sleep(1500);
    if (limitHit()) return finish(false, 'limit-reached');

    await report('progress', 'selecting model');
    let b = selector();
    if (b) fire(b);
    await sleep(1000);
    const pick = () => {
      const N = job.model;
      const x = find(MENU, (t) => norm(t).indexOf(norm(N)) >= 0);
      if (x) { fire(x); return 'ok'; }
      const more = find(MENU + ',button', (t) => /more models/i.test(t));
      if (more) { fire(more); return 'more'; }
      return 'none';
    };
    let r = pick();
    if (r === 'more') { await sleep(1000); r = pick(); }
    await sleep(1000);

    const effort = () => {
      const E = job.effort;
      const l = find(MENU + ',[role=radio],[role=tab],button', (t) => starts(t, E));
      if (l) { fire(l); return 'ok'; }
      const o = find('button,[role=button]', (t) => /effort|thinking/i.test(t));
      if (o) { fire(o); return 'opened'; }
      return 'none';
    };
    let eff = effort();
    if (eff === 'opened') { await sleep(1000); eff = effort(); }
    else if (eff === 'none') {
      b = selector(); if (b) fire(b);
      await sleep(1000);
      eff = effort();
      if (eff === 'none') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    }
    await sleep(1000);

    const mb = selector();
    if (!mb || norm(txt(mb)).indexOf(norm(job.model)) < 0) return finish(false, `Model not confirmed as ${job.model}; nothing sent`);
    if (eff !== 'ok' && job.requireEffort) return finish(false, `Effort ${job.effort} not confirmed; nothing sent`);

    await report('progress', 'typing message');
    const box = composer();
    if (!box) return finish(false, 'Chat box disappeared');
    box.focus();
    document.execCommand('selectAll', false, null);
    document.execCommand('insertText', false, job.message);
    await sleep(500);
    if (txt(composer() || box).indexOf(job.message.slice(0, 20)) < 0) return finish(false, 'Could not type the message');
    await sleep(800);

    clicked = true;
    const sendBtn = document.querySelector('button[aria-label^=Send],[data-testid=send-button]');
    if (sendBtn && !sendBtn.disabled) sendBtn.click();
    else {
      const e = composer();
      e.focus();
      ['keydown', 'keypress', 'keyup'].forEach((t) => e.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })));
    }
    const sent = await waitFor(() => location.pathname.indexOf('/chat/') === 0, 30);
    if (!sent) return finish(false, 'Message not confirmed as sent');
    await finish(true, 'sent');
    if (job.closeWindow) { await sleep(15000); ask({ t: 'close', windowToo: true }); }
  }

  const abandon = async () => {
    clearInterval(beat);
    try { sessionStorage.removeItem(KEY); } catch (e) {}
    if (clicked) await ask({ t: 'report', status: 'done', detail: 'sent' }).catch(() => null);
    await ask({ t: 'close', windowToo: false }).catch(() => {});
  };

  (async () => {
    const job = await ask({ t: 'job' }).catch(() => null);
    if (job && job.error === 'cancelled') return abandon();
    if (!job || job.error) { try { sessionStorage.removeItem(KEY); } catch (e) {} return; }
    beat = setInterval(() => {
      ask({ t: 'report', status: 'heartbeat' }).then((r) => { if (r && r.cancelled) stopped = true; }).catch(() => {});
    }, 2000);
    try {
      if (job.type === 'usage') await runUsage(job);
      else await runSend(job);
    } catch (e) {
      if (e instanceof Stopped) return abandon();
      await finish(false, 'Script error: ' + e.message);
    }
  })();
})();