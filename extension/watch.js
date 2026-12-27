(function () {
  const KEY = '__autoclaude_dismissed';
  let open = false;
  let retryAt = 0;

  const dismissed = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } };
  const dismiss = (path, until) => {
    const d = dismissed();
    d[path] = until;
    try { sessionStorage.setItem(KEY, JSON.stringify(d)); } catch (e) {}
  };
  let noticeHost = null;
  let noticeKey = '';
  const clearNotice = () => { if (noticeHost) { noticeHost.remove(); noticeHost = null; } };
  const log = (...a) => { try { console.log('[AutoClaude]', ...a); } catch (e) {} };
  try { log('limit watcher running, extension v' + chrome.runtime.getManifest().version); } catch (e) {}

  function notice(text, key, refresh, label) {
    if (noticeKey === key) return;
    noticeKey = key;
    clearNotice();
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<style>.n{position:fixed;left:16px;bottom:16px;z-index:2147483647;max-width:min(380px,90vw);background:#1f1d1a;color:#fff;border-radius:12px;padding:12px 14px;font:14px/1.4 system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35)}' +
      'b{display:block;margin-bottom:2px}.a{display:flex;gap:8px;margin-top:10px}button{border:0;border-radius:8px;padding:7px 12px;font:600 13px system-ui,sans-serif;cursor:pointer;background:#efece5;color:#1f1d1a}.y{background:#c15f3c;color:#fff}</style>' +
      '<div class="n" role="alert"><b>AutoClaude</b><span class="m"></span><div class="a"><button class="y"></button><button class="x">Dismiss</button></div></div>';
    root.querySelector('.m').textContent = text;
    root.querySelector('.y').textContent = label || (refresh ? 'Refresh page' : 'Try again');
    root.querySelector('.y').onclick = () => {
      if (refresh) { location.reload(); return; }
      retryAt = 0;
      noticeKey = '';
      clearNotice();
    };
    root.querySelector('.x').onclick = clearNotice;
    noticeHost = host;
    document.documentElement.appendChild(host);
  }

  const local = (ts) => new Date(ts - new Date(ts).getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  function prompt(info, path, url) {
    open = true;
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<style>.o{position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.45);display:grid;place-items:center;font:15px/1.4 system-ui,sans-serif}' +
      '.c{background:#fff;color:#1f1d1a;border-radius:14px;padding:20px;width:min(360px,92vw);box-shadow:0 12px 40px rgba(0,0,0,.3)}' +
      'h2{margin:0 0 6px;font-size:18px}p{margin:0}.hint{margin-top:6px;font-size:12.5px;color:#6d675e}label{display:block;margin:12px 0 4px;font-size:13px;color:#6d675e}' +
      'input{box-sizing:border-box;width:100%;padding:8px;border:1px solid #d8d3c8;border-radius:8px;font:inherit;background:#fff;color:#1f1d1a}' +
      '.a{display:flex;gap:8px;margin-top:16px}button{flex:1;border:0;border-radius:9px;padding:10px;font:600 14px system-ui,sans-serif;cursor:pointer;background:#efece5;color:#1f1d1a}' +
      '.y{background:#c15f3c;color:#fff}.k{width:100%;margin-top:8px;background:#f7e6de;color:#c15f3c}.e{color:#b3261e;font-size:13px;margin-top:8px}</style>' +
      '<div class="o"><div class="c" role="dialog" aria-modal="true"><h2>Limit reached</h2><p>Set schedule for continue?</p>' +
      '<label>Send "continue" at</label><input type="datetime-local" class="t">' +
      '<div class="a"><button class="n">No</button><button class="y">Yes (once)</button></div>' +
      '<button class="k">Keep continuing until done</button>' +
      '<p class="hint">Continues after reset, then reopens every 5h to check if the session finished.</p>' +
      '<div class="e"></div></div></div>';
    const q = (s) => root.querySelector(s);
    q('.t').value = local(info.resetAt);
    const close = () => { host.remove(); open = false; };
    q('.n').onclick = () => { dismiss(path, info.resetAt); close(); };
    const submit = async (repeat, btn) => {
      const at = new Date(q('.t').value).getTime();
      if (!at) { q('.e').textContent = 'Pick a time'; return; }
      q('.y').disabled = true; q('.k').disabled = true;
      const r = await chrome.runtime.sendMessage({ t: 'continue', url, at, title: title(), repeat: !!repeat }).catch(() => null);
      if (r && r.ok) { dismiss(path, at); close(); return; }
      q('.y').disabled = false; q('.k').disabled = false;
      q('.e').textContent = (r && r.error) || 'Could not reach AutoClaude on this computer';
    };
    q('.y').onclick = () => submit(false, q('.y'));
    q('.k').onclick = () => submit(true, q('.k'));
    ['focusin', 'focusout'].forEach((t) => host.addEventListener(t, (e) => e.stopPropagation()));
    document.documentElement.appendChild(host);
  }

  const title = () => document.title.replace(/\s*[-\u2013|]\s*Claude\s*$/, '');
  let checking = false;
  let reportedKey = '';
  let reportedAt = 0;
  setInterval(async () => {
    const path = location.pathname;
    if (checking || window.__acRunning || !path.startsWith('/chat/') || Date.now() < retryAt) return;
    const text = window.__acBanner();
    if (!text) { reportedKey = ''; return; }
    const key = path + '|' + text.slice(0, 160);
    const canPrompt = !open && (dismissed()[path] || 0) <= Date.now();
    const due = key !== reportedKey || Date.now() - reportedAt > 5 * 60e3;
    if (!canPrompt && !due) return;
    checking = true;
    try {
      const url = location.origin + path;
      log('limit detected:', text);
      const info = await chrome.runtime.sendMessage({ t: 'limit', url, text, title: title() });
      if (!info || !info.ok) {
        retryAt = Date.now() + 30000;
        const why = (info && info.error) || 'The AutoClaude extension did not get an answer from the agent.';
        log('cannot report the limit:', why);
        if (canPrompt) notice('Limit reached, but a continue could not be offered. ' + why, 'e:' + why, false);
      } else {
        reportedKey = key;
        reportedAt = Date.now();
        if (canPrompt) {
          clearNotice();
          noticeKey = '';
          if (info.scheduled) {
            dismiss(path, info.scheduled);
            notice('A continue is already scheduled for this chat.', 's:' + info.scheduled, false, 'OK');
          } else if (location.pathname === path) prompt(info, path, url);
        }
      }
    } catch (e) {
      retryAt = Date.now() + 30000;
      const stale = /context invalidated|receiving end does not exist/i.test(String((e && e.message) || e));
      log('cannot report the limit:', e && e.message ? e.message : e);
      if (canPrompt) {
        if (stale) notice('Limit reached, but the AutoClaude extension was reloaded or updated since this page opened. Refresh the page and it will offer to schedule a continue.', 'stale', true);
        else notice('Limit reached, but the AutoClaude extension failed: ' + ((e && e.message) || e), 'x:' + ((e && e.message) || e), false);
      }
    }
    checking = false;
  }, 2000);
})();