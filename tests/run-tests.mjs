import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseDataUrl, validateMagicBytes, normalizeGeminiAnalysis, GEMINI_RESPONSE_SCHEMA } from '../api/analyze-scene.js';
import { ADJUSTMENT_SPECS, FILM_PRESETS, FRAME_STYLES, createDefaultState } from '../js/editor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

test('Arquivos essenciais do PWA e Vercel existem na raiz', () => {
  const required = [
    'index.html',
    'manifest.webmanifest',
    'sw.js',
    'vercel.json',
    'package.json',
    'PRIVACY.md',
    'api/analyze-scene.js',
    'css/styles.css',
    'js/app.js',
    'js/camera.js',
    'js/overlays.js',
    'js/ai-coach.js',
    'js/editor.js'
  ];
  for (const rel of required) {
    assert.equal(fs.existsSync(path.join(rootDir, rel)), true, `Arquivo ausente: ${rel}`);
  }
});

test('validateMagicBytes e parseDataUrl validam cabeçalhos JPEG/PNG reais', () => {
  const validJpegB64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');
  assert.equal(validateMagicBytes(validJpegB64, 'image/jpeg'), true);

  const parsed = parseDataUrl(`data:image/jpeg;base64,${validJpegB64}`);
  assert.equal(parsed.mimeType, 'image/jpeg');

  const fakeJpeg = Buffer.from('not-an-image').toString('base64');
  const rejected = parseDataUrl(`data:image/jpeg;base64,${fakeJpeg}`);
  assert.ok(rejected.error);
});

test('GEMINI_RESPONSE_SCHEMA e normalizeGeminiAnalysis estruturam resposta completa', () => {
  assert.ok(GEMINI_RESPONSE_SCHEMA.properties.directionHint);
  const sample = JSON.stringify({
    score: 120,
    sceneType: 'Retrato',
    directionHint: 'Aproxime 1.3x',
    composition: 'Bom equilíbrio',
    exposure: 'Luz suave',
    framing: 'Horizonte reto',
    actionableTip: 'Clique agora',
    suggestedZoom: 1.3,
    suggestedEv: 0.3,
    recommendedPreset: 'kodak-portra'
  });
  const res = normalizeGeminiAnalysis(sample);
  assert.equal(res.score, 100);
  assert.equal(res.suggestedZoom, 1.3);
  assert.equal(res.recommendedPreset, 'kodak-portra');
});

test('Laboratório Analógico possui 10 ajustes, 8 presets e 5 molduras retrô', () => {
  assert.equal(ADJUSTMENT_SPECS.length, 10);
  assert.equal(Object.keys(createDefaultState()).length, 10);
  assert.equal(Object.keys(FILM_PRESETS).length, 8);
  assert.equal(Object.keys(FRAME_STYLES).length, 5);
});

console.log(`\nTodos os ${passed} testes passaram!`);
