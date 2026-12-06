(function () {
  'use strict';
  var $app = document.getElementById('app');
  var LS = 'ac_devices';
  var devices = [];
  try { devices = JSON.parse(localStorage.getItem(LS) || '[]'); } catch (e) {}
  var view = { name: 'home' };
  var cache = {};
  var online = {};
  var offlineErr = {};
  var timer = null;

  function save() { localStorage.setItem(LS, JSON.stringify(devices)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function dev(id) { return devices.find(function (d) { return d.id === id; }); }
  var toastT;
  function toast(m) {
    var t = document.getElementById('toast');
    t.textContent = m; t.className = 'show';
    clearTimeout(toastT); toastT = setTimeout(function () { t.className = ''; }, 3200);
  }

  function clock(ts, tz, withDay) {
    var o = { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false };
    var s = new Intl.DateTimeFormat('en-GB', o).format(ts);
    if (withDay) {
      var d1 = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(ts);
      var d2 = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(Date.now());
      if (d1 !== d2) s = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short' }).format(ts) + ' ' + s;
    }
    return s;
  }
  function rel(ts, now) {
    var m = Math.round(Math.abs(ts - now) / 60000);
    var t = m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + 'm';
    return ts >= now ? 'in ' + t : t + ' ago';
  }

  function withTimeout(p, ms) {
    return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, ms); })]);
  }
  async function api(d, path, method, body) {
    var urls = (d.active ? [d.active] : []).concat(d.urls.filter(function (u) { return u !== d.active; }));
    var last;
    for (var i = 0; i < urls.length; i++) {
      try {
        var r = await withTimeout(fetch(urls[i] + path, {
          method: method || 'GET',
          headers: { Authorization: 'Bearer ' + d.token, 'Content-Type': 'application/json' },
          body: body ? JSON.stringify(body) : undefined
        }), 7000);
        var j = await r.json();
        if (!r.ok) { var he = new Error(j.error || 'Error ' + r.status); he.http = true; throw he; }
        if (d.active !== urls[i]) { d.active = urls[i]; save(); }
        return j;
      } catch (e) { if (e.http) throw e; last = e; }
    }
    throw last || new Error('No address to try');
  }
  async function ping(d) {
    for (var i = 0; i < d.urls.length; i++) {
      try {
        var r = await withTimeout(fetch(d.urls[i] + '/ping'), 4000);
        var j = await r.json();
        if (j && j.app === 'autoclaude' && j.id === d.id) { d.active = d.urls[i]; return true; }
      } catch (e) {}
    }
    return false;
  }

  function parsePair(text) {
    text = String(text || '').trim();
    if (text.indexOf('AC1.') !== 0) throw new Error('Not an AutoClaude pairing code');
    var b = text.slice(4).replace(/-/g, '+').replace(/_/g, '/');
    var j = JSON.parse(decodeURIComponent(escape(atob(b))));
    if (!j.id || !j.token || !Array.isArray(j.urls)) throw new Error('Pairing code is incomplete');
    return j;
  }
  async function addDevice(text) {
    var p = parsePair(text);
    var d = { id: p.id, name: p.name || p.id, token: p.token, urls: p.urls, active: null };
    var i = devices.findIndex(function (x) { return x.id === d.id; });
    if (i >= 0) devices[i] = d; else devices.push(d);
    save();
    var ok = await ping(d);
    online[d.id] = ok;
    save();
    toast(ok ? 'Linked ' + d.name : 'Saved, but the laptop is not reachable from this network yet');
  }
  async function scan() {
    var C = window.Capacitor;
    if (!C || !C.registerPlugin) throw new Error('Scanner is only available in the installed app');
    var BS = C.registerPlugin('BarcodeScanning');
    var av = await BS.isGoogleBarcodeScannerModuleAvailable();
    if (!av.available) {
      await BS.installGoogleBarcodeScannerModule();
      throw new Error('Scanner module is installing. Try again in a minute, or paste the code.');
    }
    var r = await BS.scan({ formats: ['QR_CODE'] });
    var b = r.barcodes && r.barcodes[0];
    if (!b) throw new Error('Nothing scanned');
    return b.rawValue;
  }

  function sheet(html) {
    var o = document.createElement('div');
    o.className = 'overlay';
    o.innerHTML = '<div class="sheet">' + html + '</div>';
    o.addEventListener('click', function (e) { if (e.target === o) o.remove(); });
    document.body.appendChild(o);
    return o;
  }
  function closeSheet() { var o = document.querySelector('.overlay'); if (o) o.remove(); }

  function homeHTML() {
    var rows = devices.map(function (d) {
      var on = online[d.id];
      return '<div class="row tap" data-a="open" data-id="' + esc(d.id) + '"><div class="line"><span class="dot ' + (on === true ? 'on' : on === false ? 'off' : '') + '"></span>' +
        '<div class="grow"><div class="title">' + esc(d.name) + '</div><div class="sub mono">' + esc(d.id) + (d.active ? ' · ' + esc(d.active.replace('http://', '')) : '') + '</div></div><span class="sub">›</span></div></div>';
    }).join('');
    return '<div class="bar"><h1>AutoClaude<small>Your laptops</small></h1></div><main>' +
      (rows || '<div class="empty">No laptop linked yet.<br>Install the AutoClaude package on your laptop, then tap Add device and scan the QR code it shows.</div>') +
      '</main><button class="fab" data-a="add">Add device</button>';
  }

  var TABS = [['accounts', 'Accounts'], ['schedule', 'Schedule'], ['settings', 'Settings']];

  function deviceHTML() {
    var d = dev(view.id);
    var s = cache[d.id];
    var title = (s && s.settings.name) || d.name;
    var head = '<div class="bar"><button class="iconbtn" data-a="home" aria-label="Back">‹</button><h1>' + esc(title) +
      '<small class="mono">' + esc(d.id) + (online[d.id] ? '' : ' · offline') + '</small></h1><button class="iconbtn" data-a="reload" aria-label="Refresh">⟳</button></div>';
    var tabs = '<nav class="tabs">' + TABS.map(function (t) {
      return '<button data-a="tab" data-t="' + t[0] + '" class="' + (view.tab === t[0] ? 'on' : '') + '">' + t[1] + '</button>';
    }).join('') + '</nav>';
    var body;
    if (!s) body = '<div class="empty">' + (offlineErr[d.id] ? 'Cannot reach this laptop.<br>' + esc(offlineErr[d.id]) + '<br><br>Check that it is awake and on the same Wi-Fi (or reachable through Tailscale).' : 'Loading…') + '</div>';
    else body = (offlineErr[d.id] ? '<div class="row err">Laptop unreachable, showing the last known state.</div>' : '') +
      (view.tab === 'accounts' ? accountsHTML(s) : view.tab === 'schedule' ? scheduleHTML(s) : settingsHTML(d, s));
    var fab = s && view.tab === 'schedule' ? '<button class="fab" data-a="sched-new">Add send time</button>' : '';
    return '<div class="has-tabs">' + head + '<main>' + body + '</main>' + fab + tabs + '</div>';
  }

  var STATUS = { ready: 'Ready', session_active: 'Session active', limit_used: 'Limit used' };

  function usageLine(u, tz) {
    if (!u) return '';
    var parts = [];
    if (u.session) parts.push('Session ' + (u.session.percentUsed != null ? u.session.percentUsed + '% used' : '') + (u.session.resets ? ', resets ' + u.session.resets : ''));
    if (u.weekly) parts.push('Weekly ' + (u.weekly.percentUsed != null ? u.weekly.percentUsed + '% used' : '') + (u.weekly.resets ? ', resets ' + u.weekly.resets : ''));
    if (!parts.length && u.source === 'send') parts.push('Claude reported the limit was reached');
    if (!parts.length) parts.push('Usage page read, numbers not recognised');
    return '<div class="sub">Claude usage (read ' + clock(u.at, tz, true) + '): ' + esc(parts.join(' · ')) + '</div>';
  }

  function accountsHTML(s) {
    var tz = s.tz, now = s.now;
    var active = s.jobs.filter(function (j) { return j.status !== 'done' && j.status !== 'failed'; });
    var banner = '';
    if (active.length) {
      var cap = active.some(function (j) { return j.status === 'captcha'; });
      banner = '<div class="row"><span class="chip busy">Working</span> ' + (cap ? '<b>Human verification is open in Chrome on your laptop. Complete it there.</b>' :
        esc(active.map(function (j) { return j.type + ' · ' + name(s, j.profile) + (j.detail ? ' (' + j.detail + ')' : ''); }).join(', '))) + '</div>';
    }
    var top = '<div class="row"><div class="actions" style="margin:0"><button class="btn primary" data-a="send" data-p="*">Send to all</button><button class="btn" data-a="usage" data-p="*">Check usage, all</button></div></div>';
    var list = s.profiles.map(function (p) {
      var lr = p.lastResult && !p.lastResult.ok ? '<div class="sub" style="color:var(--bad)">Last ' + esc(p.lastResult.type) + ' failed: ' + esc(p.lastResult.detail) + '</div>' : '';
      return '<div class="row"><div class="line"><div class="grow"><div class="title">' + esc(p.name) + '</div><div class="sub">' + esc(p.email || p.dir) + (p.email ? ' · ' + esc(p.dir) : '') + '</div></div>' +
        (p.busy ? '<span class="chip busy">Working…</span>' : '<span class="chip ' + p.status + '">' + STATUS[p.status] + '</span>') + '</div>' +
        '<div class="sub" style="margin-top:8px">Last sent: ' + (p.lastSentAt ? clock(p.lastSentAt, tz, true) + ' (' + rel(p.lastSentAt, now) + ')' : 'never from AutoClaude') + '</div>' +
        (p.sessionEstimatedEndAt ? '<div class="sub">Session ends about ' + clock(p.sessionEstimatedEndAt, tz, true) + ' (' + rel(p.sessionEstimatedEndAt, now) + '). Next auto send allowed after that.</div>' : '') +
        usageLine(p.usage, tz) + lr +
        '<div class="actions"><button class="btn primary" data-a="send" data-p="' + esc(p.dir) + '">Send now</button><button class="btn" data-a="usage" data-p="' + esc(p.dir) + '">Check usage</button></div></div>';
    }).join('');
    return banner + top + (list || '<div class="empty">No Chrome profiles found on this laptop.</div>') +
      '<div class="section">Times are shown in the laptop’s time zone (' + esc(tz) + ').</div>';
  }
  function name(s, dir) { var p = s.profiles.find(function (x) { return x.dir === dir; }); return p ? p.name : dir; }

  function scheduleHTML(s) {
    var tz = s.tz;
    var cur = (function () { var t = clock(Date.now(), tz).split(':'); return +t[0] * 60 + +t[1]; })();
    var wins = '';
    s.schedules.filter(function (x) { return x.enabled; }).forEach(function (x) {
      var m = +x.time.slice(0, 2) * 60 + +x.time.slice(3);
      var w = Math.min(300, 1440 - m);
      wins += '<div class="win" style="left:' + (m / 14.4) + '%;width:' + (w / 14.4) + '%"></div>';
      if (m + 300 > 1440) wins += '<div class="win" style="left:0;width:' + ((m + 300 - 1440) / 14.4) + '%;border-left:0"></div>';
    });
    var ticks = [0, 3, 6, 9, 12, 15, 18, 21].map(function (h) { return '<div class="tick" style="left:' + (h / 0.24) + '%"></div>'; }).join('');
    var strip = '<div class="section">Today in ' + esc(tz) + '. Shaded blocks are the 5-hour wait after each send.</div><div class="strip"><div class="track">' + ticks + wins +
      '<div class="now" style="left:' + (cur / 14.4) + '%"></div></div><div class="axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div></div>';
    var rows = s.schedules.slice().sort(function (a, b) { return a.time < b.time ? -1 : 1; }).map(function (x) {
      var who = x.profiles === 'all' ? 'All accounts' : x.profiles.map(function (p) { return name(s, p); }).join(', ');
      return '<div class="row"><div class="line"><div class="grow"><div class="timebig mono">' + esc(x.time) + '</div><div class="sub">' + esc(who) + '</div><div>' + esc(x.message) + '</div></div>' +
        '<label class="switch"><input type="checkbox" data-a="sched-toggle" data-s="' + x.id + '"' + (x.enabled ? ' checked' : '') + '><span></span></label></div>' +
        '<div class="actions"><button class="btn" data-a="sched-edit" data-s="' + x.id + '">Edit</button><button class="btn danger" data-a="sched-del" data-s="' + x.id + '">Delete</button></div></div>';
    }).join('');
    return strip + (rows || '<div class="empty">No send times yet.<br>Each one repeats every day and resets at 00:00. After a send, the next one for that account must be at least 5 hours later.</div>');
  }

  function settingsHTML(d, s) {
    var st = s.settings;
    var chk = function (k, label) { return '<label class="check"><input type="checkbox" id="st-' + k + '"' + (st[k] ? ' checked' : '') + '> ' + label + '</label>'; };
    var log = s.log.slice(0, 12).map(function (l) { return '<div class="sub mono">' + clock(l.t, s.tz, true) + ' ' + esc(l.msg) + '</div>'; }).join('');
    return '<div class="row"><label class="f">Device name</label><input type="text" id="st-name" value="' + esc(st.name) + '">' +
      '<label class="f">Time zone (where the laptop is)</label><input type="text" id="st-tz" value="' + esc(st.tz) + '">' +
      '<label class="f">Model to select</label><input type="text" id="st-model" value="' + esc(st.model) + '">' +
      '<label class="f">Effort to select</label><input type="text" id="st-effort" value="' + esc(st.effort) + '">' +
      '<label class="f">Default message</label><input type="text" id="st-defaultMessage" value="' + esc(st.defaultMessage) + '">' +
      '<label class="f">Remote address override (optional, e.g. Tailscale URL)</label><input type="url" id="st-publicUrl" value="' + esc(st.publicUrl) + '" placeholder="http://100.x.y.z:7788">' +
      chk('requireEffort', 'Do not send unless the effort level was selected') + chk('closeWindow', 'Close the Chrome window after sending') + chk('keepAwake', 'Keep the Mac awake (macOS only)') +
      '<div class="actions"><button class="btn primary" data-a="st-save">Save settings</button></div><div class="err" id="st-err"></div></div>' +
      '<div class="section">Linked as</div><div class="row"><div class="mono">' + esc(d.id) + '</div><div class="sub">' + esc(d.urls.join('  ')) + '</div>' +
      '<div class="actions"><button class="btn danger" data-a="unlink">Remove from this phone</button></div></div>' +
      '<div class="section">Recent events</div><div class="row">' + (log || '<div class="sub">Nothing yet</div>') + '</div>';
  }

  function render() {
    $app.innerHTML = view.name === 'home' ? homeHTML() : deviceHTML();
  }

  async function refreshHome() {
    await Promise.all(devices.map(async function (d) { online[d.id] = await ping(d); }));
    save();
    if (view.name === 'home') render();
  }
  async function refresh() {
    if (view.name !== 'device') return;
    var d = dev(view.id);
    if (!d) return;
    try {
      cache[d.id] = await api(d, '/api/state');
      online[d.id] = true; delete offlineErr[d.id];
    } catch (e) { online[d.id] = false; offlineErr[d.id] = e.message; }
    if (view.name === 'device' && view.id === d.id && !document.activeElement.matches('input,textarea')) render();
  }
  function schedulePoll() {
    clearTimeout(timer);
    timer = setTimeout(async function () {
      if (view.name === 'device') await refresh(); else await refreshHome();
      schedulePoll();
    }, view.name === 'device' && cache[view.id] && cache[view.id].jobs.some(function (j) { return j.status !== 'done' && j.status !== 'failed'; }) ? 2000 : 8000);
  }

  function go(v) { view = v; render(); if (v.name === 'device') refresh(); else refreshHome(); schedulePoll(); }

  function pairSheet() {
    var o = sheet('<h2>Add a laptop</h2><div class="actions" style="margin:0 0 12px"><button class="btn primary" id="p-scan">Scan QR code</button></div>' +
      '<label class="f">Or paste the pairing code</label><textarea id="p-code" placeholder="AC1...."></textarea><div class="actions"><button class="btn" id="p-add">Add</button><button class="btn" id="p-x">Cancel</button></div><div class="err" id="p-err"></div>');
    var err = function (m) { o.querySelector('#p-err').textContent = m; };
    async function doAdd(t) { try { await addDevice(t); o.remove(); refreshHome(); } catch (e) { err(e.message); } }
    o.querySelector('#p-scan').onclick = async function () { try { await doAdd(await scan()); } catch (e) { err(e.message); } };
    o.querySelector('#p-add').onclick = function () { doAdd(o.querySelector('#p-code').value); };
    o.querySelector('#p-x').onclick = function () { o.remove(); };
  }

  function sendSheet(p) {
    var s = cache[view.id];
    var label = p === '*' ? 'all accounts' : name(s, p);
    var o = sheet('<h2>Send now to ' + esc(label) + '</h2><label class="f">Message</label><textarea id="m-text">' + esc(s.settings.defaultMessage) + '</textarea>' +
      '<div class="sub" style="margin-top:8px">Chrome opens on your laptop, one account at a time.</div><div class="actions"><button class="btn primary" id="m-go">Send</button><button class="btn" id="m-x">Cancel</button></div><div class="err" id="m-err"></div>');
    o.querySelector('#m-x').onclick = function () { o.remove(); };
    o.querySelector('#m-go').onclick = async function () {
      try {
        await api(dev(view.id), '/api/send', 'POST', { profiles: p === '*' ? 'all' : [p], message: o.querySelector('#m-text').value });
        o.remove(); toast('Queued. Watch your laptop.'); refresh();
      } catch (e) { o.querySelector('#m-err').textContent = e.message; }
    };
  }

  function schedSheet(sc) {
    var s = cache[view.id];
    var all = !sc || sc.profiles === 'all';
    var sel = sc && sc.profiles !== 'all' ? sc.profiles : [];
    var boxes = s.profiles.map(function (p) {
      return '<label class="check"><input type="checkbox" class="sp" value="' + esc(p.dir) + '"' + (sel.indexOf(p.dir) >= 0 ? ' checked' : '') + (all ? ' disabled' : '') + '> ' + esc(p.name) + '</label>';
    }).join('');
    var o = sheet('<h2>' + (sc ? 'Edit send time' : 'New send time') + '</h2><label class="f">Time (' + esc(s.tz) + ', repeats daily)</label><input type="time" id="s-time" value="' + (sc ? sc.time : '09:00') + '">' +
      '<label class="f">Message</label><textarea id="s-msg">' + esc(sc ? sc.message : s.settings.defaultMessage) + '</textarea><label class="f">Accounts</label>' +
      '<label class="check"><input type="checkbox" id="s-all"' + (all ? ' checked' : '') + '> All accounts</label>' + boxes +
      '<div class="actions"><button class="btn primary" id="s-save">Save</button><button class="btn" id="s-x">Cancel</button></div><div class="err" id="s-err"></div>');
    o.querySelector('#s-all').onchange = function (e) { o.querySelectorAll('.sp').forEach(function (c) { c.disabled = e.target.checked; }); };
    o.querySelector('#s-x').onclick = function () { o.remove(); };
    o.querySelector('#s-save').onclick = async function () {
      var useAll = o.querySelector('#s-all').checked;
      var picked = [].slice.call(o.querySelectorAll('.sp')).filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
      var body = { time: o.querySelector('#s-time').value, message: o.querySelector('#s-msg').value, profiles: useAll ? 'all' : picked };
      try {
        cache[view.id] = sc ? await api(dev(view.id), '/api/schedules/' + sc.id, 'PUT', body) : await api(dev(view.id), '/api/schedules', 'POST', body);
        o.remove(); render();
      } catch (e) { o.querySelector('#s-err').textContent = e.message; }
    };
  }

  async function saveSettings() {
    var g = function (k) { return document.getElementById('st-' + k); };
    var body = { name: g('name').value, tz: g('tz').value, model: g('model').value, effort: g('effort').value, defaultMessage: g('defaultMessage').value, publicUrl: g('publicUrl').value,
      requireEffort: g('requireEffort').checked, closeWindow: g('closeWindow').checked, keepAwake: g('keepAwake').checked };
    try { cache[view.id] = await api(dev(view.id), '/api/settings', 'PUT', body); dev(view.id).name = body.name; save(); toast('Saved'); render(); }
    catch (e) { document.getElementById('st-err').textContent = e.message; }
  }

  document.addEventListener('click', async function (e) {
    var el = e.target.closest('[data-a]');
    if (!el) return;
    var a = el.dataset.a;
    var d = view.name === 'device' ? dev(view.id) : null;
    try {
      if (a === 'add') pairSheet();
      else if (a === 'open') go({ name: 'device', id: el.dataset.id, tab: 'accounts' });
      else if (a === 'home') go({ name: 'home' });
      else if (a === 'reload') { toast('Refreshing'); refresh(); }
      else if (a === 'tab') { view.tab = el.dataset.t; render(); }
      else if (a === 'send') sendSheet(el.dataset.p);
      else if (a === 'usage') {
        var p = el.dataset.p;
        await api(d, '/api/usage', 'POST', { profiles: p === '*' ? 'all' : [p] });
        toast('Reading usage in Chrome on your laptop'); refresh();
      }
      else if (a === 'sched-new') schedSheet(null);
      else if (a === 'sched-edit') schedSheet(cache[d.id].schedules.find(function (x) { return x.id === el.dataset.s; }));
      else if (a === 'sched-del') {
        if (confirm('Delete this send time?')) { cache[d.id] = await api(d, '/api/schedules/' + el.dataset.s, 'DELETE'); render(); }
      }
      else if (a === 'st-save') saveSettings();
      else if (a === 'unlink') {
        if (confirm('Remove this laptop from the phone? Its schedules keep running on the laptop.')) {
          devices = devices.filter(function (x) { return x.id !== d.id; }); save(); go({ name: 'home' });
        }
      }
    } catch (err) { toast(err.message); }
  });
  document.addEventListener('change', async function (e) {
    var el = e.target;
    if (el.dataset && el.dataset.a === 'sched-toggle') {
      var d = dev(view.id);
      try { cache[d.id] = await api(d, '/api/schedules/' + el.dataset.s, 'PUT', { enabled: el.checked }); render(); }
      catch (err) { toast(err.message); el.checked = !el.checked; }
    }
  });

  go({ name: 'home' });
})();
