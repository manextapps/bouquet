"use strict";
// Reads a bouquet from the text after the # and works out where every flower goes.
// The app (LinkCodec.kt and Shape.kt) holds the same rules. Links live forever: never change how version 1 is read or drawn.

const LIMITS = { chars: 4000, note: 240, name: 30, sizeMin: 130, sizeMax: 350 };
const CARDS = ["paper", "clay", "sage"];

function crc24(bytes) {
  let c = -1;
  for (const b of bytes) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xEDB88320 : 0);
  }
  return ~c & 0xFFFFFF;
}

class RangeDecoder {
  constructor(data, pos) {
    this.data = data; this.pos = pos; this.range = 0xFFFFFFFF; this.code = 0;
    for (let i = 0; i < 4; i++) this.code = this.code * 256 + this.next();
  }
  next() { return this.pos < this.data.length ? this.data[this.pos++] : 0; }
  bit(p, i) {
    const bound = (this.range >>> 11) * p[i];
    let b;
    if (this.code < bound) { this.range = bound; p[i] += (2048 - p[i]) >> 4; b = 0; }
    else { this.code -= bound; this.range -= bound; p[i] -= p[i] >> 4; b = 1; }
    while (this.range < 0x1000000) { this.range *= 256; this.code = this.code * 256 + this.next(); }
    return b;
  }
}

const odds = n => new Int32Array(n).fill(1024);

class TextModel {
  constructor(coder) {
    this.coder = coder;
    this.recent = [0, 1, 0x1F600 >> 7, 0x5D0 >> 7];
    this.which = [odds(4), odds(4)];
    this.place = [odds(128), odds(128), odds(128), odds(128), odds(128)];
    this.far = odds(64); this.near = odds(256);
    this.last = 32; this.jumped = 0;
  }
  tree(p, bits, v) {
    let node = 1;
    for (let i = bits - 1; i >= 0; i--) node = node << 1 | this.coder.bit(p, node, v >> i & 1);
    return node - (1 << bits);
  }
  code(cp) {
    const r = this.recent;
    let block = cp >> 7, slot = 0;
    while (slot < 4 && this.coder.bit(this.which[this.jumped], slot, r[slot] === block ? 0 : 1) === 1) slot++;
    if (slot < 4) block = r[slot];
    else { const hi = this.tree(this.far, 6, block >> 8 & 63); block = hi << 8 | this.tree(this.near, 8, block & 255); }
    this.jumped = slot === 0 ? 0 : 1;
    for (let i = Math.min(slot, 3); i > 0; i--) r[i] = r[i - 1];
    r[0] = block;
    const l = this.last;
    const context = block !== 0 ? 4 : l <= 32 ? 0 : l < 128 && "aeiouAEIOU".includes(String.fromCharCode(l)) ? 1
      : (l >= 65 && l <= 90) || (l >= 97 && l <= 122) ? 2 : 3;
    return this.last = block << 7 | this.tree(this.place[context], 7, cp & 127);
  }
}

const tidy = cp => (cp >= 0xD800 && cp <= 0xDFFF) || cp > 0x10FFFF || (cp < 32 && cp !== 10) ? 0xFFFD : cp;

