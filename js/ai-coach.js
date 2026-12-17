/**
 * AI Composition Coach:
 * 1. Tenta /api/analyze-scene (Vercel Serverless + Gemini 2.5 Flash com responseSchema)
 * 2. Se estiver em ambiente estático (GitHub Pages/local) e o usuário salvou uma chave no app, consulta Gemini diretamente
 * 3. Fallback automático de Visão Computacional Local (histograma, regra dos terços, contraste e horizonte)
 *    garantindo que a IA nunca fique fora do ar.
 */

export function analyzeLocallyFromCanvas(canvas, { gridMode = 'thirds', targetPoint = null, rollDegrees = 0 } = {}) {
  const sampleW = 96;
  const sampleH = 96;
  const tmp = document.createElement('canvas');
  tmp.width = sampleW;
  tmp.height = sampleH;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, sampleW, sampleH);

  const { data } = ctx.getImageData(0, 0, sampleW, sampleH);
  const totalPixels = sampleW * sampleH;

  let sumLuma = 0;
  let sumSqLuma = 0;
  let clippedHighlights = 0;
  let crushedShadows = 0;
  let warmBalance = 0;

  // Energia visual por quadrantes/terços
  let centerEnergy = 0;
  let thirdsEnergy = 0;

  for (let y = 0; y < sampleH; y++) {
    for (let x = 0; x < sampleW; x++) {
      const idx = (y * sampleW + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;

      sumLuma += luma;
      sumSqLuma += luma * luma;
      warmBalance += r - b;

      if (luma > 242) clippedHighlights++;
      if (luma < 18) crushedShadows++;

      // Gradiente local simples (nitidez/detalhe)
      if (x > 0 && y > 0) {
        const leftIdx = idx - 4;
        const upIdx = idx - sampleW * 4;
        const edge =
          Math.abs(r - data[leftIdx]) +
          Math.abs(g - data[upIdx + 1]);

        const nx = x / sampleW;
        const ny = y / sampleH;
        const nearThirdX = Math.abs(nx - 1 / 3) < 0.09 || Math.abs(nx - 2 / 3) < 0.09;
        const nearThirdY = Math.abs(ny - 1 / 3) < 0.09 || Math.abs(ny - 2 / 3) < 0.09;

        if (nearThirdX && nearThirdY) thirdsEnergy += edge;
        if (Math.abs(nx - 0.5) < 0.12 && Math.abs(ny - 0.5) < 0.12) centerEnergy += edge;
      }
    }
  }

  const meanLuma = sumLuma / totalPixels;
  const stdLuma = Math.sqrt(Math.max(0, sumSqLuma / totalPixels - meanLuma * meanLuma));
  const highlightPct = (clippedHighlights / totalPixels) * 100;
  const shadowPct = (crushedShadows / totalPixels) * 100;
  const avgWarmth = warmBalance / totalPixels;

  let score = 76;
  let exposure = 'Exposição equilibrada com boa leitura entre luzes e sombras.';
  let suggestedEv = 0.0;

  if (highlightPct > 12) {
    score -= 10;
    suggestedEv = -0.6;
    exposure = 'Realces estourados nas áreas claras. Reduza o EV para preservar textura no céu ou pele.';
  } else if (shadowPct > 28 || meanLuma < 65) {
    score -= 9;
    suggestedEv = 0.6;
    exposure = 'Cena subexposta com sombras fechadas. Aumente o EV ou busque luz frontal suave.';
  } else if (stdLuma > 48) {
    score += 6;
    exposure = 'Excelente faixa dinâmica e contraste cinematográfico natural.';
  }

  let composition = 'Distribuição visual limpa. Use os pontos de interseção para destacar o assunto.';
  let directionHint = 'Pronto para clicar';
  let suggestedZoom = 1.0;

  if (Math.abs(rollDegrees) > 2.5) {
    score -= 7;
    directionHint = rollDegrees > 0 ? 'Incline à esquerda' : 'Incline à direita';
    composition = `Horizonte inclinado em ${Math.abs(rollDegrees).toFixed(1)}°. Alinhe a barra central antes do disparo.`;
  } else if (targetPoint) {
    const offX = Math.min(Math.abs(targetPoint.x - 1 / 3), Math.abs(targetPoint.x - 2 / 3));
    const offY = Math.min(Math.abs(targetPoint.y - 1 / 3), Math.abs(targetPoint.y - 2 / 3));
    if (offX < 0.08 && offY < 0.08) {
      score += 9;
      directionHint = 'Alvo na Regra dos Terços';
      composition = 'Assunto posicionado com precisão no ponto de ouro da grade.';
    } else {
      directionHint = targetPoint.x < 0.5 ? 'Desloque para direita' : 'Desloque para esquerda';
      composition = 'Mova levemente o enquadramento para alinhar o alvo travado às linhas dos terços.';
    }
  } else if (thirdsEnergy > centerEnergy * 1.15) {
    score += 7;
    directionHint = 'Ótimo equilíbrio nos terços';
    composition = 'Os pontos de maior detalhe estão bem ancorados nas interseções da grade.';
  } else {
    suggestedZoom = 1.3;
    directionHint = 'Aproxime ou use 1.3x';
    composition = 'Assunto muito centralizado ou distante. Experimente aproximar para limpar as bordas.';
  }

  const framing = gridMode === 'golden'
    ? 'Proporção áurea ativa: guie o olhar pelas linhas internas em direção ao ponto focal.'
    : 'Verifique as margens superiores e laterais para evitar cortes em elementos secundários.';

  let recommendedPreset = 'kodak-portra';
  let sceneType = 'Luz Natural';

  if (meanLuma < 85 && avgWarmth < -8) {
    sceneType = 'Noturna / Urbana';
    recommendedPreset = 'cinestill';
  } else if (stdLuma > 62) {
    sceneType = 'Alto Contraste';
    recommendedPreset = 'bw-hp5';
  } else if (avgWarmth > 16) {
    sceneType = 'Hora Dourada';
    recommendedPreset = 'kodak-gold';
  } else {
    sceneType = 'Retrato / Cotidiano';
    recommendedPreset = 'kodak-portra';
  }

  return {
    source: 'local-vision',
    score: Math.max(45, Math.min(98, Math.round(score))),
    sceneType,
    directionHint,
    composition,
    exposure,
    framing,
    actionableTip: `${directionHint}. Preset sugerido: ${recommendedPreset}.`,
    suggestedZoom,
    suggestedEv,
    recommendedPreset
  };
}

