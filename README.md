# FRAMELAB v2.3

PWA de câmera inteligente com direção de composição por IA (estilo *Framed*): a IA marca o alvo uma vez, o quadro fica travado no cenário e você só move o celular até a mira central alinhar. Inclui foco manual + Tap-to-Focus, emulação de filmes analógicos e moldura Polaroid com EXIF.

## Deploy na Vercel (via GitHub)
Arquivos a atualizar: `index.html`, `sw.js`, `vercel.json`, `api/analyze.js`.
Depois: commit → push → **Deployments → Redeploy**.

## Variáveis de ambiente (Settings → Environment Variables)
| Variável | Obrigatória | Para quê |
|---|---|---|
| `GEMINI_API_KEY` | sim | chave da API do Gemini |
| `GEMINI_MODEL` | não | trocar o modelo sem mexer no código |
| `ALLOWED_ORIGINS` | não | domínios extras autorizados a chamar `/api/analyze` (ex.: domínio próprio) |
| `RATE_LIMIT_PER_MIN` | não | pedidos por IP por minuto (padrão 20) |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | não | limite de taxa durável entre instâncias (recomendado) |

## Proteção da API (recomendado)
A função já valida origem, tamanho e formato da imagem e aplica limite por IP.
Para blindar de verdade, adicione também uma regra no **Vercel Firewall → Rate Limiting** para `/api/analyze`
(ex.: 30 requisições/minuto por IP) e defina um limite de gasto na sua chave do Gemini (Google AI Studio / Cloud).
