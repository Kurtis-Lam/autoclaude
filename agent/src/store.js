'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const HOME = process.env.AUTOCLAUDE_HOME || path.join(os.homedir(), '.autoclaude');
const FILE = path.join(HOME, 'data.json');

function code(n) {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...crypto.randomBytes(n)].map((x) => a[x % a.length]).join('');
}

function defaults() {
  return {
    deviceId: `AC-${code(4)}-${code(4)}`,
    token: crypto.randomBytes(24).toString('hex'),
    settings: {
      name: os.hostname(),
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      selectModel: false,
      model: 'Haiku',
      effort: 'Low',
      requireEffort: true,
      closeWindow: false,
      graceMinutes: 60,
      defaultMessage: 'hi',
      continueMessage: 'continue',
      publicUrl: '',
      port: 7788
    },
    schedules: [],
    continues: [],
    lastSent: {},
    avail: {},
    lastResult: {},
    fired: {},
    wakeEvents: [],
    errors: [],
    log: []
  };
}

const data = defaults();
let loaded = false;

function load() {
  fs.mkdirSync(HOME, { recursive: true });
  if (fs.existsSync(FILE)) {
    try {
      const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      const d = defaults();
      Object.assign(data, d, j);
      data.settings = Object.assign(d.settings, j.settings || {});
    } catch (e) {
      fs.copyFileSync(FILE, FILE + '.broken-' + Date.now());
    }
  }
  loaded = true;
  save();
  return data;
}

function save() {
  if (!loaded) return;
  fs.mkdirSync(HOME, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

function log(msg) {
  data.log.unshift({ t: Date.now(), msg });
  if (data.log.length > 200) data.log.length = 200;
  if (process.stdout.isTTY) console.log(new Date().toISOString(), msg);
}

function error(where, msg) {
  data.errors = data.errors || [];
  data.errors.unshift({ t: Date.now(), where, msg: String(msg || '').slice(0, 300) });
  if (data.errors.length > 40) data.errors.length = 40;
  log(`ERROR ${where}: ${msg}`);
  save();
}

function rid() { return crypto.randomBytes(6).toString('hex'); }

module.exports = { data, load, save, log, error, rid, HOME, FILE };