// Returns { bouquet } or { error: "empty" | "damaged" | "newer" }. Never throws.
function readBouquet(hash) {
  const raw = String(hash || "").replace(/^#/, "");
  if (!raw) return { error: "empty" };
  const clean = /^[A-Za-z0-9_-]*/.exec(raw.slice(0, LIMITS.chars + 1))[0];
  if (clean.length < 8 || clean.length > LIMITS.chars) return { error: "damaged" };
  let body;
  try { body = Uint8Array.from(atob(clean.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0)); }
  catch (e) { return { error: "damaged" }; }
  const sum = body[1] << 16 | body[2] << 8 | body[3];
  body[1] = body[2] = body[3] = 0;
  if (sum !== crc24(body)) return { error: "damaged" };
  if (body[0] !== 1) return { error: "newer" };

  let pos = 32;
  const take = bits => {
    let v = 0;
    for (; bits > 0; bits--, pos++) v = v << 1 | ((body[pos >> 3] || 0) >> (7 - (pos & 7)) & 1);
    return v;
  };
  const b = { wrap: take(8), ribbon: take(8), scene: take(8) };
  const look = take(4), count = take(6), to = take(5), text = take(8), from = take(5);
  if (to > LIMITS.name || from > LIMITS.name || text > LIMITS.note) return { error: "damaged" };
  b.stems = [];
  for (let i = 0; i < count; i++) {
    b.stems.push({
      flower: take(8), x: Math.min(take(10), 800) / 2, y: Math.min(take(10), 760) / 2,
      size: Math.max(LIMITS.sizeMin, Math.min(LIMITS.sizeMax, take(9))), turn: take(7) - 64, flip: take(1) === 1,
    });
  }
  if (pos > body.length * 8) return { error: "damaged" };
  if (!Object.hasOwn(WRAPS, b.wrap) || !Object.hasOwn(RIBBONS, b.ribbon) || look >= CARDS.length || b.stems.some(s => !Object.hasOwn(FLOWERS, s.flower))) return { error: "newer" };
  // A scene this page does not know plays as falling petals.
  const model = new TextModel(new RangeDecoder(body, (pos + 7) >> 3));
  const read = n => { let s = ""; while (n-- > 0) s += String.fromCodePoint(tidy(model.code(0))); return s; };
  b.to = read(to); b.text = read(text); b.from = read(from); b.look = CARDS[look];
  return { bouquet: b };
}

const SPACE = { w: 400, h: 380, tieX: 202, tieY: 308 };
const COLS = 8, ROWS = 24, STEPS = 16;

const leanOf = (x, y) => Math.atan2(x - SPACE.tieX, SPACE.tieY - y);
const shadeOf = (i, n) => n < 2 ? 1 : 0.84 + 0.16 * i / (n - 1);

const qx = new Float64Array(STEPS + 1), qy = new Float64Array(STEPS + 1), ql = new Float64Array(STEPS + 1);

// Corner points of the flower's grid. `width` narrows the bloom (a bud) and is only used while the bouquet opens.
function meshOf(s, out, at = 0, width = 1) {
  const f = FLOWERS[s.flower], size = s.size, m = (s.flip ? -1 : 1) * width;
  const lean = leanOf(s.x, s.y), phi = lean + s.turn * Math.PI / 180;
  const c = Math.cos(phi), sn = Math.sin(phi);
  const a0 = (f.stem[0] - f.cx) * size * m, b0 = (f.neck - f.cy) * size;
  const nx = s.x + c * a0 - sn * b0, ny = s.y + sn * a0 + c * b0;
  const tx = SPACE.tieX + 10 * lean, ty = SPACE.tieY;
  const gap = Math.hypot(nx - tx, ny - ty);
  const px = nx - sn * 0.3 * gap, py = ny + c * 0.3 * gap;
  // Out of the tie the stem first goes up through the opening of the paper, then leans over its edge.
  const up = Math.max(-0.5, Math.min(0.5, lean)), arm = Math.min(105, 0.6 * gap);
  const rx = tx + Math.sin(up) * arm, ry = ty - Math.cos(up) * arm;
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS, u = 1 - t;
    qx[i] = u * u * u * nx + 3 * u * u * t * px + 3 * u * t * t * rx + t * t * t * tx;
    qy[i] = u * u * u * ny + 3 * u * u * t * py + 3 * u * t * t * ry + t * t * t * ty;
    if (i) ql[i] = ql[i - 1] + Math.hypot(qx[i] - qx[i - 1], qy[i] - qy[i - 1]);
  }
  const length = Math.max(ql[STEPS], 1e-6), span = f.foot - f.neck;
  const stretch = Math.max(1, length / (span * size));
  const axis = v => f.stem[0] + (f.stem[6] - f.stem[0]) * (v - f.neck) / span;
  const vEnd = f.neck + Math.min(span, length / size);
  const k = Math.min((vEnd - f.neck) / span * 6, 5.999999), ki = Math.floor(k);
  const sway = f.stem[ki] + (f.stem[ki + 1] - f.stem[ki]) * (k - ki) - axis(vEnd);
  let o = at, seg = 1;
  for (let row = 0; row <= ROWS; row++) {
    const v = row / ROWS;
    if (v <= f.neck) {
      const b = (v - f.cy) * size;
      for (let col = 0; col <= COLS; col++) {
        const a = (col * f.aspect / COLS - f.cx) * size * m;
        out[o++] = s.x + c * a - sn * b;
        out[o++] = s.y + sn * a + c * b;
      }
      continue;
    }
    const d = (v - f.neck) * size * stretch;
    while (seg < STEPS && ql[seg] < d) seg++;
    const ex = qx[seg] - qx[seg - 1], ey = qy[seg] - qy[seg - 1], el = Math.max(Math.hypot(ex, ey), 1e-6);
    let x = tx, y;
    if (d <= length) {
      const t = (d - ql[seg - 1]) / el;
      x = qx[seg - 1] + ex * t; y = qy[seg - 1] + ey * t;
    } else y = ty + 22 * (1 - Math.exp(-(d - length) / 22));
    const q = Math.min(d / length, 1), near = Math.max(0, Math.min(1, (ty - y) / 92));
    const pinch = 0.36 + 0.64 * near * near * (3 - 2 * near), mid = axis(v) + sway * q * q;
    for (let col = 0; col <= COLS; col++) {
      const off = (col * f.aspect / COLS - mid) * size * m * pinch;
      out[o++] = x + ey / el * off;
      out[o++] = y - ex / el * off;
    }
  }
  return o;
}
