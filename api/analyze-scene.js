const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BASE64_LENGTH = 4_500_000;
const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 25;
const ipHits = new Map();

export function checkRateLimit(ip) {
  const now = Date.now();
  const key = String(ip || 'unknown');
  const entry = ipHits.get(key) || { count: 0, resetAt: now + RATE_WINDOW_MS };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + RATE_WINDOW_MS;
  }
  entry.count += 1;
  ipHits.set(key, entry);
  return entry.count <= MAX_REQUESTS_PER_WINDOW;
}

export function validateMagicBytes(base64Data, declaredMime) {
  try {
    const head = Buffer.from(base64Data.slice(0, 32), 'base64');
    if (head.length < 4) return false;

    if (declaredMime === 'image/jpeg') {
      return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    }
    if (declaredMime === 'image/png') {
      return head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    }
    if (declaredMime === 'image/webp') {
      return (
        head.length >= 12 &&
        head.toString('ascii', 0, 4) === 'RIFF' &&
        head.toString('ascii', 8, 12) === 'WEBP'
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function parseDataUrl(imageDataUrl) {
  if (typeof imageDataUrl !== 'string') {
    return { error: 'Campo imageBase64 ausente ou inválido.' };
  }

  const trimmed = imageDataUrl.trim();
  const match = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);

  if (!match) {
    return { error: 'Formato de imagem inválido. Envie um Data URL base64 (JPEG, PNG ou WebP).' };
  }

  const mimeType = match[1].toLowerCase();
  const base64Data = match[2].replace(/\s+/g, '');

  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    return { error: `Tipo de imagem não suportado: ${mimeType}` };
  }

  if (!base64Data || base64Data.length > MAX_BASE64_LENGTH) {
    return { error: 'Imagem muito grande. Reduza a resolução antes de enviar.' };
  }

  if (!validateMagicBytes(base64Data, mimeType)) {
    return { error: 'Assinatura binária da imagem inválida ou corrompida.' };
  }

  return { mimeType, base64Data };
}

export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    score: { type: 'INTEGER', description: 'Nota técnica de 0 a 100 para a composição e luz atual.' },
    sceneType: { type: 'STRING', description: 'Categoria curta da cena (ex: Retrato, Arquitetura, Produto, Rua, Paisagem).' },
    directionHint: { type: 'STRING', description: 'Comando curto de 2 a 4 palavras para mover a câmera (ex: Mova para esquerda, Abaixe o ângulo, Aproxime 1.5x, Pronto para clicar).' },
    composition: { type: 'STRING', description: 'Diagnóstico direto da composição e equilíbrio dos elementos.' },
    exposure: { type: 'STRING', description: 'Avaliação de luz, contraste, realces e sombras.' },
    framing: { type: 'STRING', description: 'Avaliação de ângulo, linhas guia, horizonte e respiro.' },
    actionableTip: { type: 'STRING', description: '1 ação prática imediata antes de apertar o obturador.' },
    suggestedZoom: { type: 'NUMBER', description: 'Zoom recomendado entre 1.0 e 3.0.' },
    suggestedEv: { type: 'NUMBER', description: 'Compensação EV recomendada entre -1.5 e +1.5.' },
    recommendedPreset: {
      type: 'STRING',
      enum: ['natural', 'kodak-portra', 'kodak-gold', 'fujifilm', 'cinestill', 'bw-hp5', 'vintage', 'cinematic']
    }
  },
  required: [
    'score',
    'sceneType',
    'directionHint',
    'composition',
    'exposure',
    'framing',
    'actionableTip',
    'suggestedZoom',
    'suggestedEv',
    'recommendedPreset'
  ]
};

export function normalizeGeminiAnalysis(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned);
  const clamp = (val, min, max, fallback) => {
    const num = Number(val);
    if (Number.isNaN(num)) return fallback;
    return Math.max(min, Math.min(max, num));
  };

  return {
    source: 'gemini',
    score: Math.round(clamp(parsed.score, 0, 100, 78)),
    sceneType: String(parsed.sceneType || 'Cena Geral').slice(0, 50),
    directionHint: String(parsed.directionHint || 'Ajuste o enquadramento').slice(0, 48),
    composition: String(parsed.composition || 'Posicione o assunto principal em um dos pontos de interseção.').slice(0, 260),
    exposure: String(parsed.exposure || 'Equilíbrio de luz adequado para captura.').slice(0, 260),
    framing: String(parsed.framing || 'Mantenha o horizonte nivelado e atenção às bordas.').slice(0, 260),
    actionableTip: String(parsed.actionableTip || 'Dê um leve passo lateral para limpar o fundo.').slice(0, 220),
    suggestedZoom: Number(clamp(parsed.suggestedZoom, 1.0, 3.0, 1.0).toFixed(1)),
    suggestedEv: Number(clamp(parsed.suggestedEv, -1.5, 1.5, 0.0).toFixed(1)),
    recommendedPreset: String(parsed.recommendedPreset || 'kodak-portra').slice(0, 40)
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Método não permitido. Use POST.' });
  }

  const clientIp = req.headers['x-forwarded-for']?.split(',')[0] || req.socket?.remoteAddress || 'unknown';
  if (!checkRateLimit(clientIp)) {
    return res.status(429).json({ error: 'Muitas análises seguidas. Aguarde alguns segundos.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const { imageBase64, gridMode = 'thirds', aspectRatio = '3:4', focusHint = '', clientApiKey = '' } = body;

    const apiKey = (typeof clientApiKey === 'string' && clientApiKey.trim().startsWith('AIza'))
      ? clientApiKey.trim()
      : process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY não configurada no servidor.',
        code: 'MISSING_API_KEY'
      });
    }

    const parsedImage = parseDataUrl(imageBase64);
    if (parsedImage.error) {
      return res.status(400).json({ error: parsedImage.error });
    }

    const systemPrompt = [
      'Você é o AI Composition Coach do aplicativo FrameLab, um diretor de fotografia especialista em composição mobile e estética analógica.',
      'Analise a imagem enviada e responda em português do Brasil de forma objetiva, técnica e prática.',
      'Avalie posição do assunto, linhas guia, espaço negativo, contraste, luz e ângulo.'
    ].join('\n');

    const userPrompt = `Proporção ativa: ${String(aspectRatio).slice(0, 10)}. Grade: ${String(gridMode).slice(0, 20)}.${focusHint ? ` Alvo selecionado pelo usuário: ${String(focusHint).slice(0, 120)}.` : ''} Analise esta cena agora.`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 14000);

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;

    const response = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }]
        },
        contents: [
          {
            role: 'user',
            parts: [
              { text: userPrompt },
              {
                inlineData: {
                  mimeType: parsedImage.mimeType,
                  data: parsedImage.base64Data
                }
              }
            ]
          }
        ],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 600,
          responseMimeType: 'application/json',
          responseSchema: GEMINI_RESPONSE_SCHEMA
        }
      })
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errText = await response.text();
      return res.status(response.status).json({
        error: 'Erro na API do Gemini.',
        details: errText.slice(0, 300)
      });
    }

    const data = await response.json();
    const candidateText = data?.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!candidateText) {
      return res.status(502).json({ error: 'Resposta vazia do modelo Gemini.' });
    }

    const analysis = normalizeGeminiAnalysis(candidateText);
    return res.status(200).json({ ok: true, analysis });
  } catch (err) {
    const isAbort = err && err.name === 'AbortError';
    return res.status(isAbort ? 504 : 500).json({
      error: isAbort ? 'Tempo limite excedido na análise IA.' : 'Falha interna ao analisar imagem.',
      details: err instanceof Error ? err.message : String(err)
    });
  }
}
