(function () {
  'use strict';
  var $app = document.getElementById('app');
  var LS = 'ac_devices';
  var devices = [];
  try { devices = JSON.parse(localStorage.getItem(LS) || '[]'); } catch (e) { }
  var view = { name: 'home' };
  var cache = {};
  var online = {};
  var offlineErr = {};
  var timer = null;
  var enter = null;
  var avOK = {};
  var reorder = false;
  var dragging = false;
  var sortOpen = false;
  var SORTS = [['custom', 'Custom'], ['name', 'Name'], ['connected', 'Connected'], ['available', 'Available'], ['limited', 'Limit reached']];
  var shown = '';
  var enterT;
  var leaving = false;
  var avBad = {};
  var flash = null;
  var EASE = 'cubic-bezier(.2,.8,.2,1)';
  var BUILD = window.AC_BUILD || {};
  var update = null;
  var updating = null;
  var updateChecked = 0;
  var updateState = 'checking';
  var checking = false;
  var gate = null;
  var UPDATE_LS = 'ac-required-update';
  var NOTIF_LS = 'ac_notif_enabled';
  var seenJobs = {};
  var seenErrs = {};
  var notifReady = {};
  var notifId = 100;
  function notifEnabled() {
    try { return localStorage.getItem(NOTIF_LS) !== '0'; } catch (e) { return true; }
  }
  function setNotifEnabled(v) {
    try { localStorage.setItem(NOTIF_LS, v ? '1' : '0'); } catch (e) { }
  }
  async function ensureNotifPermission() {
    if (!isNative() || !notifEnabled()) return;
    var N = nativePlugin('Notifier');
    if (N && N.ensurePermission) { try { await N.ensurePermission(); } catch (e) { } }
  }
  function sendNotif(title, body, kind) {
    if (!notifEnabled()) return;
    if (isNative()) {
      var N = nativePlugin('Notifier');
      if (N && N.notify) {
        N.notify({ title: title, body: body, kind: kind || 'success', id: notifId++ }).catch(function () { });
      }
    }
  }
  function processNotifications(d, s) {
    var sj = seenJobs[d.id] || (seenJobs[d.id] = {});
    var se = seenErrs[d.id] || (seenErrs[d.id] = {});
    var jobs = s.jobs || [];
    var errs = s.errors || [];
    if (!notifReady[d.id]) {
      jobs.forEach(function (j) { if (j.status === 'done' || j.status === 'failed') sj[j.id] = true; });
      errs.forEach(function (e) { se[e.t + '|' + e.where] = true; });
      notifReady[d.id] = true;
      return;
    }
    jobs.forEach(function (j) {
      if ((j.status !== 'done' && j.status !== 'failed') || sj[j.id]) return;
      sj[j.id] = true;
      var acct = name(s, j.profile);
      if (j.type === 'reload') {
        if (j.status === 'failed' && !/Stopped/i.test(j.detail || '')) {
          sendNotif('Reload failed', acct + ': ' + (j.detail || 'failed'), 'error');
        }
        return;
      }
      if (j.status === 'done') {
        if (j.type === 'check') sendNotif('Account available', acct + ' can send', 'success');
        else if (j.type === 'continue-check' && j.detail === 'session-finished') sendNotif('Session finished', acct + ' finished successfully', 'success');
        else if (j.type === 'continue-check' && j.detail === 'continued') sendNotif('Continued session', acct + ' · checking again in 5h', 'success');
        else if (j.type === 'continue-check' && j.detail === 'still-running') sendNotif('Session still running', acct + ' · checking again in 1h', 'success');
        else sendNotif('Message sent', acct + (j.source ? ' (' + j.source + ')' : ''), 'success');
      } else {
        if (j.detail === 'limit-reached') sendNotif('Limit reached', acct, 'error');
        else if (!/Stopped/i.test(j.detail || '')) sendNotif('Error: ' + cap(j.type), acct + ': ' + (j.detail || 'failed'), 'error');
      }
    });
    errs.forEach(function (e) {
      var k = e.t + '|' + e.where;
      if (se[k]) return;
      se[k] = true;
      sendNotif('Error: ' + e.where, e.msg || 'Something went wrong', 'error');
    });
  }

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
    check: '<polyline points="20 6 9 17 4 12"/>',
    down: '<polyline points="6 9 12 15 18 9"/>',
    play: '<polygon points="6 4 20 12 6 20 6 4"/>',
    bolt: '<polygon points="13 2 4 14 12 14 11 22 20 10 12 10 13 2"/>',
    star: '<polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.8 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2"/>',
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
    var img = src && !avBad[src] ? '<img class="av-img' + (avOK[src] ? ' ld' : '') + '" alt="" data-g="' + esc(src) + '" src="' + esc(src) + '"' + (local && p.avatarUrl ? ' data-fb="' + esc(p.avatarUrl) + '"' : '') + '>' : '';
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
      } catch (e) { }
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
    var m = text.replace(/\s+/g, '').match(/AC1\.[A-Za-z0-9_-]+/);
    if (!m) {
      var shown = text ? ' (it reads "' + text.slice(0, 24) + (text.length > 24 ? '\u2026' : '') + '")' : '';
      throw new Error('That is not a current AutoClaude pairing code' + shown + '. Run "autoclaude qr" on the laptop and scan the new one.');
    }
    var j;
    try {
      var b = m[0].slice(4).replace(/-/g, '+').replace(/_/g, '/');
      j = JSON.parse(decodeURIComponent(escape(atob(b))));
    } catch (e) { throw new Error('The pairing code is damaged. Run "autoclaude qr" again.'); }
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
    return d;
  }
  async function scan(onStatus) {
    if (!isNative()) throw new Error('QR scanning only works in the installed Android app. Paste the pairing code instead.');
    var BS = nativePlugin('BarcodeScanner');
    if (!BS) throw new Error('This build is missing the Capacitor runtime. Rebuild the APK with build-apk.sh, or paste the pairing code.');
    var av = await BS.isGoogleBarcodeScannerModuleAvailable();
    if (!av.available) {
      onStatus('Downloading the scanner from Google Play services…');
      await BS.installGoogleBarcodeScannerModule();
      for (var i = 0; i < 40 && !av.available; i++) { await sleep(1500); av = await BS.isGoogleBarcodeScannerModuleAvailable(); }
      if (!av.available) throw new Error('The scanner is still downloading. Try again in a minute, or paste the code.');
    }
    var r = await BS.scan({ formats: ['QR_CODE'], autoZoom: true });
    var b = r.barcodes && r.barcodes[0];
    if (!b) throw new Error('Nothing scanned');
    return b.rawValue;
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
    [].forEach.call(o.firstChild.children, function (el, i) { el.style.setProperty('--i', Math.min(i, 10)); });
    document.body.appendChild(o);
    return o;
  }
  function confirmSheet(title, text, label, fn) {
    var o = sheet('<h2>' + esc(title) + '</h2><div class="hint" style="margin-top:0">' + esc(text) + '</div><div class="actions"><button class="btn" id="c-x">Cancel</button><button class="btn danger" id="c-ok">' + esc(label) + '</button></div>');
    o.querySelector('#c-x').onclick = function () { o.remove(); };
    o.querySelector('#c-ok').onclick = function () { o.remove(); fn(); };
  }

  function newer(a, b) {
    var x = String(a).split('.'), y = String(b).split('.');
    for (var i = 0; i < 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) > Number(y[i]);
    return false;
  }
  function loadRequiredUpdate() {
    try {
      var u = JSON.parse(localStorage.getItem(UPDATE_LS) || 'null');
      if (u && u.url && BUILD.version && newer(u.version, BUILD.version)) { update = u; updateState = 'outdated'; }
      else localStorage.removeItem(UPDATE_LS);
    } catch (e) { }
  }
  function setUpdate(u) {
    update = u;
    updateState = u ? 'outdated' : 'latest';
    try {
      if (u) localStorage.setItem(UPDATE_LS, JSON.stringify(u));
      else localStorage.removeItem(UPDATE_LS);
    } catch (e) { }
  }
  async function checkUpdate(manual) {
    if (!BUILD.repo || !BUILD.version) { if (manual) toast('This build has no GitHub repository set'); return; }
    if (checking || (!manual && Date.now() - updateChecked < 10 * 60e3)) return;
    checking = true;
    updateChecked = Date.now();
    if (!update) { updateState = 'checking'; if (view.name === 'home') render(); }
    try {
      var r = await withTimeout(fetch('https://api.github.com/repos/' + BUILD.repo + '/releases/latest', { headers: { Accept: 'application/vnd.github+json' } }), 10000);
      if (r.status === 404) throw new Error('No release found. The repository must be public and have a release.');
      if (!r.ok) throw new Error('GitHub answered ' + r.status + '. Try again later.');
      var j = await r.json();
      var version = String(j.tag_name || '').replace(/^v/, '');
      if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('The latest release has no valid version number');
      if (newer(version, BUILD.version)) {
        var apk = (j.assets || []).find(function (x) { return /\.apk$/i.test(x.name); });
        if (!apk) throw new Error('Version ' + version + ' is still being published. Try again shortly.');
        setUpdate({ version: version, url: apk.browser_download_url, notes: String(j.body || '').trim() });
      } else {
        setUpdate(null);
        if (manual) toast('You have the latest version');
      }
    } catch (e) {
      updateChecked = 0;
      if (!update) updateState = 'failed';
      if (manual) toast(e.message === 'timeout' ? 'Could not reach GitHub' : e.message);
    }
    checking = false;
    renderGate();
    if (view.name === 'home') render();
  }
  async function installUpdate() {
    if (!update || updating !== null) return;
    if (!isNative()) { window.open(update.url); return; }
    var Updater = nativePlugin('Updater');
    var listener;
    updating = 0; renderGate();
    try {
      listener = await Updater.addListener('progress', function (p) { updating = p.percent; renderGate(); });
      await Updater.install({ url: update.url });
    } catch (e) { toast(e.message || 'Update failed'); }
    if (listener) listener.remove();
    updating = null;
    renderGate();
  }
  function renderGate() {
    if (!update) {
      if (gate) { gate.remove(); gate = null; $app.inert = false; }
      return;
    }
    if (!gate) {
      gate = document.createElement('div');
      gate.className = 'overlay gate';
      gate.setAttribute('role', 'alertdialog');
      gate.setAttribute('aria-modal', 'true');
      gate.setAttribute('aria-label', 'Update required');
      gate.innerHTML = '<div class="sheet"><h2>Update required</h2><div class="sub" id="g-ver"></div><div class="sub notes" id="g-notes"></div>' +
        '<button class="btn primary block" data-a="update" id="g-btn"></button></div>';
      document.body.appendChild(gate);
      [].forEach.call(document.querySelectorAll('.overlay:not(.gate)'), function (o) { o.remove(); });
      if (document.activeElement) document.activeElement.blur();
      $app.inert = true;
    }
    gate.querySelector('#g-ver').textContent = 'You have version ' + BUILD.version + '. Install version ' + update.version + ' to keep using AutoClaude.';
    gate.querySelector('#g-notes').textContent = update.notes;
    var btn = gate.querySelector('#g-btn');
    btn.disabled = updating !== null;
    btn.textContent = updating !== null ? 'Downloading ' + updating + '%' : 'Update now';
  }
  function versionHTML() {
    if (!BUILD.version) return '';
    var label = !BUILD.repo ? '' : updateState === 'latest' ? ' · Latest version' : updateState === 'outdated' ? ' · Update required' : updateState === 'failed' ? ' · Could not check, tap to retry' : ' · Checking…';
    return '<button class="btn small ver" data-k="ver" data-a="check-update">Version ' + esc(BUILD.version) + label + '</button>';
  }

  function homeHTML() {
    var rows = devices.map(function (d) {
      var on = online[d.id];
      var s = cache[d.id];
      var meta = s ? s.profiles.length + ' account' + (s.profiles.length === 1 ? '' : 's') : d.id;
      return '<div class="card tap" data-a="open" data-k="d:' + esc(d.id) + '" data-id="' + esc(d.id) + '"><div class="line"><div class="devicon">' + ic('laptop') + '</div>' +
        '<div class="grow"><div class="title ellipsis">' + esc(d.name) + '</div><div class="sub ellipsis mono">' + esc(meta) + (d.active ? ' · ' + esc(d.active.replace('http://', '')) : '') + '</div></div>' +
        '<span class="pill ' + (on === true ? 'on' : on === false ? 'off' : '') + '">' + (on === true ? 'Online' : on === false ? 'Offline' : 'Checking') + '</span></div></div>';
    }).join('');
    var empty = '<div class="card empty" data-k="empty"><div class="devicon" style="margin:0 auto 12px;width:56px;height:56px">' + ic('laptop') + '</div><div class="title">No laptop linked yet</div>' +
      '<ol class="steps"><li>Install the AutoClaude package on your laptop.</li><li>Run <b>autoclaude qr</b> there to show the pairing code.</li><li>Tap <b>Add laptop</b> below and scan it.</li></ol></div>';
    return '<div class="hero"><h1>Auto<span>Claude</span></h1><p>Your laptops and Claude accounts, from your phone.</p></div>' +
      '<div class="content nonav">' + (rows ? '<div class="section-title" data-k="t-dev">Laptops <span>' + devices.length + '</span></div>' + rows : empty) +
      '<button class="btn ' + (rows ? 'tonal' : 'primary') + ' block" data-k="add" data-a="add">' + ic('plus') + 'Add laptop</button>' + versionHTML() + '</div>';
  }

  function deviceHTML() {
    var d = dev(view.id);
    var s = cache[d.id];
    var on = online[d.id];
    var head = '<div class="appbar"><button class="iconbtn" data-a="home" aria-label="Back">' + ic('back') + '</button><div class="grow"><h1>' + esc((s && s.info.name) || d.name) + '</h1>' +
      '<small><span class="dot ' + (on ? 'on' : on === false ? 'off' : '') + '"></span>' + (on ? 'Online' : on === false ? 'Offline' : 'Connecting') + '</small></div>' +
      '<button class="iconbtn" data-a="options" aria-label="Laptop options">' + ic('sliders') + '</button>' +
      '<button class="iconbtn" data-a="reload" aria-label="Refresh">' + ic('refresh') + '</button></div>';
    var body = '';
    if (offlineErr[d.id] || on === false) body += '<div class="card bad" data-k="bad"><div class="title">' + (offlineErr[d.id] === OUTDATED ? 'Update needed' : 'Cannot reach this laptop') + '</div><div class="sub">' + (offlineErr[d.id] === OUTDATED ? OUTDATED : 'It must be awake and on the same Wi-Fi, or reachable through Tailscale.') + '</div></div>';
    if (s) body += scheduleHTML(s) + continuesHTML(s) + powerHTML(s) + controlHTML(s) + accountsHTML(d, s);
    else if (on !== false) body += '<div class="skel"></div><div class="skel"></div>';
    return head + '<div class="content nonav">' + body + '</div>';
  }

  var MODELS = ['Haiku', 'Sonnet'];
  var EFFORTS = ['Low', 'Medium', 'High', 'Extra', 'Max'];
  function defaults(s) {
    var st = (s && s.settings) || {};
    return { model: st.model || MODELS[0], effort: st.effort || EFFORTS[0] };
  }

  function bars(n, total) {
    var h = '';
    for (var i = 1; i <= total; i++) h += '<i' + (i <= n ? ' class="a"' : '') + '></i>';
    return '<span class="lv" aria-hidden="true">' + h + '</span>';
  }
  function chipsHTML(id, list, cur, kind) {
    return '<div class="chips ' + kind + '" role="radiogroup" id="' + id + '" data-v="' + esc(cur) + '">' + list.map(function (x, i) {
      var on = x === cur;
      return '<button type="button" class="chip' + (on ? ' on' : '') + '" role="radio" aria-checked="' + (on ? 'true' : 'false') + '" data-v="' + esc(x) + '">' +
        (kind === 'model' ? ic(x === 'Haiku' ? 'bolt' : 'star') : bars(i + 1, list.length)) + '<span>' + esc(x) + '</span></button>';
    }).join('') + '</div>';
  }
  function chipVal(o, id) { return o.querySelector('#' + id).getAttribute('data-v'); }
  function wireChips(o) {
    o.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.chip');
      if (!b) return;
      var g = b.parentNode;
      [].forEach.call(g.children, function (c) { var on = c === b; c.classList.toggle('on', on); c.setAttribute('aria-checked', on ? 'true' : 'false'); });
      g.setAttribute('data-v', b.dataset.v);
    });
  }
  function tileHTML(d, p, checked, cls) {
    return '<label class="tile"><input type="checkbox" class="' + cls + '" value="' + esc(p.dir) + '"' + (checked ? ' checked' : '') + '>' + avatarHTML(d, p) +
      '<span class="grow"><span class="title ellipsis" style="display:block">' + esc(p.name) + '</span><span class="sub ellipsis" style="display:block">' + esc(p.email || p.dir) + '</span></span>' +
      '<span class="cbx" aria-hidden="true">' + ic('check') + '</span></label>';
  }
  function wireAll(o, boxes, onChange) {
    var btn = o.querySelector('.sel-all'), count = o.querySelector('.sel-count');
    var sync = function () {
      var n = boxes.filter(function (b) { return b.checked; }).length;
      count.textContent = n + ' of ' + boxes.length + ' selected';
      btn.textContent = n === boxes.length ? 'Select none' : 'Select all';
      if (onChange) onChange(n);
    };
    boxes.forEach(function (b) { b.addEventListener('change', sync); });
    btn.onclick = function () {
      var all = boxes.every(function (b) { return b.checked; });
      boxes.forEach(function (b) { b.checked = !all; });
      sync();
    };
    sync();
  }
  function pendingFor(s, p) {
    var u = p.limitUrl || '';
    return s.continues.find(function (c) { return c.profile === p.dir && (c.status === 'pending' || c.status === 'running') && (c.url || '') === u; });
  }

  var OUTDATED = 'The laptop agent and this app are different versions. Run the installer again on the laptop.';
  var CONN = { connected: ['on', 'Connected'], disconnected: ['off', 'Disconnected'], idle: ['', 'Idle'] };

  function name(s, dir) { var p = s.profiles.find(function (x) { return x.dir === dir; }); return p ? p.name : dir; }
  function sortMode(d) { return SORTS.some(function (x) { return x[0] === d.sort; }) ? d.sort : 'custom'; }
  function byName(a, b) {
    var x = String(a.name || a.dir).toLowerCase(), y = String(b.name || b.dir).toLowerCase();
    return x < y ? -1 : x > y ? 1 : a.dir < b.dir ? -1 : 1;
  }
  function sortKey(mode, p) {
    var live = p.connection === 'connected';
    var limited = live && p.usage === 'limited';
    var free = live && p.usage === 'available';
    var reset = limited ? p.resetAt || 8e15 : 0;
    if (mode === 'connected') return [live ? 0 : p.connection === 'disconnected' ? 2 : 1, 0];
    if (mode === 'available') return [free ? 0 : limited ? 2 : 1, reset];
    if (mode === 'limited') return [limited ? 0 : free ? 1 : 2, reset];
    return [0, 0];
  }
  function sortedProfiles(d, s) {
    var mode = sortMode(d);
    var list = s.profiles.slice();
    if (mode === 'name') return list.sort(byName);
    var ord = d.order || [];
    return list.map(function (p, i) { var k = ord.indexOf(p.dir); return { p: p, i: i, k: k < 0 ? 1e6 : k, g: sortKey(mode, p) }; })
      .sort(function (a, b) { return a.g[0] - b.g[0] || a.g[1] - b.g[1] || a.k - b.k || a.i - b.i; })
      .map(function (x) { return x.p; });
  }
  function activeJobs(s) { return s.jobs.filter(function (j) { return j.status !== 'done' && j.status !== 'failed'; }); }

  function usageHTML(p, s) {
    if (p.connection !== 'connected' || !p.usage) return '';
    if (p.usage === 'available') return '<div class="state"><div>Available</div></div>';
    var text = 'Limit Reached' + (p.resetAt ? ', resets ' + rel(p.resetAt, s.now) : '');
    var pend = pendingFor(s, p);
    var btns = pend
      ? '<button class="btn mini ok" data-a="cont-cancel" data-c="' + esc(pend.id) + '" aria-label="Cancel auto-continue">' + ic('check') + (pend.repeat ? (pend.phase === 'check' ? 'Check ' : 'Repeat ') : 'Continue ') + esc(clock(pend.at, s.tz, true)) + '</button>'
      : '<div class="limbtns"><button class="btn mini tonal" data-a="auto-cont" data-p="' + esc(p.dir) + '">' + ic('play') + 'Continue once</button>' +
        '<button class="btn mini primary" data-a="auto-cont-repeat" data-p="' + esc(p.dir) + '">' + ic('refresh') + 'Keep continuing</button></div>';
    return '<div class="state"><div class="limrow"><span class="badtxt">' + esc(text) + '</span>' + btns + '</div>' +
      (p.limitTitle ? '<div class="sub ellipsis">Chat: ' + esc(p.limitTitle) + '</div>' : '') + '</div>';
  }

  function powerHTML(s) {
    var p = s.power || {}, errs = s.errors || [];
    if (!p.supported && !errs.length) return '';
    var h = '';
    if (p.supported) {
      h += p.ok === false
        ? '<div class="sub badtxt">' + esc(p.detail) + '</div>'
        : '<div class="sub">' + (p.next ? 'Next wake-up ' + esc(clock(p.next, s.tz, true)) : esc(p.detail || 'Nothing to wake for yet')) + '</div>';
      if (p.phase === 'running') h += '<div class="sub">Running scheduled work now</div>';
      else if (p.last) h += '<div class="sub">Last run: ' + esc(p.last.note || 'done') + ' \u00b7 ' + esc(clock(p.last.at, s.tz, true)) + '</div>';
    }
    errs.forEach(function (e) {
      h += '<div class="hint badtxt">' + esc(clock(e.t, s.tz, true)) + ' \u00b7 ' + esc(e.where) + ': ' + esc(e.msg) + '</div>';
    });
    if (errs.length) h += '<div class="actions"><button class="btn mini tonal" data-a="err-clear">Clear errors</button></div>';
    return '<div class="section-title" data-k="t-pow">Wake and errors</div><div class="card panel" data-k="pow">' + h + '</div>';
  }

  function controlHTML(s) {
    var running = activeJobs(s).filter(function (j) { return j.source === 'all'; });
    var seen = {}, failed = [];
    s.jobs.forEach(function (j) {
      if (j.type !== 'reload' || seen[j.profile]) return;
      seen[j.profile] = true;
      if (j.status === 'failed' && !/Stopped/.test(j.detail || '')) failed.push(name(s, j.profile));
    });
    var none = s.profiles.length ? '' : ' disabled';
    var buttons = running.length
      ? '<button class="btn stop" data-a="stop-all">' + ic('stop') + 'Stop all (' + running.length + ' left)</button>'
      : '<button class="btn tonal" data-a="check" data-p="*"' + none + '>' + ic('usage') + 'Check all</button>' +
      '<button class="btn tonal" data-a="ext-reload"' + none + '>' + ic('refresh') + 'Reload extensions</button>';
    return '<div class="section-title" data-k="t-ctrl">Control panel</div><div class="card panel" data-k="ctrl"><div class="actions">' + buttons + '</div>' +
      (failed.length ? '<div class="sub badtxt">Reload failed: ' + esc(failed.join(', ')) + '</div>' : '') + '</div>';
  }

  function accountsHTML(d, s) {
    var active = activeJobs(s);
    var out = '<div class="section-title" data-k="t-acc">Accounts <span>' + s.profiles.length + '</span></div>';
    if (!s.profiles.length) out += '<div class="card empty" data-k="acc-empty">No Chrome profiles found on this laptop.</div>';
    var list = sortedProfiles(d, s);
    var mode = sortMode(d);
    if (list.length < 2) reorder = false;
    if (list.length > 1) {
      var label = SORTS.filter(function (x) { return x[0] === mode; })[0][1];
      out += '<div class="toolbar" data-k="tb"><div class="dd' + (sortOpen ? ' open' : '') + '">' +
        '<button class="dd-btn" data-a="dd" aria-haspopup="listbox" aria-expanded="' + (sortOpen ? 'true' : 'false') + '"><span class="dd-l">Sort</span><span class="dd-v">' + label + '</span><span class="chev">' + ic('down') + '</span></button>' +
        '<div class="dd-menu" role="listbox" aria-label="Sort accounts">' +
        SORTS.map(function (x) {
          var on = x[0] === mode;
          return '<button class="dd-opt' + (on ? ' on' : '') + '" role="option" aria-selected="' + on + '" data-a="sort" data-m="' + x[0] + '"><span>' + x[1] + '</span>' + ic('check') + '</button>';
        }).join('') + '</div></div>' +
        (reorder ? '<button class="btn small primary" data-a="reorder-done">' + ic('check') + 'Done</button>' : '<span class="sub">Hold an account to reorder</span>') + '</div>';
    }
    list.forEach(function (p) {
      var captcha = active.some(function (j) { return j.profile === p.dir && j.status === 'captcha'; });
      var c = CONN[p.connection];
      var btn = function (type, cls, icon, label) {
        var j = active.find(function (x) { return x.profile === p.dir && x.type === type; });
        if (j) return '<button class="btn stop" data-a="stop" data-j="' + esc(j.id) + '">' + ic('stop') + 'Stop</button>';
        return '<button class="btn ' + cls + '" data-a="' + type + '" data-p="' + esc(p.dir) + '"' + (p.busy ? ' disabled' : '') + '>' + ic(icon) + label + '</button>';
      };
      out += '<div class="card acct' + (reorder ? ' compact' : '') + '" data-k="a:' + esc(p.dir) + '" data-p="' + esc(p.dir) + '"><div class="line">' + avatarHTML(d, p) +
        '<div class="grow"><div class="title ellipsis">' + esc(p.name) + '</div><div class="sub ellipsis">' + esc(p.email || p.dir) + '</div></div>' +
        '<span class="pill ' + c[0] + '"' + (p.error ? ' data-a="why" data-p="' + esc(p.dir) + '"' : '') + '>' + c[1] + '</span></div>' +
        usageHTML(p, s) +
        (captcha ? '<div class="state"><div class="badtxt">Finish the verification in Chrome</div></div>' : '') +
        '<div class="actions">' + btn('check', '', 'usage', 'Check usage') + btn('send', 'primary', 'send', 'Send message') + '</div></div>';
    });
    return out;
  }

  function scheduleHTML(s) {
    var rows = s.schedules.slice().sort(function (a, b) { return a.time < b.time ? -1 : 1; }).map(function (x) {
      var everyone = x.profiles === 'all' || (s.profiles.length > 1 && s.profiles.every(function (p) { return x.profiles.indexOf(p.dir) >= 0; }));
      var who = everyone ? 'All accounts' : x.profiles.map(function (p) { return name(s, p); }).join(', ');
      return '<div class="card" data-k="s:' + esc(x.id) + '"><div class="line"><div class="grow"><div class="timebig mono">' + esc(x.time) + '</div><div class="sub">' + esc(who) + ' · ' + esc(x.model || defaults(s).model) + ', ' + esc(x.effort || defaults(s).effort) + ' effort</div>' +
        '<div class="sub ellipsis msg">\u201c' + esc(x.message || (s.settings && s.settings.message) || 'hi') + '\u201d</div></div>' +
        '<label class="switch"><input type="checkbox" data-a="sched-toggle" data-s="' + x.id + '"' + (x.enabled ? ' checked' : '') + ' aria-label="Enabled"><span></span></label></div>' +
        '<div class="actions end"><button class="btn small" data-a="sched-edit" data-s="' + x.id + '">' + ic('edit') + 'Edit</button><button class="btn small danger" data-a="sched-del" data-s="' + x.id + '">' + ic('trash') + 'Delete</button></div></div>';
    }).join('');
    return '<div class="section-title" data-k="t-sched">Scheduled messages <button class="btn small primary" data-a="sched-new">' + ic('plus') + 'Add</button></div>' +
      (rows || '<div class="card empty" data-k="s-empty">No send times yet.</div>');
  }

  var CSTAT = { pending: ['queued', 'Scheduled'], running: ['running', 'Sending'], sent: ['done', 'Sent'], failed: ['failed', 'Failed'] };
  function continuesHTML(s) {
    var rows = s.continues.slice().sort(function (a, b) { return a.at - b.at; }).map(function (c) {
      var st = CSTAT[c.status];
      var tag = c.repeat ? (c.phase === 'check' ? ' · Check in 5h loop' : ' · Until finished') : '';
      return '<div class="card" data-k="c:' + esc(c.id) + '"><div class="line"><div class="grow"><div class="timebig mono">' + esc(clock(c.at, s.tz, true)) + '</div><div class="sub ellipsis">' + esc(name(s, c.profile)) + (c.title ? ' · ' + esc(c.title) : '') + tag + (c.message && c.message !== 'continue' ? ' · \u201c' + esc(c.message) + '\u201d' : '') + '</div></div>' +
        '<span class="pill ' + st[0] + '">' + st[1] + '</span></div>' + (c.detail ? '<div class="hint">' + esc(c.detail) + '</div>' : '') +
        '<div class="actions end"><button class="btn small danger" data-a="cont-del" data-c="' + esc(c.id) + '">' + ic('trash') + (c.status === 'pending' || c.status === 'running' ? 'Cancel' : 'Clear') + '</button></div></div>';
    }).join('');
    return '<div class="section-title" data-k="t-cont">Scheduled continues</div>' + (rows || '<div class="card empty" data-k="c-empty">No continues scheduled.</div>');
  }

  function still() {
    return !Element.prototype.animate || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function keyOf(n) { return n.nodeType === 1 ? n.getAttribute('data-k') : null; }
  function patchAttrs(old, nw) {
    var i, a;
    for (i = old.attributes.length - 1; i >= 0; i--) {
      a = old.attributes[i].name;
      if (!nw.hasAttribute(a)) old.removeAttribute(a);
    }
    for (i = 0; i < nw.attributes.length; i++) {
      a = nw.attributes[i];
      if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
    }
    if (old.nodeName === 'INPUT' && old.type === 'checkbox') old.checked = nw.checked;
  }
  function patchNode(old, nw, out) {
    if (old.nodeType !== 1) { if (old.nodeValue !== nw.nodeValue) old.nodeValue = nw.nodeValue; return; }
    if (old.nodeName === 'IMG' && old.getAttribute('data-g') === nw.getAttribute('data-g')) return;
    patchAttrs(old, nw);
    syncKids(old, nw, out);
  }
  function syncKids(parent, next, out) {
    var olds = [].slice.call(parent.childNodes);
    var news = [].slice.call(next.childNodes);
    var byKey = {};
    var free = [];
    olds.forEach(function (n) { var k = keyOf(n); if (k) byKey[k] = n; else free.push(n); });
    var kept = [];
    news.forEach(function (nn, i) {
      var k = keyOf(nn), m = null, j;
      if (k) {
        if (byKey[k] && byKey[k].nodeName === nn.nodeName) { m = byKey[k]; delete byKey[k]; }
      } else {
        for (j = 0; j < free.length; j++) {
          if (free[j].nodeType === nn.nodeType && free[j].nodeName === nn.nodeName) { m = free.splice(j, 1)[0]; break; }
        }
      }
      if (m) patchNode(m, nn, out); else { m = nn; out.added.push(nn); }
      kept.push(m);
      var ref = parent.childNodes[i];
      if (ref !== m) parent.insertBefore(m, ref || null);
    });
    olds.forEach(function (n) {
      if (kept.indexOf(n) < 0 && n.parentNode === parent) { parent.removeChild(n); out.removed.push(n); }
    });
  }
  function ghosts(n, snap, live) {
    if (n.nodeType !== 1) return;
    var list = n.hasAttribute('data-k') ? [n] : [].slice.call(n.querySelectorAll('[data-k]'));
    list.forEach(function (el) {
      var key = el.getAttribute('data-k');
      var o = snap[key];
      if (!o || live[key]) return;
      var g = el.cloneNode(true);
      g.removeAttribute('data-k');
      g.removeAttribute('data-a');
      g.style.cssText = 'position:fixed;margin:0;pointer-events:none;z-index:15;left:' + o.r.left + 'px;top:' + o.r.top + 'px;width:' + o.r.width + 'px;height:' + o.r.height + 'px';
      document.body.appendChild(g);
      var an = g.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }], { duration: 220, easing: 'ease-out', fill: 'forwards' });
      an.onfinish = function () { g.remove(); };
    });
  }
  function enterNodes(added) {
    var seq = 0;
    added.forEach(function (n) {
      if (n.nodeType !== 1) return;
      var list = n.hasAttribute('data-k') ? [n] : [].slice.call(n.querySelectorAll('[data-k]'));
      if (!list.length) list = [n];
      list.forEach(function (el) {
        el.animate([{ opacity: 0, transform: 'translateY(12px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: Math.min(seq++, 8) * 40, easing: EASE, fill: 'backwards' });
      });
    });
  }
  function patchApp(html) {
    var tpl = document.createElement('div');
    tpl.innerHTML = html;
    $app.className = '';
    var out = { added: [], removed: [] };
    if (still()) { syncKids($app, tpl, out); flash = null; return; }
    var snap = {};
    [].forEach.call($app.querySelectorAll('[data-k]'), function (el) {
      snap[el.getAttribute('data-k')] = { el: el, r: el.getBoundingClientRect() };
      el.getAnimations().forEach(function (a) { a.cancel(); });
    });
    $app.classList.add('noanim');
    syncKids($app, tpl, out);
    var moves = [], live = {};
    [].forEach.call($app.querySelectorAll('[data-k]'), function (el) {
      var key = el.getAttribute('data-k');
      live[key] = el;
      var o = snap[key];
      if (!o || o.el !== el) return;
      if (el.parentElement && el.parentElement.closest('[data-k]')) return;
      var r = el.getBoundingClientRect();
      var dx = o.r.left - r.left, dy = o.r.top - r.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) moves.push([el, dx, dy]);
    });
    $app.classList.remove('noanim');
    moves.forEach(function (m) {
      m[0].animate([{ transform: 'translate(' + m[1] + 'px,' + m[2] + 'px)' }, { transform: 'none' }], { duration: 380, easing: EASE });
    });
    out.removed.forEach(function (n) { ghosts(n, snap, live); });
    enterNodes(out.added);
    if (flash && live[flash]) live[flash].animate([{ backgroundColor: 'var(--accent-soft)' }, { backgroundColor: 'var(--surface)' }], { duration: 750, easing: 'ease-out' });
    flash = null;
  }
  function setSortOpen(v) {
    sortOpen = v;
    var dd = $app.querySelector('.dd');
    if (!dd) return;
    dd.classList.toggle('open', v);
    var b = dd.querySelector('.dd-btn');
    if (b) b.setAttribute('aria-expanded', v ? 'true' : 'false');
  }

  function render() {
    if (dragging) return;
    var html = view.name === 'home' ? homeHTML() : deviceHTML();
    var key = view.name + ':' + (view.id || '');
    var e = enter;
    enter = null;
    if (!e && key === shown && $app.firstChild) { patchApp(html); return; }
    shown = key;
    $app.innerHTML = html;
    $app.className = e ? 'enter-' + e : '';
    if (e) [].forEach.call($app.querySelectorAll('.content > *'), function (el, i) { el.style.setProperty('--i', Math.min(i, 8)); });
    clearTimeout(enterT);
    enterT = setTimeout(function () { if (/^enter-/.test($app.className)) $app.className = ''; }, 1000);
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
      var s = await api(d, '/api/state');
      if (!/^2\.(1[0-9]|[2-9]\d)\.|^([3-9]|\d\d)\./.test((s.info && s.info.version) || '')) throw new Error(OUTDATED);
      if (!cache[d.id]) enter = 'fade';
      cache[d.id] = s;
      processNotifications(d, s);
      if (s.info.name && s.info.name !== d.name) { d.name = s.info.name; save(); }
      online[d.id] = true; delete offlineErr[d.id];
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
  function go(v) {
    if (leaving) return;
    var swap = function () {
      reorder = false; sortOpen = false;
      enter = v.name === 'home' ? 'back' : 'fwd';
      view = v; render();
      if (v.name === 'device') refresh(); else refreshHome();
      schedulePoll();
    };
    if (!$app.firstChild || still()) { swap(); return; }
    leaving = true;
    var an = $app.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(' + (v.name === 'home' ? 22 : -22) + 'px)' }], { duration: 150, easing: 'ease-in', fill: 'forwards' });
    an.onfinish = function () { swap(); an.cancel(); leaving = false; };
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { checkUpdate(); if (view.name === 'device') refresh(); else refreshHome(); } });

  function pairSheet() {
    var o = sheet('<h2>Add a laptop</h2><button class="btn primary block" id="p-scan">' + ic('qr') + 'Scan QR code</button>' +
      '<label class="f">Or paste the pairing code</label><textarea id="p-code" placeholder="AC1...."></textarea>' +
      '<div class="actions"><button class="btn" id="p-x">Cancel</button><button class="btn tonal" id="p-add">Add</button></div><div class="err" id="p-err"></div><div class="hint" id="p-msg"></div>');
    var err = function (m) { o.querySelector('#p-err').textContent = m; };
    var msg = function (m) { o.querySelector('#p-msg').textContent = m; };
    async function doAdd(t) { try { var nd = await addDevice(t); o.remove(); refreshHome(); if (online[nd.id]) profilesSheet(nd, true); } catch (e) { err(e.message); } }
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
    var df = defaults(s);
    var o = sheet('<h2>Message ' + esc(name(s, p)) + '</h2><textarea id="m-text">hi</textarea>' +
      '<label class="f">Model</label>' + chipsHTML('m-model', MODELS, df.model, 'model') +
      '<label class="f">Effort</label>' + chipsHTML('m-effort', EFFORTS, df.effort, 'effort') +
      '<div class="actions"><button class="btn" id="m-x">Cancel</button><button class="btn primary" id="m-go">' + ic('send') + 'Send</button></div><div class="err" id="m-err"></div>');
    wireChips(o);
    o.querySelector('#m-x').onclick = function () { o.remove(); };
    o.querySelector('#m-go').onclick = async function () {
      try {
        await api(dev(view.id), '/api/send', 'POST', {
          profiles: [p],
          message: o.querySelector('#m-text').value,
          model: chipVal(o, 'm-model'),
          effort: chipVal(o, 'm-effort')
        });
        o.remove(); toast('Queued'); await refresh(); schedulePoll();
      } catch (e) { o.querySelector('#m-err').textContent = e.message; }
    };
  }

  function schedSheet(sc) {
    var s = cache[view.id];
    var d = dev(view.id);
    var sel = !sc ? [] : sc.profiles === 'all' ? s.profiles.map(function (p) { return p.dir; }) : sc.profiles;
    var tiles = sortedProfiles(d, s).map(function (p) { return tileHTML(d, p, sel.indexOf(p.dir) >= 0, 'sp'); }).join('');
    var df = defaults(s);
    var o = sheet('<h2>' + (sc ? 'Edit send time' : 'New send time') + '</h2><label class="f">Time (' + esc(s.tz) + ', daily)</label><input type="time" id="s-time" value="' + (sc ? sc.time : '09:00') + '">' +
      '<label class="f">Accounts</label><div class="toolbar"><span class="sub sel-count"></span><button type="button" class="btn small tonal sel-all">Select all</button></div>' +
      '<div class="pick">' + tiles + '</div>' +
      '<label class="f">Message</label><textarea id="s-msg" maxlength="2000" placeholder="hi">' + esc((sc && sc.message) || (s.settings && s.settings.message) || 'hi') + '</textarea>' +
      '<label class="f">Model</label>' + chipsHTML('s-model', MODELS, (sc && sc.model) || df.model, 'model') +
      '<label class="f">Effort</label>' + chipsHTML('s-effort', EFFORTS, (sc && sc.effort) || df.effort, 'effort') +
      '<div class="actions"><button class="btn" id="s-x">Cancel</button><button class="btn primary" id="s-save">Save</button></div><div class="err" id="s-err"></div>');
    wireChips(o);
    var boxes = [].slice.call(o.querySelectorAll('.sp'));
    wireAll(o, boxes, function (n) { o.querySelector('#s-save').disabled = n === 0; });
    o.querySelector('#s-x').onclick = function () { o.remove(); };
    o.querySelector('#s-save').onclick = async function () {
      var picked = boxes.filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
      var msg = o.querySelector('#s-msg').value.trim();
      if (!msg) { o.querySelector('#s-err').textContent = 'Enter the message to send'; return; }
      var body = { time: o.querySelector('#s-time').value, profiles: picked, message: msg, model: chipVal(o, 's-model'), effort: chipVal(o, 's-effort') };
      try {
        cache[view.id] = await api(dev(view.id), '/api/schedules' + (sc ? '/' + sc.id : ''), sc ? 'PUT' : 'POST', body);
        o.remove(); render();
      } catch (e) { o.querySelector('#s-err').textContent = e.message; }
    };
  }

  async function profilesSheet(d, first) {
    var data;
    try { data = await api(d, '/api/profiles'); }
    catch (e) { toast(/not found/i.test(e.message) ? 'Update the laptop agent to choose accounts. Run the installer again.' : e.message); return; }
    var list = sortedProfiles(d, { profiles: data.profiles || [] });
    if (!list.length) { toast('No Chrome profiles found on this laptop'); return; }
    var rows = list.map(function (p) {
      return tileHTML(d, p, first && !data.chosen ? true : p.included, 'pc');
    }).join('');
    var o = sheet('<h2>' + (first ? 'Choose accounts to add' : 'Choose accounts') + '</h2>' +
      '<div class="hint" style="margin-top:0">Pick the Chrome profiles AutoClaude should use on this laptop.</div>' +
      '<div class="toolbar" style="margin-top:12px"><span class="sub sel-count"></span><button type="button" class="btn small tonal sel-all">Select all</button></div>' +
      '<div class="pick">' + rows + '</div>' +
      '<div class="actions"><button class="btn" id="pc-x">' + (first ? 'Skip' : 'Cancel') + '</button><button class="btn primary" id="pc-save">Save</button></div><div class="err" id="pc-err"></div>');
    var boxes = [].slice.call(o.querySelectorAll('.pc'));
    wireAll(o, boxes, function (n) { o.querySelector('#pc-save').disabled = n === 0; });
    o.querySelector('#pc-x').onclick = function () { o.remove(); };
    o.querySelector('#pc-save').onclick = async function () {
      var picked = boxes.filter(function (b) { return b.checked; }).map(function (b) { return b.value; });
      try {
        cache[d.id] = await api(d, '/api/profiles', 'PUT', { profiles: picked.length === boxes.length ? 'all' : picked });
        o.remove(); toast('Accounts saved');
        if (view.name === 'device' && view.id === d.id) render(); else refreshHome();
      } catch (e) { o.querySelector('#pc-err').textContent = e.message; }
    };
  }

  function accountCards() { return [].slice.call($app.querySelectorAll('.card.acct')); }

  function compactCards(row, y) {
    var rows = accountCards();
    var before = rows.map(function (r) { return r.getBoundingClientRect().top; });
    reorder = true;
    setSortOpen(false);
    rows.forEach(function (r) { r.classList.add('compact'); });
    rows[rows.length - 1].style.marginBottom = window.innerHeight + 'px';
    var box = row.getBoundingClientRect();
    window.scrollBy(0, box.top + box.height / 2 - y);
    box = row.getBoundingClientRect();
    var gap = y - (box.top + box.height / 2);
    if (gap > 0) rows[0].style.marginTop = gap + 'px';
    if (still()) return;
    rows.forEach(function (r, i) {
      if (r === row) return;
      var dy = before[i] - r.getBoundingClientRect().top;
      r.animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], { duration: 260, easing: EASE });
    });
  }

  function startDrag(row, startY, pointerId) {
    var d = dev(view.id);
    if (!d || !cache[d.id]) return;
    dragging = true;
    row.classList.add('drag');
    if (!reorder) compactCards(row, startY);
    var rows = accountCards();
    var n = rows.length;
    var from = rows.indexOf(row);
    var step = n > 1 ? rows[1].offsetTop - rows[0].offsetTop : row.offsetHeight;
    var startScroll = window.scrollY;
    var to = from;
    var lastY = startY;
    var moved = false;
    var place = function () {
      var dy = lastY - startY + (window.scrollY - startScroll);
      row.style.transform = 'translateY(' + dy + 'px)';
      to = Math.max(0, Math.min(n - 1, Math.round(from + dy / step)));
      rows.forEach(function (r, i) {
        if (r === row) return;
        var shift = from < to && i > from && i <= to ? -step : from > to && i >= to && i < from ? step : 0;
        r.style.transform = shift ? 'translateY(' + shift + 'px)' : '';
      });
    };
    var scroller = setInterval(function () {
      if (!moved) return;
      if (lastY < 90) window.scrollBy(0, -10); else if (lastY > window.innerHeight - 90) window.scrollBy(0, 10); else return;
      place();
    }, 16);
    var move = function (ev) {
      if (ev.pointerId !== pointerId) return;
      lastY = ev.clientY;
      if (Math.abs(lastY - startY) > 8) moved = true;
      if (moved) place();
    };
    var done = function (ev) {
      if (ev.pointerId !== pointerId) return;
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', done);
      document.removeEventListener('pointercancel', done);
      clearInterval(scroller);
      dragging = false;
      row.classList.remove('drag');
      if (to !== from) {
        var order = rows.map(function (r) { return r.dataset.p; });
        flash = 'a:' + order[from];
        order.splice(to, 0, order.splice(from, 1)[0]);
        d.order = order; d.sort = 'custom'; save();
      }
      render();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', done);
    document.addEventListener('pointercancel', done);
  }

  var cancelPress = function () { };
  document.addEventListener('pointerdown', function (e) {
    cancelPress();
    if (view.name !== 'device' || dragging || e.button || !e.target.closest) return;
    var row = e.target.closest('.card.acct');
    if (!row || e.target.closest('button,[data-a]') || accountCards().length < 2) return;
    var x = e.clientX, y = e.clientY, id = e.pointerId;
    if (reorder) { e.preventDefault(); startDrag(row, y, id); return; }
    var t;
    var move = function (ev) { if (ev.pointerId === id && Math.hypot(ev.clientX - x, ev.clientY - y) > 10) cancelPress(); };
    cancelPress = function () {
      clearTimeout(t);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', cancelPress);
      document.removeEventListener('pointercancel', cancelPress);
      window.removeEventListener('scroll', cancelPress);
      cancelPress = function () { };
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', cancelPress);
    document.addEventListener('pointercancel', cancelPress);
    window.addEventListener('scroll', cancelPress);
    t = setTimeout(function () {
      cancelPress();
      if (row.isConnected && !document.querySelector('.overlay')) startDrag(row, y, id);
    }, 450);
  });
  document.addEventListener('touchmove', function (e) { if (dragging && e.cancelable) e.preventDefault(); }, { passive: false });
  document.addEventListener('contextmenu', function (e) { if (e.target.closest && e.target.closest('.card.acct')) e.preventDefault(); });

  function optionsSheet(d) {
    var current = (cache[d.id] && cache[d.id].info.name) || d.name;
    var remote = typeof d.remote === 'string' ? d.remote : d.urls.filter(function (x) { return /^https?:\/\/100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(x); }).pop() || '';
    var o = sheet('<h2>Laptop options</h2>' +
      '<label class="f">Laptop name</label><input type="text" id="o-name" maxlength="60" value="' + esc(current) + '">' +
      '<label class="f">Remote address (Tailscale, for mobile data)</label><input type="url" id="o-url" placeholder="http://100.x.y.z:7788" value="' + esc(remote) + '">' +
      '<div class="line" style="margin-top:14px"><div class="grow"><div class="title">Notifications</div><div class="sub">Alert on success or error</div></div>' +
      '<label class="switch"><input type="checkbox" id="o-notif"' + (notifEnabled() ? ' checked' : '') + ' aria-label="Notifications"><span></span></label></div>' +
      '<button class="btn tonal block" id="o-prof" style="margin-top:14px">' + ic('users') + 'Choose accounts</button>' +
      '<div class="actions"><button class="btn danger" id="o-del">Remove laptop</button><button class="btn primary" id="o-save">Save</button></div><div class="err" id="o-err"></div>');
    o.querySelector('#o-save').onclick = async function () {
      var nf = o.querySelector('#o-notif').checked;
      setNotifEnabled(nf);
      if (nf) ensureNotifPermission();
      var u = o.querySelector('#o-url').value.trim().replace(/\/+$/, '');
      if (u && !/^https?:\/\/.+/.test(u)) { o.querySelector('#o-err').textContent = 'Enter an address starting with http://'; return; }
      if (u !== remote) {
        d.urls = d.urls.filter(function (x) { return x !== remote; });
        if (d.active === remote) d.active = null;
      }
      if (u && d.urls.indexOf(u) < 0) d.urls.push(u);
      d.remote = remote = u;
      save();
      var n = o.querySelector('#o-name').value.trim();
      if (!n) { o.querySelector('#o-err').textContent = 'Enter a name'; return; }
      if (n !== current) {
        try {
          cache[d.id] = await api(d, '/api/settings', 'PUT', { name: n });
          d.name = n; save();
        } catch (e) { o.querySelector('#o-err').textContent = e.message; return; }
      }
      o.remove(); render(); refresh();
    };
    o.querySelector('#o-prof').onclick = function () { o.remove(); profilesSheet(d, false); };
    o.querySelector('#o-del').onclick = function () {
      o.remove();
      confirmSheet('Remove this laptop?', 'Its schedules keep running on the laptop.', 'Remove', function () {
        devices = devices.filter(function (x) { return x.id !== d.id; }); save(); go({ name: 'home' });
      });
    };
  }

  document.addEventListener('click', async function (e) {
    if (sortOpen && !(e.target.closest && e.target.closest('.dd'))) setSortOpen(false);
    var el = e.target.closest('[data-a]');
    if (!el || el.tagName === 'INPUT') return;
    var a = el.dataset.a;
    var d = view.name === 'device' ? dev(view.id) : null;
    try {
      if (a === 'add') pairSheet();
      else if (a === 'update') await installUpdate();
      else if (a === 'check-update') await checkUpdate(true);
      else if (a === 'open') go({ name: 'device', id: el.dataset.id });
      else if (a === 'home') go({ name: 'home' });
      else if (a === 'reload') { toast('Refreshing'); var spin = el.querySelector('.ic'); if (spin) spin.classList.add('spin1'); if (d) online[d.id] = undefined; refresh(); }
      else if (a === 'options') optionsSheet(d);
      else if (a === 'why') toast(cache[d.id].profiles.find(function (x) { return x.dir === el.dataset.p; }).error);
      else if (a === 'send') sendSheet(el.dataset.p);
      else if (a === 'check') {
        var p = el.dataset.p;
        el.disabled = true;
        await api(d, '/api/check', 'POST', { profiles: p === '*' ? 'all' : [p] });
        toast('Checking in Chrome on your laptop'); await refresh(); schedulePoll();
      }
      else if (a === 'ext-reload') {
        el.disabled = true;
        await api(d, '/api/reload', 'POST', {});
        toast('Reloading extensions on your laptop'); await refresh(); schedulePoll();
      }
      else if (a === 'stop' || a === 'stop-all') {
        el.disabled = true;
        cache[d.id] = a === 'stop' ? await api(d, '/api/jobs/' + el.dataset.j + '/stop', 'POST') : await api(d, '/api/stop', 'POST', { source: 'all' });
        toast('Stopped'); render();
      }
      else if (a === 'auto-cont') {
        el.disabled = true;
        cache[d.id] = await api(d, '/api/continues', 'POST', { profile: el.dataset.p });
        toast('Auto-continue scheduled'); render();
      }
      else if (a === 'auto-cont-repeat') {
        el.disabled = true;
        cache[d.id] = await api(d, '/api/continues', 'POST', { profile: el.dataset.p, repeat: true });
        toast('Keep continuing scheduled (checks every 5h)'); render();
      }
      else if (a === 'cont-cancel') {
        el.disabled = true;
        cache[d.id] = await api(d, '/api/continues/' + el.dataset.c, 'DELETE');
        toast('Auto-continue cancelled'); render();
      }
      else if (a === 'cont-del') {
        el.disabled = true;
        cache[d.id] = await api(d, '/api/continues/' + el.dataset.c, 'DELETE');
        render();
      }
      else if (a === 'err-clear') {
        el.disabled = true;
        cache[d.id] = await api(d, '/api/errors', 'DELETE');
        render();
      }
      else if (a === 'dd') setSortOpen(!sortOpen);
      else if (a === 'sort') { d.sort = el.dataset.m; sortOpen = false; save(); render(); }
      else if (a === 'reorder-done') { reorder = false; render(); }
      else if (a === 'sched-new') schedSheet(null);
      else if (a === 'sched-edit') schedSheet(cache[d.id].schedules.find(function (x) { return x.id === el.dataset.s; }));
      else if (a === 'sched-del') {
        confirmSheet('Delete this send time?', 'It will no longer run every day.', 'Delete', async function () {
          try { cache[d.id] = await api(d, '/api/schedules/' + el.dataset.s, 'DELETE'); render(); } catch (err) { toast(err.message); }
        });
      }
    } catch (err) { toast(err.message); refresh(); }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && sortOpen) setSortOpen(false); });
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
    if (fb) { t.removeAttribute('data-fb'); t.src = fb; } else { var g = t.getAttribute('data-g'); if (g) avBad[g] = true; t.remove(); }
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

  window.addEventListener('online', function () { checkUpdate(); });

  loadRequiredUpdate();
  ensureNotifPermission();
  go({ name: 'home' });
  renderGate();
  hideSplash();
  checkUpdate();
})();