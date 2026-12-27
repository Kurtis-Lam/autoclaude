(function () {
  const KEY = '__autoclaude_job';
  let ctx = null;
  const m = location.hash.match(/autoclaude=([a-f0-9]{16,64})(?:&port=(\d+))?/);
  if (m) {
    ctx = { id: m[1], port: m[2] || '7788' };
    try { sessionStorage.setItem(KEY, JSON.stringify(ctx)); } catch (e) { }
  } else {
    try { ctx = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { }
  }
  if (!ctx || window.__acRunning) return;
  window.__acRunning = true;
  const log = (...a) => { try { console.log('[AutoClaude]', ...a); } catch (e) { } };
  log('job', ctx.id, 'on', location.pathname);

  class Stopped extends Error { }
  let stopped = false;
  let beat = null;
  let clicked = false;
  const sleep = async (ms) => {
    await new Promise((r) => setTimeout(r, ms));
    if (stopped) throw new Stopped();
  };
  const ask = (msg) => chrome.runtime.sendMessage(Object.assign({ id: ctx.id, port: ctx.port }, msg));
  const report = async (status, detail, data) => {
    log(status, detail || '');
    const r = await ask({ t: 'report', status, detail, data }).catch(() => null);
    if (r && r.cancelled) stopped = true;
    if (stopped) throw new Stopped();
  };
  const finish = async (ok, detail, data) => {
    log(ok ? 'DONE' : 'FAILED', detail || '');
    clearInterval(beat);
    window.__acRunning = false;
    try { sessionStorage.removeItem(KEY); } catch (e) { }
    await ask({ t: 'report', status: ok ? 'done' : 'failed', detail, data }).catch(() => null);
  };

  const fire = (e) => {
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((t) => {
      const C = t.indexOf('pointer') === 0 ? PointerEvent : MouseEvent;
      e.dispatchEvent(new C(t, { bubbles: true, cancelable: true, view: window, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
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
  const composer = () => {
    const l = document.querySelectorAll('div[contenteditable="true"],textarea');
    for (let i = 0; i < l.length; i++) if (vis(l[i])) return l[i];
    return null;
  };
  const selector = () =>
    document.querySelector('[data-testid="model-selector-dropdown"]') ||
    find('button', (t) => /(haiku|sonnet|opus|fable|mythos)/i.test(t));
  const bodyText = () => (document.body ? document.body.innerText : '');
  const MENU = '[role=menuitem],[role=option],[role=menuitemradio],[data-radix-collection-item]';

  const LIMIT_RE = window.__acLimitRe;
  const limitText = () => {
    const t = bodyText().replace(/\s+/g, ' ');
    const x = t.match(LIMIT_RE);
    return x ? t.slice(Math.max(0, x.index - 40), x.index + 220) : null;
  };
  const loggedOut = () =>
    /^\/(login|logout|signup)/.test(location.pathname) ||
    !!document.querySelector('input[type=email],input[name=email]') && !composer();

  const captcha = () => {
    const f = [].slice.call(document.querySelectorAll('iframe')).some((x) => {
      const src = x.src || '';
      if (!/captcha|challenge|turnstile/i.test(src) || /size=invisible/i.test(src)) return false;
      const r = x.getBoundingClientRect();
      return r.width >= 200 && r.height >= 50 && getComputedStyle(x).visibility !== 'hidden';
    });
    if (composer()) return false;
    return f || /verify you are human|confirm you are human|checking your browser|security verification|captcha/.test(bodyText().toLowerCase());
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

  const EFFORT_RE = {
    low: /^low\b/i,
    medium: /^(medium|med)\b/i,
    high: /^high\b/i,
    extra: /^(extra[\s-]*high|x[\s-]*high|extra)\b/i,
    max: /^(max|maximum)\b/i
  };
  const effortMatch = (t, e) => (EFFORT_RE[String(e).toLowerCase()] || new RegExp('^' + e, 'i')).test(t);
  const modelVersion = (t, name) => {
    const m = t.match(new RegExp(name.replace(/[^a-z]/gi, '') + '\\s*(\\d+(?:\\.\\d+)?)', 'i'));
    return m ? parseFloat(m[1]) : 0;
  };
  const key = (type, k, code, kc, target) =>
    target.dispatchEvent(new KeyboardEvent(type, { key: k, code, keyCode: kc, which: kc, bubbles: true, cancelable: true }));
  const triggerOpen = () => {
    const b = selector();
    return !!b && (b.getAttribute('aria-expanded') === 'true' || b.getAttribute('data-state') === 'open');
  };
  const menuOpen = () => {
    if (triggerOpen()) return true;
    const l = document.querySelectorAll('[role=menu],[role=listbox],[data-radix-popper-content-wrapper],[role=menuitem],[role=option],[role=menuitemradio]');
    for (let i = 0; i < l.length; i++) if (vis(l[i])) return true;
    return false;
  };
  async function closeMenus() {
    for (let i = 0; i < 3 && menuOpen(); i++) {
      [document.activeElement, document.body].forEach((t) => {
        if (t) { key('keydown', 'Escape', 'Escape', 27, t); key('keyup', 'Escape', 'Escape', 27, t); }
      });
      await sleep(500);
    }
    if (menuOpen()) { fire(document.body); await sleep(500); }
  }

  const hover = (e) => {
    ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove'].forEach((t) => {
      const C = t.indexOf('pointer') === 0 ? PointerEvent : MouseEvent;
      e.dispatchEvent(new C(t, { bubbles: true, cancelable: true, view: window, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    });
  };
  const modelRe = (m) => new RegExp(m.replace(/[^a-z]/gi, '') + '\\s*\\d+(?:\\.\\d+)?', 'i');
  const readState = (job) => {
    const mb = selector();
    const text = mb ? txt(mb) : '';
    const modelOk = norm(text).indexOf(norm(job.model)) >= 0;
    const rest = text.replace(modelRe(job.model), '').trim();
    return { text, modelOk, rest, effortOk: modelOk && !!rest && effortMatch(rest, job.effort) };
  };
  const menuDump = () =>
    [].slice.call(document.querySelectorAll(MENU)).filter(vis).map((e) => txt(e).slice(0, 24)).slice(0, 10).join(' | ');
  const openDiag = () => {
    const b = selector();
    const roles = [].slice.call(document.querySelectorAll('[role]')).filter(vis).map((e) => e.getAttribute('role')).filter((r, i, a) => a.indexOf(r) === i).slice(0, 8).join(',');
    return b ? `expanded=${b.getAttribute('aria-expanded')} state=${b.getAttribute('data-state')} roles=${roles || 'none'}` : 'selector missing';
  };
  async function openMenu() {
    if (menuOpen()) return true;
    const tries = [
      (b) => fire(b),
      (b) => b.click(),
      (b) => { b.focus(); key('keydown', 'Enter', 'Enter', 13, b); key('keyup', 'Enter', 'Enter', 13, b); },
      (b) => { b.focus(); key('keydown', ' ', 'Space', 32, b); key('keyup', ' ', 'Space', 32, b); },
      (b) => { b.focus(); key('keydown', 'ArrowDown', 'ArrowDown', 40, b); }
    ];
    for (const go of tries) {
      const b = selector();
      if (!b) { await sleep(400); continue; }
      go(b);
      for (let i = 0; i < 12; i++) {
        await sleep(250);
        if (menuOpen()) return true;
      }
    }
    return false;
  }

  async function chooseModel(job) {
    await report('progress', 'checking model');
    let st = readState(job);
    if (st.effortOk) return null;

    await report('progress', 'selecting model');
    if (!(await openMenu())) return `Could not open the model menu (selector shows "${st.text}"; ${openDiag()}); nothing sent`;
    if (!st.modelOk) {
      const want = norm(job.model);
      const hits = [];
      const l = document.querySelectorAll(MENU);
      for (let i = 0; i < l.length; i++) if (vis(l[i]) && norm(txt(l[i])).indexOf(want) >= 0) hits.push(l[i]);
      if (!hits.length) {
        const more = find(MENU + ',button', (t) => /more models/i.test(t));
        if (more) {
          fire(more);
          await sleep(1000);
          const l2 = document.querySelectorAll(MENU);
          for (let i = 0; i < l2.length; i++) if (vis(l2[i]) && norm(txt(l2[i])).indexOf(want) >= 0) hits.push(l2[i]);
        }
      }
      if (!hits.length) return `Model ${job.model} not found in the menu (menu: ${menuDump()}); nothing sent`;
      hits.sort((x, y) => modelVersion(txt(y), job.model) - modelVersion(txt(x), job.model));
      fire(hits[0]);
      await sleep(900);
    }

    st = readState(job);
    let eff = st.effortOk ? 'ok' : 'none';
    let dump = '';
    for (let n = 0; n < 3 && eff !== 'ok'; n++) {
      await report('progress', 'selecting effort');
      if (!(await openMenu())) break;
      const pickEffort = () => find(MENU + ',[role=radio],[role=tab],button', (t) => effortMatch(t, job.effort));
      let item = pickEffort();
      if (!item) {
        const row = find(MENU + ',button,[role=button]', (t) => /^(effort|thinking)\b/i.test(t));
        if (row) {
          hover(row);
          fire(row);
          key('keydown', 'ArrowRight', 'ArrowRight', 39, row);
          await sleep(900);
          item = pickEffort();
        }
      }
      if (item) {
        fire(item);
        eff = 'ok';
        await sleep(900);
      } else {
        dump = menuDump();
        await closeMenus();
        await sleep(500);
      }
    }

    await sleep(500);
    await closeMenus();
    await sleep(500);
    st = readState(job);
    if (!st.modelOk) return `Model not confirmed as ${job.model} (selector shows "${st.text}"); nothing sent`;
    if (st.rest && !effortMatch(st.rest, job.effort)) return `Effort ${job.effort} not confirmed (selector shows "${st.text}"); nothing sent`;
    if (!st.rest && eff !== 'ok' && job.requireEffort) return `Effort ${job.effort} not found in the menu (menu: ${dump}); nothing sent`;
    return null;
  }

  function typeInto(box, message) {
    box.focus();
    if (box.tagName === 'TEXTAREA') {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      set.call(box, message);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    document.execCommand('selectAll', false, null);
    document.execCommand('insertText', false, message);
    if (txt(box).indexOf(message.slice(0, 20)) < 0) {
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', message);
        box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      } catch (e) { }
    }
  }
  const boxText = (b) => (b.tagName === 'TEXTAREA' ? b.value : txt(b));

  async function typeMessage(message) {
    for (let i = 0; i < 3; i++) {
      const box = composer();
      if (!box) { await sleep(500); continue; }
      fire(box);
      typeInto(box, message);
      await sleep(700);
      const cur = composer();
      if (cur && boxText(cur).indexOf(message.slice(0, 20)) >= 0) return cur;
      await sleep(500);
    }
    return null;
  }
  const sendButton = () => {
    const l = document.querySelectorAll('button[aria-label="Send message"],button[aria-label^="Send"],[data-testid="send-button"]');
    for (let i = 0; i < l.length; i++) if (vis(l[i])) return l[i];
    return null;
  };
  const enabled = (b) => !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  const pressEnter = (e) => {
    e.focus();
    ['keydown', 'keypress', 'keyup'].forEach((t) => e.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })));
  };
  const userCount = () => document.querySelectorAll('[data-testid="user-message"]').length;

  async function runSend(job, doneDetail = 'sent') {
    await report('progress', 'waiting for chat box');
    const limitNow = () => (job.chat ? window.__acBanner() : limitText());
    let before = 0;
    const isSent = () => {
      if (document.querySelector('button[aria-label^="Stop"]')) return true;
      if (!job.chat) return location.pathname.indexOf('/chat/') === 0;
      const box = composer();
      return userCount() > before || (!!box && boxText(box).indexOf(job.message.slice(0, 20)) < 0);
    };
    let early = null;
    const c = await waitFor(() => { if (loggedOut()) return 'out'; early = limitNow(); if (early) return 'limit'; return composer(); }, job.pageTimeout || 60);
    if (c === 'out') return finish(false, 'Not logged in to claude.ai in this Chrome profile');
    if (c === 'limit') return finish(false, 'limit-reached', { text: early });
    if (!c) return finish(false, 'Chat box not found on ' + location.pathname + ' (not logged in, or claude.ai layout changed)');
    await sleep(job.chat ? 4000 : 1500);
    const pre = limitNow();
    if (pre) return finish(false, 'limit-reached', { text: pre });

    if (job.selectModel) {
      const bad = await chooseModel(job);
      if (bad) return finish(false, bad);
      await report('progress', 'closing menu');
      await closeMenus();
      await sleep(700);
    }

    await report('progress', 'typing message');
    const box = await waitFor(composer, 15);
    if (!box) return finish(false, 'Chat box disappeared after choosing the model');
    const typed = await typeMessage(job.message);
    if (!typed) return finish(false, 'Could not type the message into the chat box');
    await sleep(600);

    await report('progress', 'sending');
    before = userCount();
    clicked = true;
    let how = '';
    const attempt = async () => {
      let btn = null;
      for (let i = 0; i < 12 && !enabled(btn); i++) {
        btn = sendButton();
        if (!enabled(btn)) await sleep(500);
      }
      const e = composer() || typed;
      if (enabled(btn)) { btn.click(); how = 'clicked the send button'; }
      else { pressEnter(e); how = enabled(btn) ? 'pressed Enter' : 'pressed Enter (send button ' + (btn ? 'stayed disabled' : 'not found') + ')'; }
    };
    let blocked = null;
    const confirmSent = (secs) => waitFor(() => {
      if (isSent()) return true;
      blocked = limitNow();
      return !!blocked;
    }, secs);

    await attempt();
    const sent = await confirmSent(35);
    if (blocked) { clicked = false; return finish(false, 'limit-reached', { text: blocked }); }
    if (!sent) { clicked = false; return finish(false, 'Message not confirmed as sent (the chat did not open; ' + how + ')'); }
    await sleep(4000);
    const after = limitNow();
    if (after) return finish(false, 'limit-reached', { text: after });
    await finish(true, doneDetail);
    if (job.closeWindow) { await sleep(15000); ask({ t: 'close', windowToo: true }); }
  }

  const continuePromptButton = () => {
    const l = document.querySelectorAll('button');
    for (let i = 0; i < l.length; i++) {
      const b = l[i];
      if (!vis(b) || b.closest('nav,header') || !enabled(b)) continue;
      if (/^(continue|continue generating|resume)$/i.test(txt(b))) return b;
    }
    return null;
  };
  const lastAssistantText = () => {
    const l = document.querySelectorAll('[data-testid="assistant-message"],.font-claude-message,.font-claude-response');
    for (let i = l.length - 1; i >= 0; i--) {
      if (vis(l[i])) {
        const t = txt(l[i]);
        if (t) return t;
      }
    }
    return '';
  };
  const looksUnfinished = (t) => {
    if (!t) return false;
    if (/response (?:was )?(?:paused|stopped|interrupted|cut off)|maximum (?:output )?length|length limit/i.test(t)) return true;
    const fences = t.match(/```/g);
    if (fences && fences.length % 2 === 1) return true;
    const tail = t.slice(-260);
    return /(?:let me|i(?:'ll| will)|ready to|shall i|would you like me to|want me to|say\s+"?continue"?\s+to)\s+continue\b|to be continued\b|\bpart \d+\s+of\s+\d+\b/i.test(tail);
  };

  async function runContinueCheck(job) {
    await report('progress', 'checking if the session finished');
    let early = null;
    const c = await waitFor(() => {
      if (loggedOut()) return 'out';
      early = window.__acBanner() || limitText();
      if (early) return 'limit';
      return composer();
    }, job.pageTimeout || 60);
    if (c === 'out') return finish(false, 'Not logged in to claude.ai in this Chrome profile');
    if (c === 'limit') return finish(false, 'limit-reached', { text: early });
    if (!c) return finish(false, 'Chat box not found on ' + location.pathname + ' (not logged in, or claude.ai layout changed)');
    await sleep(3000);
    const lim = window.__acBanner() || limitText();
    if (lim) return finish(false, 'limit-reached', { text: lim });
    if (document.querySelector('button[aria-label^="Stop"]')) {
      await finish(true, 'still-running');
      await closeAfter();
      return;
    }
    const contBtn = continuePromptButton();
    if (contBtn) {
      await report('progress', 'clicking continue');
      fire(contBtn);
      await sleep(4000);
      const after = window.__acBanner() || limitText();
      if (after) return finish(false, 'limit-reached', { text: after });
      await finish(true, 'continued');
      if (job.closeWindow) { await sleep(15000); ask({ t: 'close', windowToo: true }); }
      return;
    }
    const last = lastAssistantText();
    if (!looksUnfinished(last)) {
      await finish(true, 'session-finished');
      await closeAfter();
      return;
    }
    await runSend(Object.assign({}, job, { selectModel: false }), 'continued');
  }

  async function runCheck() {
    await report('progress', 'looking for the limit popup');
    const start = Date.now();
    let hit = null;
    let composerAt = 0;
    let noted = 0;
    for (; ;) {
      hit = limitText() || (window.__acBanner && window.__acBanner());
      if (hit || loggedOut()) break;
      const now = Date.now();
      const hidden = document.visibilityState !== 'visible';
      if (!composerAt && composer()) composerAt = now;
      if (composerAt && now - composerAt >= (hidden ? 14000 : 7000)) break;
      if (now - start >= (hidden ? 40000 : 25000)) break;
      if (hidden && now - noted >= 5000) { noted = now; await report('progress', 'waiting for the page to become visible'); }
      await sleep(250);
    }
    if (hit) await finish(false, 'limit-reached', { text: hit });
    else if (loggedOut()) return finish(false, 'Not logged in to claude.ai in this Chrome profile');
    else if (composer()) await finish(true, 'can-send');
    else return finish(false, captcha() ? 'Human verification is blocking claude.ai in this Chrome profile' : 'Claude did not load within 25 seconds');
    await closeAfter();
  }

  async function closeAfter() {
    await sleep(1200);
    ask({ t: 'close', windowToo: true });
  }

  const abandon = async () => {
    clearInterval(beat);
    window.__acRunning = false;
    try { sessionStorage.removeItem(KEY); } catch (e) { }
    if (clicked) await ask({ t: 'report', status: 'done', detail: 'sent' }).catch(() => null);
    await ask({ t: 'close', windowToo: false }).catch(() => { });
  };

  (async () => {
    let job = null;
    for (let i = 0; i < 10; i++) {
      job = await ask({ t: 'job' }).catch(() => null);
      if (job && (!job.error || job.error === 'cancelled' || job.error === 'no-job')) break;
      await new Promise((r) => setTimeout(r, 3000));
    }
    if (job && job.reload) return setTimeout(() => location.reload(), 2500);
    if (job && job.error === 'cancelled') return abandon();
    if (!job || job.error) { window.__acRunning = false; try { sessionStorage.removeItem(KEY); } catch (e) { } return; }
    if (job.type === 'reload') {
      window.__acRunning = false;
      try { sessionStorage.removeItem(KEY); } catch (e) { }
      await ask({ t: 'report', status: 'done', detail: 'reloaded' }).catch(() => null);
      await ask({ t: 'reload' }).catch(() => null);
      return;
    }
    beat = setInterval(() => {
      ask({ t: 'report', status: 'heartbeat' }).then((r) => { if (r && r.cancelled) stopped = true; }).catch(() => { });
    }, 2000);
    try {
      if (job.type === 'check') await runCheck();
      else if (job.type === 'continue-check') await runContinueCheck(job);
      else await runSend(job);
    } catch (e) {
      if (e instanceof Stopped) return abandon();
      await finish(false, 'Script error: ' + e.message);
    }
  })();
})();