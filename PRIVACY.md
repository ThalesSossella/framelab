# Política de Privacidade — FrameLab

**Última atualização:** 2026

O **FrameLab** foi projetado com foco em privacidade e processamento local.

## 1. Câmera e Sensores
- O acesso à câmera (`getUserMedia`) e aos sensores de orientação ocorre exclusivamente no navegador para exibição do visor, nivelamento de horizonte e captura local.

## 2. Análise de Cena via Google Gemini
- Quando você aciona **"Analisar IA"**, **"COACH"** ou **"Avaliar Foto com IA"**, um quadro comprimido (JPEG) é enviado via HTTPS para `/api/analyze` na Vercel, que consulta o modelo `Google Gemini (modelo Flash-Lite)`.
- Nenhuma imagem é armazenada em banco de dados ou storage permanente.

## 3. Edição Local
- Presets analógicos, ajustes finos, molduras retrô e carimbo de data são processados 100% localmente no dispositivo via Canvas API.
