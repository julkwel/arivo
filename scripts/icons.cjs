// Builds Arivo's icons and splash from assets/logo.png (white glyph on a navy rounded square).
// Run: node scripts/icons.cjs, then npx expo prebuild (or npm run apk) to regenerate the native icons.
const { PNG } = require('pngjs');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'assets/logo.png');
const OUT = path.join(ROOT, 'assets');
const BG = [1, 2, 42]; // #01022A
const src = PNG.sync.read(fs.readFileSync(SRC));
const W = src.width;
// Glyph box measured on the logo (inside the flat navy area), with padding.
const X0 = 216,
  X1 = 993,
  Y0 = 153,
  Y1 = 1073;
const gw = X1 - X0,
  gh = Y1 - Y0;
// Premultiplied RGBA glyph: alpha from the distance to the navy background.
const g = new Float32Array(gw * gh * 4);
const mono = new Float32Array(gw * gh);
for (let y = 0; y < gh; y++)
  for (let x = 0; x < gw; x++) {
    const i = ((y + Y0) * W + x + X0) * 4,
      o = (y * gw + x) * 4;
    const p = [src.data[i], src.data[i + 1], src.data[i + 2]];
    const d = Math.hypot(p[0] - BG[0], p[1] - BG[1], p[2] - BG[2]);
    const a = Math.min(1, Math.max(0, (d - 14) / 50));
    for (let c = 0; c < 3; c++) g[o + c] = Math.max(0, p[c] - BG[c] * (1 - a)); // premultiplied
    g[o + 3] = a;
    const lum = (p[0] + p[1] + p[2]) / 3;
    mono[y * gw + x] = Math.min(1, Math.max(0, (lum - 70) / 130));
  }
// Center and radius of the glyph (farthest visible pixel), so it fits a circle.
let bx0 = gw,
  bx1 = 0,
  by0 = gh,
  by1 = 0;
for (let y = 0; y < gh; y++)
  for (let x = 0; x < gw; x++)
    if (g[(y * gw + x) * 4 + 3] > 0.05) {
      bx0 = Math.min(bx0, x);
      bx1 = Math.max(bx1, x);
      by0 = Math.min(by0, y);
      by1 = Math.max(by1, y);
    }
const cx = (bx0 + bx1) / 2,
  cy = (by0 + by1) / 2;
let R = 0;
for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) if (g[(y * gw + x) * 4 + 3] > 0.05) R = Math.max(R, Math.hypot(x - cx, y - cy));
console.log('glyph box', bx1 - bx0, by1 - by0, 'radius', R.toFixed(1));

function sample(buf, ch, n, x, y, k) {
  // bilinear, premultiplied
  if (x < 0 || y < 0 || x > gw - 1 || y > gh - 1) return 0;
  const x0 = Math.floor(x),
    y0 = Math.floor(y),
    x1 = Math.min(x0 + 1, gw - 1),
    y1 = Math.min(y0 + 1, gh - 1);
  const fx = x - x0,
    fy = y - y0,
    at = (xx, yy) => buf[(yy * gw + xx) * n + k];
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
}
// size px canvas; glyph fits a circle of radius `frac` × size; bg: color array or null (transparent).
function render(size, frac, bg, { monochrome = false } = {}) {
  const out = new PNG({ width: size, height: size });
  const s = R / (frac * size); // source px per output px
  const SS = 4;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let r = 0,
        gg = 0,
        b = 0,
        a = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const u = cx + (x + (sx + 0.5) / SS - size / 2) * s,
            v = cy + (y + (sy + 0.5) / SS - size / 2) * s;
          if (monochrome) {
            const m = sample(mono, 0, 1, u, v, 0);
            r += m * 255;
            gg += m * 255;
            b += m * 255;
            a += m;
          } else {
            r += sample(g, 0, 4, u, v, 0);
            gg += sample(g, 0, 4, u, v, 1);
            b += sample(g, 0, 4, u, v, 2);
            a += sample(g, 0, 4, u, v, 3);
          }
        }
      const n = SS * SS;
      r /= n;
      gg /= n;
      b /= n;
      a /= n;
      const o = (y * size + x) * 4;
      if (bg) {
        out.data[o] = r + bg[0] * (1 - a);
        out.data[o + 1] = gg + bg[1] * (1 - a);
        out.data[o + 2] = b + bg[2] * (1 - a);
        out.data[o + 3] = 255;
      } else if (a > 0) {
        out.data[o] = Math.min(255, r / a);
        out.data[o + 1] = Math.min(255, gg / a);
        out.data[o + 2] = Math.min(255, b / a);
        out.data[o + 3] = Math.round(a * 255);
      }
    }
  return out;
}
const save = (name, png) => {
  fs.writeFileSync(`${OUT}/${name}`, PNG.sync.write(png));
  console.log('wrote', name);
};
// iOS / generic icon: opaque, iOS rounds the corners itself.
save('icon.png', render(1024, 0.4, BG));
// Android adaptive: 108dp canvas, safe zone = circle of 33dp radius (0.3056); 0.26 keeps the same margin as the logo's own square.
save('android-icon-foreground.png', render(1024, 0.26, null));
save('android-icon-monochrome.png', render(1024, 0.26, null, { monochrome: true }));
const bgPng = new PNG({ width: 1024, height: 1024 });
for (let i = 0; i < bgPng.data.length; i += 4) {
  bgPng.data[i] = BG[0];
  bgPng.data[i + 1] = BG[1];
  bgPng.data[i + 2] = BG[2];
  bgPng.data[i + 3] = 255;
}
save('android-icon-background.png', bgPng);
// Splash: same glyph on the navy splash background; Android 12+ masks the icon to a circle, so same margin.
save('splash-icon.png', render(1024, 0.29, null));
save('favicon.png', render(48, 0.4, BG));
// Web app (iPhone PWA, public/ is copied to the web export): home screen icon and manifest icons.
const saveWeb = (name, png) => {
  fs.writeFileSync(path.join(ROOT, 'public', name), PNG.sync.write(png));
  console.log('wrote public/' + name);
};
saveWeb('apple-touch-icon.png', render(180, 0.4, BG));
saveWeb('icon-192.png', render(192, 0.4, BG));
saveWeb('icon-512.png', render(512, 0.4, BG));
