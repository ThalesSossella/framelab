// Vercel Serverless Function — FrameLab AI (Google Gemini)
// Rota: POST /api/analyze   |  Variável de ambiente: GEMINI_API_KEY

// Modelo principal (pode ser trocado na Vercel com a variável GEMINI_MODEL, sem mexer no código).
// Se o principal não existir mais, tenta o próximo da lista.
const MODELS = [process.env.GEMINI_MODEL, 'gemini-3.5-flash-lite', 'gemini-3.8-flash'].filter(Boolean);
const FILMS = ['original', 'portra400', 'gold200', 'superia400', 'cinestill800t', 'velvia', 'hp5'];

export const config = { maxDuration: 30 };

const COACH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    subject: { type: 'STRING' },
    direction: { type: 'STRING' },
    alignmentScore: { type: 'INTEGER' },
    recommendedZoom: { type: 'NUMBER' },
    targetBox: {
      type: 'OBJECT',
      properties: {
        ymin: { type: 'INTEGER' }, xmin: { type: 'INTEGER' },
        ymax: { type: 'INTEGER' }, xmax: { type: 'INTEGER' }
      },
      required: ['ymin', 'xmin', 'ymax', 'xmax']
    }
  },
  required: ['subject', 'direction', 'alignmentScore', 'recommendedZoom', 'targetBox']
};

const EVAL_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    score: { type: 'INTEGER' },
    summary: { type: 'STRING' },
    strengths: { type: 'ARRAY', items: { type: 'STRING' } },
    improvements: { type: 'ARRAY', items: { type: 'STRING' } },
    recommendedFilm: { type: 'STRING', enum: FILMS },
    suggestedAdjustments: {
      type: 'OBJECT',
      properties: {
        exposure: { type: 'INTEGER' }, contrast: { type: 'INTEGER' },
        saturation: { type: 'INTEGER' }, warmth: { type: 'INTEGER' },
        vignette: { type: 'INTEGER' }, grain: { type: 'INTEGER' }
      }
    }
  },
  required: ['title', 'score', 'summary', 'strengths', 'improvements', 'recommendedFilm', 'suggestedAdjustments']
};

function coachPrompt({ userBox, aspectRatio, currentZoom }) {
  return `Você é um diretor de fotografia ajudando alguém a enquadrar uma foto em tempo real.
Analise a imagem (frame do visor da câmera) e responda em português do Brasil.
- subject: nome curto do assunto principal (1-2 palavras).
- targetBox: o melhor enquadramento ideal, em coordenadas normalizadas 0-1000 (ymin, xmin, ymax, xmax), seguindo regra dos terços e respeitando a proporção ${aspectRatio || '3:4'}.
- alignmentScore: 0-100 de quão bem o enquadramento ATUAL já está.
- direction: UMA instrução curta e acionável (máx. 70 caracteres), ex.: "Mova para a esquerda e aproxime".
- recommendedZoom: zoom ideal entre 0.8 e 4.0 (zoom atual: ${currentZoom || 1}).
${userBox ? `O usuário já definiu manualmente este quadro: ${JSON.stringify(userBox)}. Avalie o alinhamento do assunto com ele e mantenha o targetBox igual a esse quadro.` : ''}`;
}

const EVAL_PROMPT = `Você é um crítico de fotografia experiente. Avalie esta foto em português do Brasil, de forma construtiva.
- title: título curto e criativo (máx. 4 palavras).
- score: 0-100.
- summary: 1-2 frases.
- strengths: 2-3 pontos fortes curtos.
- improvements: 2-3 melhorias curtas e práticas.
- recommendedFilm: um de ${FILMS.join(', ')} que combine com a cena.
- suggestedAdjustments: inteiros — exposure (-50..50), contrast (-50..50), saturation (-100..60), warmth (-40..40), vignette (0..80), grain (0..50).`;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: 'GEMINI_API_KEY não configurada na Vercel',
      missingKey: true
    });
  }

  try {
    let body = req.body;
    if (typeof body === 'string') body = JSON.parse(body);
    const { mode, image } = body || {};

    if (!['coach', 'evaluate'].includes(mode)) {
      return res.status(400).json({ error: 'Modo inválido' });
    }
    const match = /^data:(image\/[a-zA-Z+.-]+);base64,(.+)$/.exec(image || '');
    if (!match) {
      return res.status(400).json({ error: 'Imagem inválida' });
    }

    const prompt = mode === 'coach' ? coachPrompt(body) : EVAL_PROMPT;
    const schema = mode === 'coach' ? COACH_SCHEMA : EVAL_SCHEMA;

    const payload = JSON.stringify({
      contents: [{
        role: 'user',
        parts: [
          { text: prompt },
          { inline_data: { mime_type: match[1], data: match[2] } }
        ]
      }],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: 'application/json',
        responseSchema: schema
      }
    });

    let raw = '';
    let lastError = 'Erro desconhecido do Gemini';
    let ok = false;
    for (const model of MODELS) {
      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: payload
        }
      );
      raw = await upstream.text();
      if (upstream.ok) { ok = true; break; }

      try { lastError = JSON.parse(raw).error?.message || lastError; } catch {}
      console.error(`Gemini ${model} falhou:`, upstream.status, raw.slice(0, 500));
      // modelo removido/indisponível → tenta o próximo; outros erros (chave, cota) param aqui
      if (![404, 400].includes(upstream.status) && !/no longer available|not found/i.test(lastError)) break;
    }
    if (!ok) {
      return res.status(502).json({ error: lastError.slice(0, 160) });
    }

    const text = JSON.parse(raw)?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    const data = JSON.parse(text.replace(/```json|```/g, '').trim());

    if (mode === 'coach') {
      const b = data.targetBox || {};
      const clamp = (v) => Math.max(0, Math.min(1000, Math.round(Number(v) || 0)));
      let box = { ymin: clamp(b.ymin), xmin: clamp(b.xmin), ymax: clamp(b.ymax), xmax: clamp(b.xmax) };
      if (box.ymax - box.ymin < 50 || box.xmax - box.xmin < 50) {
        box = { ymin: 220, xmin: 200, ymax: 760, xmax: 800 };
      }
      data.targetBox = box;
    } else if (!FILMS.includes(data.recommendedFilm)) {
      data.recommendedFilm = 'portra400';
    }

    return res.status(200).json(data);
  } catch (err) {
    console.error('analyze error:', err);
    return res.status(500).json({ error: 'Falha ao processar a análise de IA' });
  }
}
