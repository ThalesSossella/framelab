// Testa o estimador de movimento do "alvo travado no cenário" usando o próprio código do index.html
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const m = html.match(/function estimateShift[\s\S]*?\n    }\n\n    function scaleTarget/);
assert.ok(m, 'estimateShift não encontrado no index.html');
const TRACK_R = 9; // mesmo valor do app
const estimateShift = new Function('TRACK_R', m[0].replace(/function scaleTarget$/, '') + '; return estimateShift;')(TRACK_R);

// PRNG determinístico para o teste não ser instável
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const W = 80, H = 107;
const big = (() => {
  const w = W + 40, h = H + 40, g = new Float32Array(w * h);
  for (let k = 0; k < 40; k++) {
    const cx = rnd() * w, cy = rnd() * h, r = 3 + rnd() * 9, a = (rnd() - 0.5) * 200;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] += a * Math.exp(-(((x - cx) ** 2 + (y - cy) ** 2) / (r * r)));
  }
  return g;
})();
const crop = (ox, oy) => {
  const d = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d[y * W + x] = Math.max(0, Math.min(255, 128 + big[(y + 20 + oy) * (W + 40) + (x + 20 + ox)]));
  return { d, w: W, h: H };
};

for (const [sx, sy] of [[0, 0], [3, 0], [-4, 2], [0, -5], [6, 6], [-8, -3], [1, 1]]) {
  test(`câmera anda (${sx},${sy}) → conteúdo anda (${-sx},${-sy})`, () => {
    const r = estimateShift(crop(0, 0), crop(sx, sy));
    assert.ok(r, 'deveria estimar movimento');
    assert.equal(r.dx, -sx + 0); assert.equal(r.dy, -sy + 0);
  });
}
test('parado com ruído → sem movimento', () => {
  const a = crop(0, 0), b = crop(0, 0);
  for (let i = 0; i < b.d.length; i++) b.d[i] = Math.max(0, Math.min(255, b.d[i] + (rnd() - 0.5) * 6));
  assert.deepEqual(estimateShift(a, b), { dx: 0, dy: 0 });
});
test('cena lisa → não rastreia (null)', () => {
  const flat = { d: new Uint8Array(W * H).fill(120), w: W, h: H };
  assert.equal(estimateShift(flat, flat), null);
});
