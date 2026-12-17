export const ADJUSTMENT_SPECS = [
  { key: 'exposure', label: 'Exposição', min: -100, max: 100, default: 0 },
  { key: 'contrast', label: 'Contraste', min: -100, max: 100, default: 0 },
  { key: 'highlights', label: 'Realces', min: -100, max: 100, default: 0 },
  { key: 'shadows', label: 'Sombras', min: -100, max: 100, default: 0 },
  { key: 'saturation', label: 'Saturação', min: -100, max: 100, default: 0 },
  { key: 'temperature', label: 'Temperatura', min: -100, max: 100, default: 0 },
  { key: 'tint', label: 'Matiz', min: -100, max: 100, default: 0 },
  { key: 'fade', label: 'Fade Filme', min: 0, max: 100, default: 0 },
  { key: 'vignette', label: 'Vinheta', min: 0, max: 100, default: 0 },
  { key: 'grain', label: 'Granulação', min: 0, max: 100, default: 0 }
];

export const FILM_PRESETS = {
  natural: {
    name: 'Natural',
    values: {}
  },
  'kodak-portra': {
    name: 'Portra 400',
    values: {
      exposure: 8,
      contrast: -6,
      highlights: -14,
      shadows: 18,
      saturation: -8,
      temperature: 14,
      tint: 6,
      fade: 12,
      vignette: 14,
      grain: 16
    }
  },
  'kodak-gold': {
    name: 'Gold 200',
    values: {
      exposure: 6,
      contrast: 12,
      highlights: -8,
      shadows: 10,
      saturation: 16,
      temperature: 26,
      tint: 4,
      fade: 8,
      vignette: 18,
      grain: 20
    }
  },
  fujifilm: {
    name: 'Superia 400',
    values: {
      exposure: 4,
      contrast: 14,
      highlights: -10,
      shadows: 14,
      saturation: 10,
      temperature: -8,
      tint: 14,
      fade: 10,
      vignette: 15,
      grain: 18
    }
  },
  cinestill: {
    name: 'CineStill 800T',
    values: {
      exposure: 4,
      contrast: 22,
      highlights: 12,
      shadows: 8,
      saturation: 12,
      temperature: -28,
      tint: 10,
      fade: 6,
      vignette: 26,
      grain: 24
    }
  },
  'bw-hp5': {
    name: 'Ilford HP5 B&W',
    values: {
      exposure: 6,
      contrast: 32,
      highlights: -12,
      shadows: 14,
      saturation: -100,
      temperature: 0,
      tint: 0,
      fade: 14,
      vignette: 28,
      grain: 34
    }
  },
  vintage: {
    name: 'Vintage 70s',
    values: {
      exposure: 2,
      contrast: -12,
      highlights: -20,
      shadows: 22,
      saturation: -18,
      temperature: 22,
      tint: 8,
      fade: 26,
      vignette: 30,
      grain: 26
    }
  },
  cinematic: {
    name: 'Cinematic',
    values: {
      exposure: 0,
      contrast: 24,
      highlights: -16,
      shadows: 12,
      saturation: -4,
      temperature: -12,
      tint: 6,
      fade: 8,
      vignette: 32,
      grain: 14
    }
  }
};

export const FRAME_STYLES = {
  none: { name: 'Sem Moldura' },
  classic: { name: 'Galeria Branca' },
  polaroid: { name: 'Polaroid' },
  film35mm: { name: 'Filme 35mm' },
  darkmat: { name: 'Passe-partout' }
};

export function createDefaultState() {
  const state = {};
  for (const spec of ADJUSTMENT_SPECS) {
    state[spec.key] = spec.default;
  }
  return state;
}

