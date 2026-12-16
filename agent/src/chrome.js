'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { spawn, execFileSync } = require('child_process');

function dataDir() {
  if (process.env.AUTOCLAUDE_CHROME_DIR) return process.env.AUTOCLAUDE_CHROME_DIR;
  const h = os.homedir();
  if (process.platform === 'darwin') return path.join(h, 'Library', 'Application Support', 'Google', 'Chrome');
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(h, 'AppData', 'Local'), 'Google', 'Chrome', 'User Data');
  return path.join(h, '.config', 'google-chrome');
}

function avatarInfo(base, dir, c) {
  const names = [c.gaia_picture_file_name, 'Google Profile Picture.png'];
  for (const n of names) {
    if (typeof n !== 'string' || !n || n !== path.basename(n)) continue;
    const f = path.join(base, dir, n);
    try {
      const st = fs.statSync(f);
      if (st.isFile() && st.size > 0 && st.size <= 3e6) return { file: f, mtime: Math.floor(st.mtimeMs) };
    } catch (e) { }
  }
  return null;
}

function avatarUrl(c) {
  const u = c.last_downloaded_gaia_picture_url_with_size;
  if (typeof u !== 'string') return '';
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && /(^|\.)googleusercontent\.com$/.test(x.hostname) ? u : '';
  } catch (e) { return ''; }
}

function avatarBuffer(dir) {
  const p = listProfiles().find((x) => x.dir === dir);
  if (!p || !p.pic) return null;
  try { return { data: fs.readFileSync(p.pic.file), mtime: p.pic.mtime }; } catch (e) { return null; }
}

function listProfiles() {
  const base = dataDir();
  const out = [];
  let cache = {};
  try {
    const ls = JSON.parse(fs.readFileSync(path.join(base, 'Local State'), 'utf8'));
    cache = (ls.profile && ls.profile.info_cache) || {};
  } catch (e) { }
  const dirs = new Set(Object.keys(cache));
  try {
    for (const d of fs.readdirSync(base)) if (d === 'Default' || /^Profile \d+$/.test(d)) dirs.add(d);
  } catch (e) { }
  for (const dir of dirs) {
    if (!fs.existsSync(path.join(base, dir))) continue;
    const c = cache[dir] || {};
    out.push({ dir, name: c.name || c.gaia_name || dir, email: c.user_name || '', pic: avatarInfo(base, dir, c), picUrl: avatarUrl(c) });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || a.dir.localeCompare(b.dir));
  return out;
}

function chromeExe() {
  if (process.platform === 'win32') {
    const c = [
      path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe')
    ];
    for (const p of c) if (fs.existsSync(p)) return p;
    try {
      const o = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe', '/ve']).toString();
      const m = o.match(/REG_SZ\s+(.+)/);
      if (m && fs.existsSync(m[1].trim())) return m[1].trim();
    } catch (e) { }
    throw new Error('chrome.exe not found');
  }
  return 'google-chrome';
}

function launch(profileDir, url) {
  let child;
  if (process.platform === 'darwin') {
    child = spawn('open', ['-na', 'Google Chrome', '--args', `--profile-directory=${profileDir}`, '--new-window', url], { stdio: 'ignore', detached: true });
  } else {
    child = spawn(chromeExe(), [`--profile-directory=${profileDir}`, '--new-window', url], { stdio: 'ignore', detached: true });
  }
  child.on('error', () => { });
  child.unref();
}

function online() {
  return new Promise((ok) => {
    const req = https.request('https://claude.ai/', { method: 'HEAD', timeout: 5000 }, (res) => { res.resume(); ok(true); });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => ok(false));
    req.end();
  });
}

module.exports = { listProfiles, launch, online, dataDir, avatarBuffer };