const origin = (port) => `http://127.0.0.1:${Number(port) || 7788}`;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.t === 'job') {
      const r = await fetch(`${origin(msg.port)}/ext/job?id=${encodeURIComponent(msg.id)}`);
      const j = await r.json().catch(() => ({}));
      sendResponse(r.ok ? j : { error: j.error === 'cancelled' ? 'cancelled' : 'no-job' });
    } else if (msg.t === 'report') {
      const r = await fetch(`${origin(msg.port)}/ext/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: msg.id, status: msg.status, detail: msg.detail, data: msg.data })
      });
      const j = await r.json().catch(() => ({}));
      sendResponse({ ok: true, cancelled: !!j.cancelled });
    } else if (msg.t === 'close' && sender.tab) {
      if (msg.windowToo) chrome.windows.remove(sender.tab.windowId);
      else chrome.tabs.remove(sender.tab.id);
      sendResponse({ ok: true });
    }
  })().catch((e) => sendResponse({ error: String(e) }));
  return true;
});