'use strict';
// Runs the real extension/content.js in headless Chromium against fake claude.ai pages and the real agent.
// Needs playwright:  NODE_PATH=$(npm root -g) node test/content-sim.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { chromium } = require('playwright');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acx-'));
process.env.AUTOCLAUDE_HOME = path.join(tmp, 'home');
const chromeDir = path.join(tmp, 'chrome');
fs.mkdirSync(path.join(chromeDir, 'Default'), { recursive: true });
process.env.AUTOCLAUDE_CHROME_DIR = chromeDir;

const chrome = require('../src/chrome');
const launched = [];
chrome.launch = (profile, url) => launched.push({ profile, url });
const { start } = require('../src/index');

const contentJs = fs.readFileSync(path.join(__dirname, '..', '..', 'extension', 'content.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGES = {
  free: `<div id=app><div id=box contenteditable=true role=textbox style="min-height:40px;border:1px solid #888"></div><button aria-label="Send message" id=send disabled>Send</button><div>Free plan</div></div>
<script>
const box=document.getElementById('box'),send=document.getElementById('send');
box.addEventListener('input',()=>{send.disabled=!box.innerText.trim();});
send.addEventListener('click',()=>{window.__sentText=box.innerText;history.pushState({},'','/chat/abc-123');document.body.insertAdjacentHTML('beforeend','<p>Hello! How can I help?</p>');});
</script>`,
  limit: `<div id=app><div id=box contenteditable=true role=textbox style="min-height:40px"></div><div>You've hit your limit. Your limit will reset at 3:00 PM.</div></div>`,
  blockedAfterClick: `<div id=app><div id=box contenteditable=true role=textbox style="min-height:40px"></div><button aria-label="Send message" id=send>Send</button></div>
<script>document.getElementById('send').addEventListener('click',()=>{document.body.insertAdjacentHTML('beforeend','<p>You\\'ve reached your usage limit. It resets in 2 hours 10 minutes.</p>');});</script>`,
  modal: `<div id=app><div id=box contenteditable=true role=textbox style="min-height:40px"></div><button aria-label="Send message" id=send disabled>Send</button></div>
<script>setTimeout(()=>{document.body.insertAdjacentHTML('beforeend','<div role=dialog><h2>Upgrade to keep chatting</h2><p>You hit your 5-hour message limit. It resets at 9:30 PM, or you can upgrade for higher limits.</p></div>');},1500);window.__sentText=undefined;document.getElementById('send').addEventListener('click',()=>{window.__sentText='SENT';});</script>`,
  login: `<form><input type=email name=email placeholder=email><button>Continue</button></form>`
};

(async () => {
  const app = start({ port: 0, noCaffeinate: true });
  await sleep(200);
  const agentPort = app.server.address().port;
  app.data.settings.port = agentPort;
  const H = { Authorization: 'Bearer ' + app.data.token, 'Content-Type': 'application/json' };
  const call = async (p, m = 'GET', b) => (await fetch(`http://127.0.0.1:${agentPort}${p}`, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined })).json();

  let mode = 'free';
  const pageSrv = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    if (p === '/login') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(PAGES.login); }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><title>claude</title><body>' + PAGES[mode]);
  });
  await new Promise((r) => pageSrv.listen(0, '127.0.0.1', r));
  const pagePort = pageSrv.address().port;

  const browser = await chromium.launch();
  const bridge = `
    window.chrome = { runtime: { sendMessage: (msg) => (async () => {
      const o = 'http://127.0.0.1:' + (Number(msg.port) || 7788);
      if (msg.t === 'job') { const r = await fetch(o + '/ext/job?id=' + msg.id); const j = await r.json().catch(() => ({})); return r.ok ? j : { error: j.error === 'cancelled' ? 'cancelled' : 'no-job' }; }
      if (msg.t === 'report') { const r = await fetch(o + '/ext/report', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ id: msg.id, status: msg.status, detail: msg.detail, data: msg.data }) }); const j = await r.json().catch(() => ({})); return { ok: true, cancelled: !!j.cancelled }; }
      return { ok: true };
    })() } };`;

  async function run(label, pageMode, startPath, kind) {
    mode = pageMode;
    launched.length = 0;
    const r = kind === 'check' ? await call('/api/check', 'POST', { profiles: ['Default'] }) : await call('/api/send', 'POST', { profiles: ['Default'], message: 'hi' });
    const id = r.jobs[0];
    for (let i = 0; i < 50 && !launched.length; i++) await sleep(100);
    assert.ok(launched.length, label + ': agent did not launch Chrome');
    assert.ok(launched[0].url.startsWith('https://claude.ai/new#autoclaude=' + id), label + ': launch URL');
    const hash = launched[0].url.slice(launched[0].url.indexOf('#'));
    const ctxPage = await browser.newPage();
    await ctxPage.addInitScript(bridge);
    await ctxPage.addInitScript(contentJs);
    await ctxPage.goto(`http://127.0.0.1:${pagePort}${startPath || '/new'}${hash}`);
    let job;
    for (let i = 0; i < 160; i++) {
      job = (await call('/api/state')).jobs.find((j) => j.id === id);
      if (job && (job.status === 'done' || job.status === 'failed')) break;
      await sleep(250);
    }
    const sentText = await ctxPage.evaluate(() => window.__sentText).catch(() => undefined);
    await ctxPage.close();
    return { job, state: await call('/api/state'), sentText };
  }

  let out = await run('free plan send', 'free');
  assert.strictEqual(out.job.status, 'done', 'free plan: ' + out.job.detail);
  assert.strictEqual(out.sentText, 'hi');
  assert.strictEqual(out.state.profiles[0].status, 'can_send');
  console.log('ok  free plan (no model picker): typed "hi", sent, status can_send');

  await sleep(3200);
  app.data.lastSent = {};
  out = await run('limit banner', 'limit');
  assert.strictEqual(out.job.status, 'failed');
  assert.strictEqual(out.job.detail, 'limit-reached');
  assert.strictEqual(out.state.profiles[0].status, 'cant_send');
  assert.match(out.state.profiles[0].resetText, /3:00/);
  console.log('ok  limit banner before sending: status cant_send, reset ' + out.state.profiles[0].resetText);

  await sleep(3200);
  out = await run('limit after click', 'blockedAfterClick');
  assert.strictEqual(out.job.detail, 'limit-reached');
  assert.strictEqual(out.state.profiles[0].status, 'cant_send');
  console.log('ok  limit shown after clicking send: status cant_send');

  await sleep(3200);
  out = await run('logged out', 'free', '/login');
  assert.strictEqual(out.job.status, 'failed');
  assert.match(out.job.detail, /Not logged in/);
  console.log('ok  logged out: "' + out.job.detail + '"');

  await sleep(3200);
  app.data.lastSent = {};
  app.data.avail = {};
  out = await run('check without popup', 'free', '/new', 'check');
  assert.strictEqual(out.job.status, 'done', 'check: ' + out.job.detail);
  assert.strictEqual(out.sentText, undefined);
  assert.strictEqual(out.state.profiles[0].status, 'can_send');
  assert.strictEqual(out.state.profiles[0].lastSentAt, null);
  console.log('ok  check: no popup within 5s -> can send, nothing sent, 5h timer untouched');

  await sleep(3200);
  out = await run('check with popup', 'modal', '/new', 'check');
  assert.strictEqual(out.job.status, 'failed');
  assert.strictEqual(out.job.detail, 'limit-reached');
  assert.strictEqual(out.sentText, undefined);
  assert.strictEqual(out.state.profiles[0].status, 'cant_send');
  assert.match(out.state.profiles[0].resetText, /9:30/);
  console.log('ok  check: "Upgrade to keep chatting" popup -> can\'t send, reset ' + out.state.profiles[0].resetText);

  await browser.close();
  pageSrv.close();
  app.close();
  console.log('content-sim OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });