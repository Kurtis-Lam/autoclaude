'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BG = [217, 119, 87];
const FG = [250, 249, 245];
const LEN = [1, 0.78, 0.92, 0.74, 1, 0.8, 0.94, 0.72, 0.98, 0.78, 0.9, 0.76];

function rays(tip, width) {
  const out = [];
  for (let i = 0; i < LEN.length; i++) {
    const a = (i * 2 * Math.PI) / LEN.length - Math.PI / 2;
    out.push({ dx: Math.cos(a), dy: Math.sin(a), r0: tip * 0.04, r1: tip * LEN[i] - width / 2, w: width / 2 });
  }
  return out;
}

function inSpark(px, py, cx, cy, rs) {
  const x = px - cx;
  const y = py - cy;
  for (let i = 0; i < rs.length; i++) {
    const r = rs[i];
    let t = x * r.dx + y * r.dy;
    if (t < r.r0) t = r.r0;
    else if (t > r.r1) t = r.r1;
    const ex = x - r.dx * t;
    const ey = y - r.dy * t;
    if (ex * ex + ey * ey <= r.w * r.w) return true;
  }
  return false;
}

function inShape(px, py, size, shape) {
  if (shape === 'full') return true;
  const c = size / 2;
  if (shape === 'circle') return (px - c) * (px - c) + (py - c) * (py - c) <= c * c;
  const rad = size * 0.22;
  const qx = Math.abs(px - c) - (c - rad);
  const qy = Math.abs(py - c) - (c - rad);
  if (qx <= 0 || qy <= 0) return Math.abs(px - c) <= c && Math.abs(py - c) <= c;
  return qx * qx + qy * qy <= rad * rad;
}

function render(o) {
  const size = o.size;
  const shape = o.shape || 'full';
  const withBg = o.background !== false;
  const tip = size * (o.tip || 0.34);
  const rs = rays(tip, tip * 0.2);
  const cx = size / 2;
  const cy = size / 2;
  const N = 3;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sh = 0;
      let sp = 0;
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const px = x + (i + 0.5) / N;
          const py = y + (j + 0.5) / N;
          if (inShape(px, py, size, shape)) sh++;
          if (inSpark(px, py, cx, cy, rs)) sp++;
        }
      }
      const n = N * N;
      const s = sp / n;
      const b = withBg ? sh / n : 0;
      const a = s + b * (1 - s);
      const k = (y * size + x) * 4;
      if (a > 0) {
        for (let c = 0; c < 3; c++) buf[k + c] = Math.round((FG[c] * s + BG[c] * b * (1 - s)) / a);
        buf[k + 3] = Math.round(a * 255);
      }
    }
  }
  return buf;
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(o) {
  const size = o.size;
  const rgba = render(o);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function writeExtension(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const s of [16, 32, 48, 128]) {
    fs.writeFileSync(path.join(dir, `icon-${s}.png`), png({ size: s, shape: 'square', tip: s < 32 ? 0.42 : 0.38 }));
  }
}

function writeAndroid(res) {
  const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const name of Object.keys(dens)) {
    const d = path.join(res, 'mipmap-' + name);
    fs.mkdirSync(d, { recursive: true });
    const k = dens[name];
    fs.writeFileSync(path.join(d, 'ic_launcher.png'), png({ size: Math.round(48 * k), shape: 'square', tip: 0.36 }));
    fs.writeFileSync(path.join(d, 'ic_launcher_round.png'), png({ size: Math.round(48 * k), shape: 'circle', tip: 0.34 }));
    fs.writeFileSync(path.join(d, 'ic_launcher_foreground.png'), png({ size: Math.round(108 * k), background: false, tip: 0.28 }));
  }
}

module.exports = { png, writeExtension, writeAndroid, BG, FG };

if (require.main === module) {
  const target = process.argv[2];
  if (!target) {
    console.error('usage: node make-icons.js <extension-icons-dir>');
    process.exit(1);
  }
  writeExtension(path.resolve(target));
  console.log('Icons written to ' + path.resolve(target));
}