export async function analyzeSceneWithFallback({
  imageDataUrl,
  sourceCanvas,
  gridMode = 'thirds',
  aspectRatio = '3:4',
  focusHint = '',
  targetPoint = null,
  rollDegrees = 0,
  clientApiKey = ''
}) {
  try {
    const res = await fetch('/api/analyze-scene', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: imageDataUrl,
        gridMode,
        aspectRatio,
        focusHint,
        clientApiKey
      })
    });

    if (res.ok) {
      const data = await res.json();
      if (data && data.analysis) {
        return data.analysis;
      }
    }
  } catch {
    // Continua para tentativa direta ou fallback local
  }

  // Se o usuário informou uma chave Gemini nas configurações (ex: rodando no GitHub Pages), chama direto
  if (clientApiKey && clientApiKey.trim().startsWith('AIza')) {
    try {
      const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (match) {
        const directRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(clientApiKey.trim())}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `Analise esta fotografia como diretor de fotografia em português do Brasil. Retorne JSON com: score (0-100), sceneType, directionHint, composition, exposure, framing, actionableTip, suggestedZoom (1.0-3.0), suggestedEv (-1.5 a 1.5), recommendedPreset (natural|kodak-portra|kodak-gold|fujifilm|cinestill|bw-hp5|vintage|cinematic). Grade: ${gridMode}, Proporção: ${aspectRatio}.`
                    },
                    {
                      inlineData: {
                        mimeType: match[1],
                        data: match[2]
                      }
                    }
                  ]
                }
              ],
              generationConfig: {
                temperature: 0.3,
                responseMimeType: 'application/json'
              }
            })
          }
        );

        if (directRes.ok) {
          const payload = await directRes.json();
          const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) {
            const parsed = JSON.parse(text.replace(/^```json|```$/g, '').trim());
            return {
              source: 'gemini-direct',
              score: Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 82))),
              sceneType: parsed.sceneType || 'Cena',
              directionHint: parsed.directionHint || 'Enquadramento ajustado',
              composition: parsed.composition || '',
              exposure: parsed.exposure || '',
              framing: parsed.framing || '',
              actionableTip: parsed.actionableTip || '',
              suggestedZoom: Number(parsed.suggestedZoom) || 1.0,
              suggestedEv: Number(parsed.suggestedEv) || 0.0,
              recommendedPreset: parsed.recommendedPreset || 'kodak-portra'
            };
          }
        }
      }
    } catch {
      // Cai graciosamente para o motor local
    }
  }

  // Fallback local instantâneo (offline / sem API key configurada)
  return analyzeLocallyFromCanvas(sourceCanvas, { gridMode, targetPoint, rollDegrees });
}
