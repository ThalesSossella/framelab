export class CompositionOverlay {
  constructor(canvasEl, videoEl) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.video = videoEl;
    this.gridMode = 'thirds';
    this.showLevel = true;
    this.rollDegrees = 0;
    this.targetPoint = null;
    this.templatePatch = null;
    this.analysisCanvas = document.createElement('canvas');
    this.analysisCanvas.width = 96;
    this.analysisCanvas.height = 96;
    this.analysisCtx = this.analysisCanvas.getContext('2d', { willReadFrequently: true });
    this._rafId = null;

    this._bindOrientation();
    this._bindTapToTrack();
  }

  _bindOrientation() {
    window.addEventListener('deviceorientation', (event) => {
      if (typeof event.gamma === 'number') {
        this.rollDegrees = Math.max(-45, Math.min(45, event.gamma));
      }
    });
  }

  _bindTapToTrack() {
    this.canvas.addEventListener('click', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width;
      const ny = (e.clientY - rect.top) / rect.height;
      this.setTarget(nx, ny);
    });
  }

  setGridMode(mode) {
    this.gridMode = mode;
  }

  toggleLevel() {
    this.showLevel = !this.showLevel;
    return this.showLevel;
  }

  setTarget(nx, ny) {
    this.targetPoint = {
      x: Math.max(0.08, Math.min(0.92, nx)),
      y: Math.max(0.08, Math.min(0.92, ny))
    };
    this.templatePatch = this._samplePatch(this.targetPoint.x, this.targetPoint.y);
  }

  clearTarget() {
    this.targetPoint = null;
    this.templatePatch = null;
  }

  _samplePatch(nx, ny) {
    if (!this.video || this.video.readyState < 2) return null;
    const w = this.analysisCanvas.width;
    const h = this.analysisCanvas.height;
    this.analysisCtx.drawImage(this.video, 0, 0, w, h);

    const cx = Math.round(nx * w);
    const cy = Math.round(ny * h);
    const r = 6;
    if (cx - r < 0 || cy - r < 0 || cx + r >= w || cy + r >= h) return null;

    const img = this.analysisCtx.getImageData(cx - r, cy - r, r * 2, r * 2).data;
    const luma = new Float32Array((r * 2) * (r * 2));
    for (let i = 0, p = 0; i < img.length; i += 4, p++) {
      luma[p] = 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2];
    }
    return { luma, radius: r };
  }

  _updateLocalTracking() {
    if (!this.targetPoint || !this.templatePatch || !this.video || this.video.readyState < 2) return;

    const w = this.analysisCanvas.width;
    const h = this.analysisCanvas.height;
    this.analysisCtx.drawImage(this.video, 0, 0, w, h);
    const full = this.analysisCtx.getImageData(0, 0, w, h).data;

    const r = this.templatePatch.radius;
    const patchSize = r * 2;
    const searchRadius = 10;
    const startX = Math.round(this.targetPoint.x * w);
    const startY = Math.round(this.targetPoint.y * h);

    let bestDist = Infinity;
    let bestX = startX;
    let bestY = startY;

    for (let dy = -searchRadius; dy <= searchRadius; dy += 2) {
      for (let dx = -searchRadius; dx <= searchRadius; dx += 2) {
        const cx = startX + dx;
        const cy = startY + dy;
        if (cx - r < 0 || cy - r < 0 || cx + r >= w || cy + r >= h) continue;

        let sad = 0;
        let idx = 0;
        for (let py = -r; py < r; py++) {
          for (let px = -r; px < r; px++) {
            const offset = ((cy + py) * w + (cx + px)) * 4;
            const luma = 0.299 * full[offset] + 0.587 * full[offset + 1] + 0.114 * full[offset + 2];
            sad += Math.abs(luma - this.templatePatch.luma[idx++]);
          }
        }

        if (sad < bestDist) {
          bestDist = sad;
          bestX = cx;
          bestY = cy;
        }
      }
    }

    const avgError = bestDist / (patchSize * patchSize);
    if (avgError < 42) {
      this.targetPoint.x += (bestX / w - this.targetPoint.x) * 0.45;
      this.targetPoint.y += (bestY / h - this.targetPoint.y) * 0.45;
    }
  }

  start() {
    const render = () => {
      this._resize();
      this._updateLocalTracking();
      this.draw();
      this._rafId = requestAnimationFrame(render);
    };
    this._rafId = requestAnimationFrame(render);
  }

  stop() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._rafId = null;
  }

  _resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  draw() {
    const { width: w, height: h } = this.canvas;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.lineWidth = 1.25;

    if (this.gridMode === 'thirds') {
      for (let i = 1; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo((w * i) / 3, 0);
        ctx.lineTo((w * i) / 3, h);
        ctx.moveTo(0, (h * i) / 3);
        ctx.lineTo(w, (h * i) / 3);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(245, 158, 11, 0.78)';
      [1 / 3, 2 / 3].forEach((gx) => {
        [1 / 3, 2 / 3].forEach((gy) => {
          ctx.beginPath();
          ctx.arc(w * gx, h * gy, 4, 0, Math.PI * 2);
          ctx.fill();
        });
      });
    } else if (this.gridMode === 'golden') {
      const phi = 0.382;
      [phi, 1 - phi].forEach((pos) => {
        ctx.beginPath();
        ctx.moveTo(w * pos, 0);
        ctx.lineTo(w * pos, h);
        ctx.moveTo(0, h * pos);
        ctx.lineTo(w, h * pos);
        ctx.stroke();
      });
    } else if (this.gridMode === 'diagonals') {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w, h);
      ctx.moveTo(w, 0);
      ctx.lineTo(0, h);
      ctx.stroke();
    } else if (this.gridMode === 'center') {
      const cx = w / 2;
      const cy = h / 2;
      ctx.beginPath();
      ctx.moveTo(cx - 28, cy);
      ctx.lineTo(cx + 28, cy);
      ctx.moveTo(cx, cy - 28);
      ctx.lineTo(cx, cy + 28);
      ctx.stroke();
    }

    if (this.showLevel) {
      const cx = w / 2;
      const cy = h / 2;
      const isLevel = Math.abs(this.rollDegrees) < 1.5;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((-this.rollDegrees * Math.PI) / 180);
      ctx.strokeStyle = isLevel ? '#22c55e' : 'rgba(245, 158, 11, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-70, 0);
      ctx.lineTo(-22, 0);
      ctx.moveTo(22, 0);
      ctx.lineTo(70, 0);
      ctx.stroke();
      ctx.restore();
    }

    if (this.targetPoint) {
      const tx = this.targetPoint.x * w;
      const ty = this.targetPoint.y * h;
      const box = 54;
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(tx - box / 2, ty - box / 2, box, box);

      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(tx, ty, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
