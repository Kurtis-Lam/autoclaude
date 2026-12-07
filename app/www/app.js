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
  var waking = {};
  var timer = null;
  var enter = null;
  var avOK = {};

  var IC = {
    users: '<circle cx="9" cy="8" r="4"/><path d="M2 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1"/><path d="M17 4a4 4 0 0 1 0 8"/><path d="M22 21v-1a6 6 0 0 0-4-5.6"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
    sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
    back: '<polyline points="15 18 9 12 15 6"/>',
    refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
    send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
    usage: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
    power: '<path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
    laptop: '<rect x="3" y="4" width="18" height="12" rx="2"/><line x1="2" y1="20" x2="22" y2="20"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/>',
    next: '<polyline points="9 18 15 12 9 6"/>',
    qr: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM20 14v3M14 20h3M20 20h1"/>'
  };
  function ic(n) { return '<span class="ic"><svg viewBox="0 0 24 24" aria-hidden="true">' + IC[n] + '</svg></span>'; }

  function save() { localStorage.setItem(LS, JSON.stringify(devices)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function dev(id) { return devices.find(function (d) { return d.id === id; }); }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }
  var toastT;
  function toast(m) {
    var t = document.getElementById('toast');
    t.textContent = m; t.className = 'show';
    clearTimeout(toastT); toastT = setTimeout(function () { t.className = ''; }, 3400);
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
  function avatarHTML(d, p) {
    var letter = esc((p.name || '?').charAt(0).toUpperCase());
    var local = p.avatar && d.active ? d.active + '/api/avatar/' + encodeURIComponent(p.dir) + '?v=' + p.avatar + '&token=' + encodeURIComponent(d.token) : '';
    var src = local || p.avatarUrl || '';
    var img = src ? '<img class="av-img' + (avOK[src] ? ' ld' : '') + '" alt="" src="' + esc(src) + '"' + (local && p.avatarUrl ? ' data-fb="' + esc(p.avatarUrl) + '"' : '') + '>' : '';
    return '<div class="avatar" style="--h:' + hue(p.dir) + '">' + letter + img + '</div>';
  }
  function hue(str) { var h = 0; for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360; return h; }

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

  var plugins = {};
  function nativePlugin(name) {
    if (plugins[name]) return plugins[name];
    var C = window.Capacitor;
    if (!C || !C.registerPlugin) return null;
    try { plugins[name] = C.registerPlugin(name); } catch (e) { return null; }
    return plugins[name];
  }
  function isNative() { var C = window.Capacitor; return !!(C && C.isNativePlatform && C.isNativePlatform()); }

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
    var d = { id: p.id, name: p.name || p.id, token: p.token, urls: p.urls, macs: p.macs || [], active: null };
    var i = devices.findIndex(function (x) { return x.id === d.id; });
    if (i >= 0) devices[i] = d; else devices.push(d);
    save();
    var ok = await ping(d);
    online[d.id] = ok;
    save();
    toast(ok ? 'Linked ' + d.name : 'Saved, but the laptop is not reachable from this network yet');
  }
  async function scan(onStatus) {
    if (!isNative()) throw new Error('QR scanning only works in the installed Android app. Paste the pairing code instead.');
    var BS = nativePlugin('BarcodeScanning');
    if (!BS) throw new Error('This build is missing the Capacitor runtime. Rebuild the APK with build-apk.sh, or paste the pairing code.');
    var av = await BS.isGoogleBarcodeScannerModuleAvailable();
    if (!av.available) {
      onStatus('Downloading the scanner from Google Play services…');
      await BS.installGoogleBarcodeScannerModule();
      for (var i = 0; i < 40 && !av.available; i++) { await sleep(1500); av = await BS.isGoogleBarcodeScannerModuleAvailable(); }
      if (!av.available) throw new Error('The scanner is still downloading. Try again in a minute, or paste the code.');
    }
    var r = await BS.scan({ formats: ['QR_CODE'] });
    var b = r.barcodes && r.barcodes[0];
    if (!b) throw new Error('Nothing scanned');
    return b.rawValue;
  }

  function broadcasts(d) {
    var out = ['255.255.255.255'];
    d.urls.forEach(function (u) {
      var m = u.match(/^https?:\/\/(\d+\.\d+\.\d+)\.\d+/);
      if (m && out.indexOf(m[1] + '.255') < 0) out.push(m[1] + '.255');
    });
    return out;
  }
  async function wake(d) {
    if (waking[d.id]) return;
    waking[d.id] = true;
    render();
    var WOL = isNative() ? nativePlugin('WakeOnLan') : null;
    var macs = d.macs || [];
    toast(macs.length ? 'Sending wake signal. This can take up to a minute.' : 'Trying to reach the laptop. This can take up to a minute.');
    var t0 = Date.now(), ok = false;
    while (Date.now() - t0 < 75000) {
      if (WOL && macs.length) { try { await WOL.send({ macs: macs, broadcasts: broadcasts(d) }); } catch (e) {} }
      ok = await ping(d);
      if (ok) break;
      await sleep(2500);
    }
    waking[d.id] = false;
    online[d.id] = ok;
    save();
    if (ok) toast('Laptop is awake'); else toast('No answer. Check that you are on the same Wi-Fi as the laptop and that it can wake for network access.');
    if (view.name === 'device' && view.id === d.id) refresh(); else render();
  }

  function sheet(html) {
    var o = document.createElement('div');
    o.className = 'overlay';
    o.innerHTML = '<div class="sheet">' + html + '</div>';
    o.addEventListener('click', function (e) { if (e.target === o) o.remove(); });
    var gone = false;
    var kill = Element.prototype.remove;
    o.remove = function () {
      if (gone) return;
      gone = true;
      o.classList.add('out');
      setTimeout(function () { kill.call(o); }, 200);
    };
    document.body.appendChild(o);
    return o;
  }
  function confirmSheet(title, text, label, fn) {
    var o = sheet('<h2>' + esc(title) + '</h2><div class="hint" style="margin-top:0">' + esc(text) + '</div><div class="actions"><button class="btn" id="c-x">Cancel</button><button class="btn danger" id="c-ok">' + esc(label) + '</button></div>');
    o.querySelector('#c-x').onclick = function () { o.remove(); };
    o.querySelector('#c-ok').onclick = function () { o.remove(); fn(); };
  }

  function homeHTML() {
    var rows = devices.map(function (d) {
      var on = online[d.id];
      var s = cache[d.id];
      var meta = s ? s.profiles.length + ' account' + (s.profiles.length === 1 ? '' : 's') : d.id;
      return '<div class="card tap" data-a="open" data-id="' + esc(d.id) + '"><div class="line"><div class="devicon">' + ic('laptop') + '</div>' +
        '<div class="grow"><div class="title ellipsis">' + esc(d.name) + '</div><div class="sub ellipsis mono">' + esc(meta) + (d.active ? ' · ' + esc(d.active.replace('http://', '')) : '') + '</div></div>' +
        (on === false ? '<button class="btn small tonal" data-a="wake" data-id="' + esc(d.id) + '"' + (waking[d.id] ? ' disabled' : '') + '>' + ic('power') + (waking[d.id] ? 'Waking' : 'Wake') + '</button>' : '') +
        '<span class="pill ' + (on === true ? 'on' : on === false ? 'off' : '') + '">' + (on === true ? 'Online' : on === false ? 'Offline' : 'Checking') + '</span></div></div>';
    }).join('');
    var empty = '<div class="card empty"><div class="devicon" style="margin:0 auto 12px;width:56px;height:56px">' + ic('laptop') + '</div><div class="title">No laptop linked yet</div>' +
      '<ol class="steps"><li>Install the AutoClaude package on your laptop.</li><li>Run <b>autoclaude qr</b> there to show the pairing code.</li><li>Tap <b>Add laptop</b> below and scan it.</li></ol></div>';
    return '<div class="hero"><h1>Auto<span>Claude</span></h1><p>Your laptops and Claude accounts, from your phone.</p></div>' +
      '<div class="content nonav">' + (rows ? '<div class="section-title">Laptops <span>' + devices.length + '</span></div>' + rows : empty) +
      '<button class="btn ' + (rows ? 'tonal' : 'primary') + ' block" data-a="add">' + ic('plus') + 'Add laptop</button></div>';
  }

  var TABS = [['accounts', 'Accounts', 'users'], ['schedule', 'Schedule', 'clock'], ['activity', 'Activity', 'activity'], ['settings', 'Settings', 'sliders']];

  function deviceHTML() {
    var d = dev(view.id);
    var s = cache[d.id];
    var title = (s && s.settings.name) || d.name;
    var on = online[d.id];
    var head = '<div class="appbar"><button class="iconbtn" data-a="home" aria-label="Back">' + ic('back') + '</button><div class="grow"><h1>' + esc(title) + '</h1>' +
      '<small><span class="dot ' + (on ? 'on' : on === false ? 'off' : '') + '"></span>' + (on ? 'Online' : on === false ? 'Offline' : 'Connecting') + ' · <span class="mono">' + esc(d.id) + '</span></small></div>' +
      '<button class="iconbtn" data-a="reload" aria-label="Refresh">' + ic('refresh') + '</button></div>';
    var nav = '<nav class="nav">' + TABS.map(function (t) {
      return '<button data-a="tab" data-t="' + t[0] + '" class="' + (view.tab === t[0] ? 'on' : '') + '">' + ic(t[2]) + t[1] + '</button>';
    }).join('') + '</nav>';
    var body = '';
    if (offlineErr[d.id] || on === false) body += offlineHTML(d, s);
    if (s) body += view.tab === 'accounts' ? accountsHTML(d, s) : view.tab === 'schedule' ? scheduleHTML(s) : view.tab === 'activity' ? activityHTML(s) : settingsHTML(d, s);
    else if (!offlineErr[d.id] && on !== false) body += '<div class="skel"></div><div class="skel"></div><div class="skel" style="height:140px"></div>';
    return head + '<div class="content">' + body + '</div>' + nav;
  }

  function offlineHTML(d, s) {
    return '<div class="card bad"><div class="title">' + (s ? 'Laptop unreachable. Showing the last known state.' : 'Cannot reach this laptop') + '</div>' +
      '<div class="sub" style="margin-top:4px">' + (offlineErr[d.id] ? esc(offlineErr[d.id]) + '. ' : '') + 'It must be awake and on the same Wi-Fi as this phone, or reachable through Tailscale. Mobile data alone cannot reach a laptop at home.</div>' +
      '<div class="actions"><button class="btn primary" data-a="wake" data-id="' + esc(d.id) + '"' + (waking[d.id] ? ' disabled' : '') + '>' + ic('power') + (waking[d.id] ? 'Waking…' : 'Wake laptop') + '</button>' +
      '<button class="btn" data-a="reload">' + ic('refresh') + 'Retry</button></div></div>';
  }

  var STATUS = { can_send: 'Can send', cant_send: "Can't send", unknown: 'Not checked' };
  var JOB_STATE = { queued: 'Waiting in line', launching: 'Opening Chrome on the laptop', running: 'Working', captcha: 'Needs you: finish the verification in Chrome' };

  function name(s, dir) { var p = s.profiles.find(function (x) { return x.dir === dir; }); return p ? p.name : dir; }
  function activeJobs(s) { return s.jobs.filter(function (j) { return j.status !== 'done' && j.status !== 'failed'; }); }
  function jobTitle(s, j) { return (j.type === 'check' ? 'Checking' : 'Sending message') + ' · ' + name(s, j.profile); }
  function jobLine(j) { return j.status === 'running' && j.detail ? cap(j.detail) : JOB_STATE[j.status] || j.status; }

  function tasksHTML(s, active) {
    if (!active.length) return '';
    var rows = active.map(function (j) {
      return '<div class="task"><div class="grow"><div class="title ellipsis">' + esc(jobTitle(s, j)) + '</div><div class="sub">' + esc(jobLine(j)) + '</div></div>' +
        '<button class="btn stop" data-a="stop" data-j="' + esc(j.id) + '" aria-label="Stop this task">' + ic('stop') + 'Stop</button></div>';
    }).join('');
    return '<div class="card tasks"><div class="tasks-head"><span class="spin"></span><b class="grow">In progress</b>' +
      (active.length > 1 ? '<button class="btn small danger" data-a="stop-all">Stop all</button>' : '') + '</div>' + rows + '</div>';
  }

  function accountsHTML(d, s) {
    var tz = s.tz, now = s.now;
    var active = activeJobs(s);
    var n = { can_send: 0, cant_send: 0, unknown: 0 };
    s.profiles.forEach(function (p) { n[p.status]++; });
    var out = tasksHTML(s, active);
    out += '<div class="card"><div class="line"><div class="grow"><div class="title">' + s.profiles.length + ' account' + (s.profiles.length === 1 ? '' : 's') + '</div>' +
      '<div class="summary"><span class="pill can_send">' + n.can_send + ' can send</span><span class="pill cant_send">' + n.cant_send + " can't</span><span class=\"pill\">" + n.unknown + ' not checked</span></div></div></div>' +
      '<div class="actions"><button class="btn tonal" data-a="check" data-p="*">' + ic('refresh') + 'Check all</button><button class="btn primary" data-a="send" data-p="*">' + ic('send') + 'Send to all</button></div>' +
      '<div class="note" style="margin:8px 0 0">Checking opens Claude and watches for the usage-limit popup for 5 seconds. If it does not appear, the account can still send. Nothing is sent.</div></div>';
    if (!s.profiles.length) out += '<div class="card empty">No Chrome profiles found on this laptop.</div>';
    s.profiles.forEach(function (p) {
      var mine = active.filter(function (j) { return j.profile === p.dir; });
      var lines = [];
      if (p.status === 'can_send') lines.push('<div><b>No limit popup</b> · ' + rel(p.checkedAt, now) + '</div>');
      else if (p.status === 'cant_send') lines.push('<div class="badtxt"><b>Usage limit reached</b> · ' + rel(p.checkedAt, now) + '</div>' +
        (p.resetText ? '<div>Resets ' + esc(p.resetText) + (p.resetAt ? ' (' + clock(p.resetAt, tz, true) + ')' : '') + '</div>' : '<div>Check again later.</div>'));
      else lines.push('<div>Not checked yet. Tap Check to test.</div>');
      if (p.lastSentAt) lines.push('<div>Last message ' + clock(p.lastSentAt, tz, true) + ' (' + rel(p.lastSentAt, now) + ')' + (p.nextAutoAllowedAt ? ' · next auto-send after ' + clock(p.nextAutoAllowedAt, tz, true) : '') + '</div>');
      var lr = p.lastResult;
      if (lr && !lr.ok && lr.detail !== 'limit-reached') lines.push('<div class="' + (lr.cancelled ? '' : 'badtxt') + '">' + (lr.cancelled ? 'Last attempt was stopped' : 'Last attempt failed: ' + esc(lr.detail)) + '</div>');
      var btns = mine.length
        ? '<div class="actions">' + mine.map(function (j) { return '<button class="btn stop" data-a="stop" data-j="' + esc(j.id) + '">' + ic('stop') + 'Stop ' + (j.type === 'check' ? 'check' : 'sending') + '</button>'; }).join('') + '</div>'
        : '<div class="actions"><button class="btn" data-a="check" data-p="' + esc(p.dir) + '">' + ic('refresh') + 'Check</button><button class="btn primary" data-a="send" data-p="' + esc(p.dir) + '">' + ic('send') + 'Send message</button></div>';
      out += '<div class="card acct"><div class="line">' + avatarHTML(d, p) +
        '<div class="grow"><div class="title ellipsis">' + esc(p.name) + '</div><div class="sub ellipsis">' + esc(p.email || p.dir) + '</div></div>' +
        '<span class="pill ' + (p.busy ? 'busy' : p.status) + '">' + (p.busy ? 'Working' : STATUS[p.status]) + '</span></div>' +
        '<div class="state">' + lines.join('') + '</div>' + btns + '</div>';
    });
    return out + '<div class="note">Times are in the laptop’s time zone (' + esc(tz) + ').</div>';
  }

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
    var strip = '<div class="card strip"><div class="title" style="margin-bottom:8px">Today</div><div class="track2">' + ticks + wins + '<div class="now" style="left:' + (cur / 14.4) + '%"></div></div>' +
      '<div class="axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>' +
      '<div class="sub" style="margin-top:8px">Shaded blocks are the 5-hour wait after each send. Red line is now (' + esc(tz) + ').</div></div>';
    var rows = s.schedules.slice().sort(function (a, b) { return a.time < b.time ? -1 : 1; }).map(function (x) {
      var who = x.profiles === 'all' ? 'All accounts' : x.profiles.map(function (p) { return name(s, p); }).join(', ');
      return '<div class="card"><div class="line"><div class="grow"><div class="timebig mono">' + esc(x.time) + '</div><div class="sub">' + esc(who) + '</div></div>' +
        '<label class="switch"><input type="checkbox" data-a="sched-toggle" data-s="' + x.id + '"' + (x.enabled ? ' checked' : '') + ' aria-label="Enabled"><span></span></label></div>' +
        '<div class="sub" style="margin-top:6px">Message: ' + esc(x.message) + '</div>' +
        '<div class="actions end"><button class="btn small" data-a="sched-edit" data-s="' + x.id + '">' + ic('edit') + 'Edit</button><button class="btn small danger" data-a="sched-del" data-s="' + x.id + '">' + ic('trash') + 'Delete</button></div></div>';
    }).join('');
    return strip + '<div class="section-title">Send times <span>' + s.schedules.length + '</span><button class="btn small primary" data-a="sched-new">' + ic('plus') + 'Add</button></div>' +
      (rows || '<div class="card empty">No send times yet.<br>Each one repeats daily and resets at 00:00. After a send, the next one for that account must be at least 5 hours later.</div>');
  }

  function activityHTML(s) {
    var jobs = s.jobs.map(function (j) {
      var st = j.cancelled ? 'stopped' : j.status;
      var label = j.cancelled ? 'Stopped' : j.status === 'done' ? 'Done' : j.status === 'failed' ? 'Failed' : cap(j.status);
      var live = j.status !== 'done' && j.status !== 'failed';
      return '<div class="row"><div class="grow"><div class="title">' + esc(jobTitle(s, j)) + '</div><div class="sub">' + clock(j.createdAt, s.tz, true) + ' · ' + esc(j.source) +
        (j.detail && !live ? ' · ' + esc(j.detail) : '') + '</div></div>' +
        (live ? '<button class="btn small stop" data-a="stop" data-j="' + esc(j.id) + '">' + ic('stop') + 'Stop</button>' : '<span class="pill ' + st + '">' + label + '</span>') + '</div>';
    }).join('');
    var log = s.log.slice(0, 30).map(function (l) { return '<div class="log mono">' + clock(l.t, s.tz, true) + ' ' + esc(l.msg) + '</div>'; }).join('');
    return '<div class="section-title">Recent tasks</div><div class="card">' + (jobs || '<div class="sub">Nothing yet</div>') + '</div>' +
      '<div class="section-title">Events</div><div class="card">' + (log || '<div class="sub">Nothing yet</div>') + '</div>';
  }

  function wakeStatus(s) {
    var w = s.power;
    if (!w) return '';
    if (!w.supported) return '<div class="sub">' + esc(w.detail || 'Only available on macOS') + '</div>';
    if (w.enabled && w.ok === false) return '<div class="sub" style="color:var(--bad)">' + esc(w.detail) + '</div>';
    if (w.enabled && w.events && w.events.length) return '<div class="sub">Next wake-up: ' + clock(w.events[0], s.tz, true) + '</div>';
    return '<div class="sub">' + (w.enabled ? 'Waiting for the first send time.' : 'Off') + '</div>';
  }

  function settingsHTML(d, s) {
    var st = s.settings;
    var chk = function (k, label, sub) {
      return '<div class="row"><div class="grow"><div class="title">' + label + '</div>' + (sub || '') + '</div><label class="switch"><input type="checkbox" id="st-' + k + '"' + (st[k] ? ' checked' : '') + '><span></span></label></div>';
    };
    var inp = function (k, label, type, ph) { return '<label class="f">' + label + '</label><input type="' + (type || 'text') + '" id="st-' + k + '" value="' + esc(st[k]) + '"' + (ph ? ' placeholder="' + ph + '"' : '') + '>'; };
    return '<div class="section-title">Laptop</div><div class="card">' + inp('name', 'Device name') + inp('tz', 'Time zone (where the laptop is)') + '</div>' +
      '<div class="section-title">Message</div><div class="card">' + inp('defaultMessage', 'Default message') +
      '<div style="margin-top:10px">' + chk('closeWindow', 'Close Chrome after sending') + '</div></div>' +
      '<div class="section-title">Model (paid plans only)</div><div class="card">' +
      chk('selectModel', 'Choose a model before sending', '<div class="sub">Leave off on the free plan. Claude then sends with whatever model is selected.</div>') +
      inp('model', 'Model to select') + inp('effort', 'Effort to select') +
      '<div style="margin-top:10px">' + chk('requireEffort', 'Require the effort level', '<div class="sub">Do not send unless it was selected</div>') + '</div></div>' +
      '<div class="section-title">Power</div><div class="card">' +
      chk('wakeForSchedule', 'Wake the Mac for scheduled sends', wakeStatus(s)) + chk('keepAwake', 'Keep the Mac awake while the agent runs', '<div class="sub">macOS only</div>') + '</div>' +
      '<div class="section-title">Connection</div><div class="card">' + inp('publicUrl', 'Remote address (Tailscale URL, optional)', 'url', 'http://100.x.y.z:7788') +
      '<div class="hint">Addresses this phone tries: <span class="mono">' + esc(d.urls.join('  ')) + '</span></div></div>' +
      '<button class="btn primary block" data-a="st-save">Save settings</button><div class="err" id="st-err"></div>' +
      '<button class="btn danger block" data-a="unlink" style="margin-top:8px">Remove this laptop from the phone</button>' +
      '<div class="note" style="margin-top:8px">Removing only forgets it here. Its schedules keep running on the laptop.</div>';
  }

  function render() {
    $app.innerHTML = view.name === 'home' ? homeHTML() : deviceHTML();
    var e = enter;
    enter = null;
    $app.className = e ? 'enter-' + e : '';
    if (e) [].forEach.call($app.querySelectorAll('.content > *'), function (el, i) { el.style.setProperty('--i', Math.min(i, 8)); });
  }

  async function refreshHome() {
    await Promise.all(devices.map(async function (d) { if (!waking[d.id]) online[d.id] = await ping(d); }));
    save();
    if (view.name === 'home') render();
  }
  async function refresh() {
    if (view.name !== 'device') return;
    var d = dev(view.id);
    if (!d || waking[d.id]) return;
    try {
      var s = await api(d, '/api/state');
      if (!cache[d.id]) enter = 'fade';
      cache[d.id] = s;
      online[d.id] = true; delete offlineErr[d.id];
      var macs = (s.info && s.info.macs) || [];
      if (macs.length && macs.join() !== (d.macs || []).join()) { d.macs = macs; save(); }
    } catch (e) { online[d.id] = false; offlineErr[d.id] = e.message; }
    if (view.name === 'device' && view.id === d.id && !document.activeElement.matches('input,textarea')) render();
  }
  function schedulePoll() {
    clearTimeout(timer);
    var busy = view.name === 'device' && cache[view.id] && activeJobs(cache[view.id]).length;
    timer = setTimeout(async function () {
      if (view.name === 'device') await refresh(); else await refreshHome();
      schedulePoll();
    }, busy ? 2000 : 8000);
  }
  function go(v) { enter = v.name === 'home' ? 'back' : 'fwd'; view = v; render(); if (v.name === 'device') refresh(); else refreshHome(); schedulePoll(); }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { if (view.name === 'device') refresh(); else refreshHome(); } });

  function pairSheet() {
    var o = sheet('<h2>Add a laptop</h2><button class="btn primary block" id="p-scan">' + ic('qr') + 'Scan QR code</button>' +
      '<label class="f">Or paste the pairing code</label><textarea id="p-code" placeholder="AC1...."></textarea>' +
      '<div class="actions"><button class="btn" id="p-x">Cancel</button><button class="btn tonal" id="p-add">Add</button></div><div class="err" id="p-err"></div><div class="hint" id="p-msg"></div>');
    var err = function (m) { o.querySelector('#p-err').textContent = m; };
    var msg = function (m) { o.querySelector('#p-msg').textContent = m; };
    async function doAdd(t) { try { await addDevice(t); o.remove(); refreshHome(); } catch (e) { err(e.message); } }
    o.querySelector('#p-scan').onclick = async function () {
      var b = this; err(''); msg(''); b.disabled = true;
      try { await doAdd(await scan(msg)); }
      catch (e) { if (!/cancel/i.test(e.message || '')) err(e.message || String(e)); }
      b.disabled = false; msg('');
    };
    o.querySelector('#p-add').onclick = function () { err(''); doAdd(o.querySelector('#p-code').value); };
    o.querySelector('#p-x').onclick = function () { o.remove(); };
  }

  function sendSheet(p) {
    var s = cache[view.id];
    var label = p === '*' ? 'all accounts' : name(s, p);
    var o = sheet('<h2>Send now to ' + esc(label) + '</h2><label class="f">Message</label><textarea id="m-text">' + esc(s.settings.defaultMessage) + '</textarea>' +
      '<div class="hint">Chrome opens on your laptop, one account at a time. You can stop it at any point.</div><div class="actions"><button class="btn" id="m-x">Cancel</button><button class="btn primary" id="m-go">' + ic('send') + 'Send</button></div><div class="err" id="m-err"></div>');
    o.querySelector('#m-x').onclick = function () { o.remove(); };
    o.querySelector('#m-go').onclick = async function () {
      try {
        await api(dev(view.id), '/api/send', 'POST', { profiles: p === '*' ? 'all' : [p], message: o.querySelector('#m-text').value });
        o.remove(); toast('Queued. Watch your laptop.'); refresh(); schedulePoll();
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
      '<div class="actions"><button class="btn" id="s-x">Cancel</button><button class="btn primary" id="s-save">Save</button></div><div class="err" id="s-err"></div>');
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
      selectModel: g('selectModel').checked, requireEffort: g('requireEffort').checked, closeWindow: g('closeWindow').checked, keepAwake: g('keepAwake').checked, wakeForSchedule: g('wakeForSchedule').checked };
    try { cache[view.id] = await api(dev(view.id), '/api/settings', 'PUT', body); dev(view.id).name = body.name; save(); toast('Saved'); render(); }
    catch (e) { document.getElementById('st-err').textContent = e.message; }
  }

  async function stopJob(d, id) {
    try { cache[d.id] = await api(d, '/api/jobs/' + id + '/stop', 'POST'); toast('Stopped'); render(); }
    catch (e) { toast(e.message); refresh(); }
  }

  document.addEventListener('click', async function (e) {
    var el = e.target.closest('[data-a]');
    if (!el || el.tagName === 'INPUT') return;
    var a = el.dataset.a;
    var d = view.name === 'device' ? dev(view.id) : null;
    if (a === 'wake') { e.stopPropagation(); }
    try {
      if (a === 'add') pairSheet();
      else if (a === 'wake') wake(dev(el.dataset.id));
      else if (a === 'open') go({ name: 'device', id: el.dataset.id, tab: 'accounts' });
      else if (a === 'home') go({ name: 'home' });
      else if (a === 'reload') { toast('Refreshing'); if (d) online[d.id] = undefined; refresh(); }
      else if (a === 'tab') { if (view.tab !== el.dataset.t) enter = 'fade'; view.tab = el.dataset.t; render(); window.scrollTo(0, 0); }
      else if (a === 'send') sendSheet(el.dataset.p);
      else if (a === 'check') {
        var p = el.dataset.p;
        await api(d, '/api/check', 'POST', { profiles: p === '*' ? 'all' : [p] });
        toast('Checking in Chrome on your laptop'); refresh(); schedulePoll();
      }
      else if (a === 'stop') await stopJob(d, el.dataset.j);
      else if (a === 'stop-all') { cache[d.id] = await api(d, '/api/stop', 'POST'); toast('Stopped everything'); render(); }
      else if (a === 'sched-new') schedSheet(null);
      else if (a === 'sched-edit') schedSheet(cache[d.id].schedules.find(function (x) { return x.id === el.dataset.s; }));
      else if (a === 'sched-del') {
        confirmSheet('Delete this send time?', 'It will no longer run every day.', 'Delete', async function () {
          try { cache[d.id] = await api(d, '/api/schedules/' + el.dataset.s, 'DELETE'); render(); } catch (err) { toast(err.message); }
        });
      }
      else if (a === 'st-save') saveSettings();
      else if (a === 'unlink') {
        confirmSheet('Remove this laptop?', 'Its schedules keep running on the laptop. You can pair it again later.', 'Remove', function () {
          devices = devices.filter(function (x) { return x.id !== d.id; }); save(); go({ name: 'home' });
        });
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

  document.addEventListener('load', function (e) {
    var t = e.target;
    if (t && t.classList && t.classList.contains('av-img')) { avOK[t.getAttribute('src')] = true; t.classList.add('ld'); }
  }, true);
  document.addEventListener('error', function (e) {
    var t = e.target;
    if (!t || !t.classList || !t.classList.contains('av-img')) return;
    var fb = t.getAttribute('data-fb');
    if (fb) { t.removeAttribute('data-fb'); t.src = fb; } else t.remove();
  }, true);

  function hideSplash() {
    var sp = document.getElementById('splash');
    if (!sp) return;
    var wait = Math.max(0, 1500 - (Date.now() - (window.__t0 || Date.now())));
    setTimeout(function () {
      enter = 'fade';
      if (view.name === 'home') render();
      sp.classList.add('out');
      setTimeout(function () { sp.remove(); }, 650);
    }, wait);
  }

  go({ name: 'home' });
  hideSplash();
})();