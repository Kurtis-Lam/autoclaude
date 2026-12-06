const origin = (port) => `http://127.0.0.1:${Number(port) || 7788}`;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.t === 'job') {
      const r = await fetch(`${origin(msg.port)}/ext/job?id=${encodeURIComponent(msg.id)}`);
      sendResponse(r.ok ? await r.json() : { error: 'no-job' });
    } else if (msg.t === 'report') {
      await fetch(`${origin(msg.port)}/ext/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: msg.id, status: msg.status, detail: msg.detail, data: msg.data })
      });
      sendResponse({ ok: true });
    } else if (msg.t === 'close' && sender.tab) {
      if (msg.windowToo) chrome.windows.remove(sender.tab.windowId);
      else chrome.tabs.remove(sender.tab.id);
      sendResponse({ ok: true });
    }
  })().catch((e) => sendResponse({ error: String(e) }));
  return true;
});
