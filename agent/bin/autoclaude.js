#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const store = require('../src/store');
const chrome = require('../src/chrome');
const { pairingCode, lanUrls } = require('../src/pairing');

const [cmd, ...args] = process.argv.slice(2);

async function local(path, method, body) {
  const d = store.load();
  const r = await fetch(`http://127.0.0.1:${d.settings.port}${path}`, {
    method,
    headers: { Authorization: 'Bearer ' + d.token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}

function help() {
  console.log(`AutoClaude
  autoclaude run                 Run the agent in the foreground (the installer runs this for you)
  autoclaude id                  Show this computer's ID and pairing addresses
  autoclaude qr                  Show the pairing QR code in the terminal
  autoclaude open                Open the pairing page in your browser
  autoclaude status              Show agent status, accounts and schedules
  autoclaude profiles            List detected Chrome profiles
  autoclaude send <dir|all> [m]  Send a message now (dir is e.g. Default or "Profile 1")
  autoclaude check <dir|all>     Test whether each account can still send a message
  autoclaude stop                Stop every task that is queued or running
  autoclaude wake                Show the scheduled wake-ups (macOS)
  autoclaude wake-setup          One-time: allow AutoClaude to schedule Mac wake-ups (asks for your password)
  autoclaude wake-clear          Cancel every wake-up AutoClaude scheduled`);
}

(async () => {
  switch (cmd) {
    case 'run':
      require('../src/index').start();
      break;
    case 'id': {
      const d = store.load();
      console.log(`ID:   ${d.deviceId}\nName: ${d.settings.name}\nURLs: ${lanUrls(d.settings.port, d.settings.publicUrl).join('  ') || '(none found)'}`);
      break;
    }
    case 'qr': {
      const d = store.load();
      const code = pairingCode(d);
      console.log(`\nDevice ID: ${d.deviceId}   (${d.settings.name})\n`);
      try { console.log(await require('qrcode').toString(code, { type: 'terminal', small: true })); }
      catch (e) { console.log('(QR library not installed, use the code below)'); }
      console.log('Pairing code (paste into the app if you cannot scan):\n' + code + '\n');
      break;
    }
    case 'open': {
      const d = store.load();
      const u = `http://127.0.0.1:${d.settings.port}/pair`;
      const { spawn } = require('child_process');
      const c = process.platform === 'darwin' ? ['open', [u]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', u]] : ['xdg-open', [u]];
      spawn(c[0], c[1], { stdio: 'ignore', detached: true }).unref();
      console.log(u);
      break;
    }
    case 'profiles':
      for (const p of chrome.listProfiles()) console.log(`${p.dir.padEnd(12)} ${p.name}${p.email ? '  <' + p.email + '>' : ''}`);
      break;
    case 'status': {
      try {
        const s = await local('/api/state', 'GET');
        console.log(`Agent running: ${s.info.name} (${s.info.id}) tz=${s.tz}`);
        for (const p of s.profiles) console.log(`  ${p.dir.padEnd(12)} ${p.name.padEnd(20)} ${p.status}${p.lastSentAt ? '  last sent ' + new Date(p.lastSentAt).toLocaleString() : ''}`);
        for (const x of s.schedules) console.log(`  schedule ${x.time} ${x.enabled ? 'on ' : 'off'} -> ${x.profiles === 'all' ? 'all' : x.profiles.join(', ')}: ${x.message}`);
      } catch (e) { console.log('Agent is not running (' + e.message + ')'); process.exitCode = 1; }
      break;
    }
    case 'send': {
      if (!args[0]) return help();
      const r = await local('/api/send', 'POST', { profiles: args[0] === 'all' ? 'all' : [args[0]], message: args.slice(1).join(' ') || undefined });
      console.log('Queued ' + r.jobs.length + ' send job(s). Check: autoclaude status');
      break;
    }
    case 'check': {
      if (!args[0]) return help();
      const r = await local('/api/check', 'POST', { profiles: args[0] === 'all' ? 'all' : [args[0]] });
      console.log('Queued ' + r.jobs.length + ' check(s). Each one sends the default message.');
      break;
    }
    case 'stop': {
      const r = await local('/api/stop', 'POST');
      console.log('Stopped ' + r.stopped + ' task(s).');
      break;
    }
    case 'wake': {
      const s = await local('/api/state', 'GET');
      const w = s.power;
      if (!w.supported) return console.log(w.detail);
      console.log(`Wake for scheduled sends: ${w.enabled ? 'on' : 'off'}${w.ok === false ? '  (' + w.detail + ')' : ''}`);
      for (const t of w.events) console.log('  ' + new Date(t).toLocaleString());
      break;
    }
    case 'wake-setup': {
      const f = path.join(store.HOME, 'wake-setup.sh');
      if (!fs.existsSync(f)) throw new Error('wake-setup.sh not found. Run the installer again.');
      const r = require('child_process').spawnSync('bash', [f], { stdio: 'inherit' });
      process.exitCode = r.status || 0;
      break;
    }
    case 'wake-clear': {
      store.load();
      const n = await new (require('../src/power').Waker)({ store }).clearAll();
      console.log('Cancelled ' + n + ' wake-up(s).');
      break;
    }
    default:
      help();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });