// Garante que o app continua instalável, offline e sem dependências externas
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(root + p, 'utf8');
const exists = (p) => existsSync(root + p.replace(/^\//, ''));
const pngSize = (p) => { const b = readFileSync(root + p.replace(/^\//, '')); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

const manifest = JSON.parse(read('manifest.webmanifest'));
const html = read('index.html');
const sw = read('sw.js');
const vercel = JSON.parse(read('vercel.json'));

test('manifest: campos obrigatórios para instalação', () => {
  for (const k of ['name', 'short_name', 'start_url', 'scope', 'display', 'background_color', 'theme_color', 'icons']) assert.ok(manifest[k], `falta ${k}`);
  assert.equal(manifest.display, 'standalone');
});
test('manifest: ícones existem e têm o tamanho declarado', () => {
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192' && i.purpose === 'any'));
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any'));
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));
  for (const i of manifest.icons) {
    assert.ok(exists(i.src), `${i.src} não existe`);
    const [w, h] = pngSize(i.src);
    assert.equal(`${w}x${h}`, i.sizes, `${i.src} tem ${w}x${h}`);
  }
});
test('index.html aponta para o manifest e ícones que existem', () => {
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/);
  for (const m of html.matchAll(/<link rel="(?:icon|apple-touch-icon|preload)"[^>]*href="(\/[^"]+)"/g)) assert.ok(exists(m[1]), `${m[1]} não existe`);
  assert.deepEqual(pngSize('icons/apple-touch-icon.png'), [180, 180]);
});
test('service worker: tudo que ele pré-cacheia existe', () => {
  const list = sw.match(/SHELL_ASSETS = \[([\s\S]*?)\];/)[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1));
  assert.ok(list.length >= 8);
  for (const p of list) assert.ok(p === '/' || exists(p), `${p} está no pré-cache mas não existe`);
});
test('service worker: nunca intercepta /api nem outros domínios', () => {
  assert.match(sw, /url\.origin !== self\.location\.origin\) return/);
  assert.match(sw, /startsWith\('\/api\/'\)\) return/);
});
test('app sem dependências externas (fontes, scripts, CDNs)', () => {
  const urls = [...new Set(html.match(/https?:\/\/[^\s"'<>)]+/g) || [])].filter((u) => !u.startsWith('http://www.w3.org'));
  assert.deepEqual(urls, []);
});
test('fontes e exifr locais com tamanho razoável', () => {
  for (const f of ['fonts/inter-latin-wght-normal.woff2', 'fonts/jetbrains-mono-latin-wght-normal.woff2', 'vendor/exifr.lite.esm.js']) {
    assert.ok(exists(f), f); assert.ok(statSync(root + f).size > 10_000, `${f} parece vazio`);
  }
});
test('vercel.json: CSP restritiva, sem origens externas e sw.js sem cache', () => {
  const all = vercel.headers.flatMap((h) => h.headers.map((x) => ({ source: h.source, ...x })));
  const csp = all.find((h) => h.key === 'Content-Security-Policy').value;
  for (const d of ["default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "connect-src 'self'"]) assert.ok(csp.includes(d), d);
  assert.ok(!/https?:\/\//.test(csp), 'a CSP não deve liberar domínios externos');
  assert.equal(all.find((h) => h.source === '/sw.js' && h.key === 'Cache-Control').value, 'no-cache');
});
test('package.json: script de teste existe', () => {
  assert.equal(JSON.parse(read('package.json')).scripts.test, 'node --test');
});
