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

function openTarget(t) {
  const { spawn } = require('child_process');
  const c = process.platform === 'darwin' ? ['open', [t]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', t]] : ['xdg-open', [t]];
  try {
    const p = spawn(c[0], c[1], { stdio: 'ignore', detached: true });
    p.on('error', () => {});
    p.unref();
  } catch (e) {}
}

function spawn_detached(cmd, a) {
  try {
    const p = require('child_process').spawn(cmd, a, { stdio: 'ignore', detached: true });
    p.on('error', () => {});
    p.unref();
  } catch (e) {}
}

function help() {
  console.log(`AutoClaude
  autoclaude run                 Run the agent in the foreground (the installer runs this for you)
  autoclaude id                  Show this computer's ID and pairing addresses
  autoclaude qr [--terminal]     Open the pairing QR code as an image (--terminal prints it here instead)
  autoclaude open                Open the pairing page in your browser
  autoclaude status              Show agent status, accounts and schedules
  autoclaude profiles            List detected Chrome profiles
  autoclaude send <dir|all> [m]  Send a message now (dir is e.g. Default or "Profile 1")
  autoclaude check <dir|all>     Test whether each account can still send a message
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
      console.log(`\nDevice ID: ${d.deviceId}   (${d.settings.name})`);
      let QR = null;
      try { QR = require('qrcode'); } catch (e) {}
      if (!QR) {
        console.log('\n(QR library not installed, use the code below)');
      } else if (args.includes('--terminal')) {
        console.log('\n' + await QR.toString(code, { type: 'terminal', small: true, errorCorrectionLevel: 'L' }));
      } else {
        const file = path.join(store.HOME, 'pairing-qr.png');
        fs.mkdirSync(store.HOME, { recursive: true });
        fs.writeFileSync(file, await QR.toBuffer(code, { errorCorrectionLevel: 'L', margin: 4, scale: 12 }), { mode: 0o600 });
        try { fs.chmodSync(file, 0o600); } catch (e) {}
        const cleanup = 'setTimeout(()=>{try{const f=process.argv[1],fs=require("fs");if(Date.now()-fs.statSync(f).mtimeMs>570000)fs.unlinkSync(f)}catch(e){}},600000)';
        spawn_detached(process.execPath, ['-e', cleanup, file]);
        console.log(`\nQR image: ${file}`);
        console.log('It deletes itself in 10 minutes because it contains the pairing token.');
        if (!args.includes('--no-open')) openTarget(file);
      }
      console.log('\nPairing code (paste into the app if you cannot scan):\n' + code + '\n');
      break;
    }
    case 'open': {
      const d = store.load();
      const u = `http://127.0.0.1:${d.settings.port}/pair`;
      openTarget(u);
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
        for (const p of s.profiles) console.log(`  ${p.dir.padEnd(12)} ${p.name.padEnd(20)} ${p.connection}${p.usage ? '  ' + p.usage : ''}`);
        for (const x of s.schedules) console.log(`  schedule ${x.time} ${x.enabled ? 'on ' : 'off'} -> ${x.profiles === 'all' ? 'all' : x.profiles.join(', ')}`);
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
      console.log('Queued ' + r.jobs.length + ' check(s). Nothing is sent.');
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