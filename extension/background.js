const origin = (port) => `http://127.0.0.1:${Number(port) || 7788}`;

const post = async (port, path, body) => {
  const r = await fetch(`${origin(port)}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return Object.assign(j, { ok: r.ok });
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.t === 'job') {
      const r = await fetch(`${origin(msg.port)}/ext/job?id=${encodeURIComponent(msg.id)}`);
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.profile) await chrome.storage.local.set({ profile: j.profile, port: msg.port });
      sendResponse(r.ok ? j : { error: j.error === 'cancelled' ? 'cancelled' : 'no-job' });
    } else if (msg.t === 'report') {
      const r = await fetch(`${origin(msg.port)}/ext/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: msg.id, status: msg.status, detail: msg.detail, data: msg.data })
      });
      const j = await r.json().catch(() => ({}));
      sendResponse({ ok: true, cancelled: !!j.cancelled });
    } else if (msg.t === 'limit') {
      const s = await chrome.storage.local.get(['profile', 'port']);
      sendResponse(await post(s.port, '/ext/limit', { url: msg.url, text: msg.text, profile: s.profile }));
    } else if (msg.t === 'continue') {
      const s = await chrome.storage.local.get(['port']);
      const r = await post(s.port, '/ext/continue', { url: msg.url, at: msg.at, profile: msg.profile, title: msg.title });
      if (r.ok) await chrome.storage.local.set({ profile: msg.profile });
      sendResponse(r);
    } else if (msg.t === 'close' && sender.tab) {
      if (msg.windowToo) chrome.windows.remove(sender.tab.windowId);
      else chrome.tabs.remove(sender.tab.id);
      sendResponse({ ok: true });
    }
  })().catch((e) => sendResponse({ error: String(e) }));
  return true;
});