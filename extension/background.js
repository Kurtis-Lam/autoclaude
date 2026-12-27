const origin = (port) => `http://127.0.0.1:${Number(port) || 7788}`;

const post = async (port, path, body) => {
  let r;
  try {
    r = await fetch(`${origin(port)}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (e) {
    return { ok: false, error: `Cannot reach the AutoClaude agent on this computer (port ${Number(port) || 7788}). Is it running? Try "autoclaude status".` };
  }
  const j = await r.json().catch(() => ({}));
  return Object.assign(j, { ok: r.ok });
};

const newStamp = async (port) => {
  const r = await fetch(`${origin(port)}/ext/stamp`).then((x) => x.json()).catch(() => null);
  if (!r || !r.stamp) return null;
  const s = await chrome.storage.local.get('stamp');
  return s.stamp === r.stamp ? null : r.stamp;
};

const accountEmail = async () => {
  try {
    const u = await chrome.identity.getProfileUserInfo({ accountStatus: 'ANY' });
    return (u && u.email) || '';
  } catch (e) {
    return '';
  }
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.t === 'job') {
      const stamp = await newStamp(msg.port);
      if (stamp) {
        await chrome.storage.local.set({ stamp });
        sendResponse({ reload: true });
        setTimeout(() => chrome.runtime.reload(), 200);
        return;
      }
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
      sendResponse(await post(s.port, '/ext/limit', { url: msg.url, text: msg.text, title: msg.title, profile: s.profile, email: await accountEmail() }));
    } else if (msg.t === 'continue') {
      const s = await chrome.storage.local.get(['profile', 'port']);
      const r = await post(s.port, '/ext/continue', { url: msg.url, at: msg.at, profile: s.profile, email: await accountEmail(), title: msg.title, repeat: !!msg.repeat });
      if (r.ok && r.profile) await chrome.storage.local.set({ profile: r.profile });
      sendResponse(r);
    } else if (msg.t === 'reload' && sender.tab) {
      sendResponse({ ok: true });
      await chrome.windows.remove(sender.tab.windowId).catch(() => {});
      setTimeout(() => chrome.runtime.reload(), 200);
    } else if (msg.t === 'close' && sender.tab) {
      if (msg.windowToo) chrome.windows.remove(sender.tab.windowId);
      else chrome.tabs.remove(sender.tab.id);
      sendResponse({ ok: true });
    }
  })().catch((e) => sendResponse({ error: String(e) }));
  return true;
});