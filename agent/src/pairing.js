'use strict';
const os = require('os');
const { macs } = require('./power');

function lanUrls(port, publicUrl) {
  const out = [];
  if (publicUrl) out.push(publicUrl.replace(/\/$/, ''));
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${port}`);
    }
  }
  return [...new Set(out)];
}

function pairingCode(d) {
  const j = JSON.stringify({
    v: 1,
    id: d.deviceId,
    name: d.settings.name,
    token: d.token,
    urls: lanUrls(d.settings.port, d.settings.publicUrl),
    macs: macs()
  });
  return 'AC1.' + Buffer.from(j, 'utf8').toString('base64url');
}

module.exports = { lanUrls, pairingCode };