export class AnalogEditor {
  constructor(canvasEl) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d', { willReadFrequently: true });
    this.sourceImage = null;
    this.activePreset = 'natural';
    this.frameStyle = 'none';
    this.dateStampEnabled = false;
    this.dateStampText = "'98 12 14";
    this.showOriginal = false;
    this.state = createDefaultState();
  }

  loadFromCanvasOrImage(source) {
    this.sourceImage = source;
    this.render();
  }

  applyPreset(presetKey) {
    const preset = FILM_PRESETS[presetKey] ? presetKey : 'natural';
    this.activePreset = preset;
    this.state = {
      ...createDefaultState(),
      ...FILM_PRESETS[preset].values
    };
    this.render();
    return this.state;
  }

  setAdjustment(key, value) {
    if (Object.prototype.hasOwnProperty.call(this.state, key)) {
      this.state[key] = Number(value);
      this.render();
    }
  }

  setFrameStyle(styleKey) {
    this.frameStyle = FRAME_STYLES[styleKey] ? styleKey : 'none';
    this.render();
  }

  setDateStamp(enabled, text) {
    this.dateStampEnabled = Boolean(enabled);
    if (typeof text === 'string') {
      this.dateStampText = text.slice(0, 16);
    }
    this.render();
  }

  setShowOriginal(flag) {
    this.showOriginal = Boolean(flag);
    this.render();
  }

  reset() {
    this.frameStyle = 'none';
    this.dateStampEnabled = false;
    return this.applyPreset('natural');
  }

  _processPhotoBuffer() {
    const w = this.sourceImage.width;
    const h = this.sourceImage.height;
    const buf = document.createElement('canvas');
    buf.width = w;
    buf.height = h;
    const ctx = buf.getContext('2d', { willReadFrequently: true });

    ctx.drawImage(this.sourceImage, 0, 0, w, h);
    if (this.showOriginal) return buf;

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    const s = this.state;
    const expFactor = Math.pow(2, s.exposure / 65);
    const contrastFactor = (259 * (s.contrast + 255)) / (255 * (259 - s.contrast));
    const satFactor = 1 + s.saturation / 100;
    const tempShift = s.temperature * 0.45;
    const tintShift = s.tint * 0.35;
    const fadeLift = (s.fade / 100) * 34;
    const highlightsAdj = s.highlights * 0.35;
    const shadowsAdj = s.shadows * 0.35;
    const grainAmount = (s.grain / 100) * 28;

    const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

    for (let i = 0; i < data.length; i += 4) {
      let r = data[i] * expFactor;
      let g = data[i + 1] * expFactor;
      let b = data[i + 2] * expFactor;

      r += tempShift;
      b -= tempShift;
      g += tintShift;

      r = contrastFactor * (r - 128) + 128;
      g = contrastFactor * (g - 128) + 128;
      b = contrastFactor * (b - 128) + 128;

      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luma > 140) {
        const weight = (luma - 140) / 115;
        r += highlightsAdj * weight;
        g += highlightsAdj * weight;
        b += highlightsAdj * weight;
      } else if (luma < 115) {
        const weight = (115 - luma) / 115;
        r += shadowsAdj * weight;
        g += shadowsAdj * weight;
        b += shadowsAdj * weight;
      }

      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = gray + (r - gray) * satFactor;
      g = gray + (g - gray) * satFactor;
      b = gray + (b - gray) * satFactor;

      if (fadeLift > 0) {
        r = r * (1 - fadeLift / 255) + fadeLift;
        g = g * (1 - fadeLift / 255) + fadeLift;
        b = b * (1 - fadeLift / 255) + fadeLift;
      }

      if (grainAmount > 0) {
        const noise = (((i * 2654435761) % 100) / 50 - 1) * grainAmount;
        r += noise;
        g += noise;
        b += noise;
      }

      data[i] = clamp(r);
      data[i + 1] = clamp(g);
      data[i + 2] = clamp(b);
    }

    ctx.putImageData(imgData, 0, 0);

    if (s.vignette > 0) {
      const cx = w / 2;
      const cy = h / 2;
      const radius = Math.hypot(cx, cy);
      const grad = ctx.createRadialGradient(cx, cy, radius * 0.38, cx, cy, radius);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(0,0,0,${(s.vignette / 100) * 0.72})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    // Carimbo de Data Retrô estilo anos 90
    if (this.dateStampEnabled && this.dateStampText.trim()) {
      const fontSize = Math.max(18, Math.round(w * 0.034));
      ctx.save();
      ctx.font = `bold ${fontSize}px "Courier New", monospace`;
      ctx.fillStyle = '#ff7a1a';
      ctx.shadowColor = 'rgba(255, 90, 0, 0.85)';
      ctx.shadowBlur = Math.round(fontSize * 0.45);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(this.dateStampText.trim(), w - Math.round(w * 0.045), h - Math.round(h * 0.04));
      ctx.restore();
    }

    return buf;
  }

  render() {
    if (!this.sourceImage) return;
    const photoCanvas = this._processPhotoBuffer();
    const pw = photoCanvas.width;
    const ph = photoCanvas.height;

    if (this.showOriginal || this.frameStyle === 'none') {
      this.canvas.width = pw;
      this.canvas.height = ph;
      this.ctx.drawImage(photoCanvas, 0, 0);
      return;
    }

    const basePad = Math.round(Math.min(pw, ph) * 0.055);
    let padTop = basePad;
    let padSide = basePad;
    let padBottom = basePad;
    let bgColor = '#fafafa';

    if (this.frameStyle === 'polaroid') {
      padBottom = Math.round(basePad * 3.4);
      bgColor = '#f7f5f0';
    } else if (this.frameStyle === 'darkmat') {
      padTop = Math.round(basePad * 1.4);
      padSide = Math.round(basePad * 1.4);
      padBottom = Math.round(basePad * 1.6);
      bgColor = '#111114';
    } else if (this.frameStyle === 'film35mm') {
      padTop = Math.round(basePad * 1.7);
      padBottom = Math.round(basePad * 1.7);
      padSide = Math.round(basePad * 0.5);
      bgColor = '#0c0c0e';
    }

    this.canvas.width = pw + padSide * 2;
    this.canvas.height = ph + padTop + padBottom;

    this.ctx.fillStyle = bgColor;
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.drawImage(photoCanvas, padSide, padTop);

    // Detalhes da película 35mm
    if (this.frameStyle === 'film35mm') {
      const sprocketW = Math.round(padTop * 0.36);
      const sprocketH = Math.round(padTop * 0.52);
      const step = Math.round(sprocketW * 2.1);
      this.ctx.fillStyle = '#fafafa';
      for (let x = padSide + sprocketW; x < this.canvas.width - padSide - sprocketW; x += step) {
        this.ctx.fillRect(x, Math.round((padTop - sprocketH) / 2), sprocketW, sprocketH);
        this.ctx.fillRect(x, ph + padTop + Math.round((padBottom - sprocketH) / 2), sprocketW, sprocketH);
      }
      this.ctx.fillStyle = '#f59e0b';
      this.ctx.font = `bold ${Math.max(11, Math.round(padTop * 0.24))}px monospace`;
      this.ctx.fillText('FRAMELAB 400 • 35MM', padSide + 8, Math.round(padTop * 0.26));
    }
  }

  exportDataUrl(quality = 0.95) {
    return this.canvas.toDataURL('image/jpeg', quality);
  }
}
