// 生成扩展图标 images/icon.png（128×128，RGBA）
// 设计：渐变圆角底 + 白色日历卡片 + 额度环形进度（绿色）
// 用法：node scripts/make-icon.mjs
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

const SIZE = 128; // 输出尺寸
const SS = 4; // 超采样倍数
const W = SIZE * SS;

/** 画布：RGBA，硬边绘制，最后按 SS×SS 平均降采样得到抗锯齿 */
const buf = new Float64Array(W * W * 4);

function px(x, y, r, g, b, a = 1) {
  if (x < 0 || y < 0 || x >= W || y >= W) return;
  const i = (y * W + x) * 4;
  const ia = 1 - a;
  buf[i] = buf[i] * ia + r * a;
  buf[i + 1] = buf[i + 1] * ia + g * a;
  buf[i + 2] = buf[i + 2] * ia + b * a;
  buf[i + 3] = buf[i + 3] * ia + a;
}

const hex = (h) => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];

/** 圆角矩形（坐标按 128 设计稿，内部乘 SS） */
function roundRect(x, y, w, h, r, color, alpha = 1) {
  const [cr, cg, cb] = hex(color);
  const X = x * SS, Y = y * SS, Wd = w * SS, Ht = h * SS, R = r * SS;
  for (let py = Math.floor(Y); py < Math.ceil(Y + Ht); py++) {
    for (let pxl = Math.floor(X); pxl < Math.ceil(X + Wd); pxl++) {
      const cx = Math.min(Math.max(pxl + 0.5, X + R), X + Wd - R);
      const cy = Math.min(Math.max(py + 0.5, Y + R), Y + Ht - R);
      const dx = pxl + 0.5 - cx;
      const dy = py + 0.5 - cy;
      if (dx * dx + dy * dy <= R * R) px(pxl, py, cr, cg, cb, alpha);
    }
  }
}

/** 环形进度弧：从 12 点方向顺时针扫 sweep 弧度 */
function arc(cx, cy, radius, stroke, sweep, color) {
  const [cr, cg, cb] = hex(color);
  const CX = cx * SS, CY = cy * SS, R = radius * SS, S = stroke * SS;
  const start = -Math.PI / 2;
  for (let py = Math.floor(CY - R - S); py < Math.ceil(CY + R + S); py++) {
    for (let pxl = Math.floor(CX - R - S); pxl < Math.ceil(CX + R + S); pxl++) {
      const dx = pxl + 0.5 - CX;
      const dy = py + 0.5 - CY;
      const d = Math.hypot(dx, dy);
      if (Math.abs(d - R) > S / 2) continue;
      let ang = Math.atan2(dy, dx) - start;
      while (ang < 0) ang += Math.PI * 2;
      if (ang <= sweep) px(pxl, py, cr, cg, cb, 1);
    }
  }
}

// ── 背景：对角渐变圆角方块 ────────────────────────────────────────────────
const c1 = hex('#4F46E5'); // 靛蓝
const c2 = hex('#0EA5E9'); // 天蓝
const R = 28;
for (let py = 0; py < W; py++) {
  for (let pxl = 0; pxl < W; pxl++) {
    const t = (pxl / W + py / W) / 2;
    const cx = Math.min(Math.max(pxl + 0.5, R * SS), W - R * SS);
    const cy = Math.min(Math.max(py + 0.5, R * SS), W - R * SS);
    const dx = pxl + 0.5 - cx;
    const dy = py + 0.5 - cy;
    if (dx * dx + dy * dy > (R * SS) ** 2) continue;
    px(
      pxl,
      py,
      c1[0] + (c2[0] - c1[0]) * t,
      c1[1] + (c2[1] - c1[1]) * t,
      c1[2] + (c2[2] - c1[2]) * t,
      1
    );
  }
}

// ── 日历卡片 ─────────────────────────────────────────────────────────────
roundRect(22, 28, 84, 80, 13, '#FFFFFF');
// 顶部标题条
roundRect(22, 28, 84, 21, 13, '#312E81');
roundRect(22, 41, 84, 8, 0, '#312E81');
// 装订环
roundRect(41, 19, 8, 18, 4, '#FFFFFF');
roundRect(79, 19, 8, 18, 4, '#FFFFFF');

// ── 额度环形进度 ─────────────────────────────────────────────────────────
arc(64, 76, 20, 12, Math.PI * 2, '#E2E8F0'); // 轨道
arc(64, 76, 20, 12, Math.PI * 2 * 0.65, '#22C55E'); // 已用额度 65%

// ── 降采样 ───────────────────────────────────────────────────────────────
const out = Buffer.alloc(SIZE * SIZE * 4);
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const i = ((y * SS + sy) * W + (x * SS + sx)) * 4;
        r += buf[i]; g += buf[i + 1]; b += buf[i + 2]; a += buf[i + 3];
      }
    }
    const n = SS * SS;
    const o = (y * SIZE + x) * 4;
    out[o] = Math.round(r / n);
    out[o + 1] = Math.round(g / n);
    out[o + 2] = Math.round(b / n);
    out[o + 3] = Math.round((a / n) * 255);
  }
}

// ── PNG 编码 ─────────────────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(b) {
  let c = -1;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0; // filter: none
  out.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const dest = path.join('images', 'icon.png');
fs.writeFileSync(dest, png);
console.log(`wrote ${dest} (${SIZE}×${SIZE}, ${png.length} bytes)`);
