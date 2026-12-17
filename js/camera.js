export const ASPECT_RATIOS = {
  '3:4': 3 / 4,
  '9:16': 9 / 16,
  '1:1': 1,
  '16:9': 16 / 9
};

export class CameraController {
  constructor(videoEl) {
    this.video = videoEl;
    this.stream = null;
    this.track = null;
    this.capabilities = {};
    this.facingMode = 'environment';
    this.torchOn = false;
  }

  async start(facingMode = this.facingMode) {
    this.stop();
    this.facingMode = facingMode;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('API de câmera não suportada neste navegador.');
    }

    const constraints = {
      audio: false,
      video: {
        facingMode: { ideal: this.facingMode },
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      }
    };

    this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    this.video.srcObject = this.stream;
    await this.video.play();

    this.track = this.stream.getVideoTracks()[0] || null;
    this.capabilities = this.track && typeof this.track.getCapabilities === 'function'
      ? this.track.getCapabilities()
      : {};

    return this.getHardwareSupport();
  }

  stop() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
    }
    this.stream = null;
    this.track = null;
    this.capabilities = {};
    this.torchOn = false;
  }

  getHardwareSupport() {
    const caps = this.capabilities || {};
    return {
      zoom: caps.zoom ? { min: caps.zoom.min, max: caps.zoom.max, step: caps.zoom.step || 0.1 } : null,
      ev: caps.exposureCompensation
        ? {
            min: caps.exposureCompensation.min,
            max: caps.exposureCompensation.max,
            step: caps.exposureCompensation.step || 0.25
          }
        : null,
      focus: caps.focusDistance
        ? {
            min: caps.focusDistance.min,
            max: caps.focusDistance.max,
            step: caps.focusDistance.step || 0.05
          }
        : null,
      torch: Boolean(caps.torch)
    };
  }

  async applyAdvancedConstraint(constraintObj) {
    if (!this.track || typeof this.track.applyConstraints !== 'function') return false;
    try {
      await this.track.applyConstraints({ advanced: [constraintObj] });
      return true;
    } catch {
      return false;
    }
  }

  async setZoom(value) {
    return this.applyAdvancedConstraint({ zoom: Number(value) });
  }

  async setExposureCompensation(value) {
    return this.applyAdvancedConstraint({ exposureCompensation: Number(value) });
  }

  async setFocusDistance(value) {
    return this.applyAdvancedConstraint({
      focusMode: 'manual',
      focusDistance: Number(value)
    });
  }

  async toggleTorch() {
    if (!this.capabilities.torch) return false;
    this.torchOn = !this.torchOn;
    const ok = await this.applyAdvancedConstraint({ torch: this.torchOn });
    if (!ok) this.torchOn = false;
    return this.torchOn;
  }

  async switchCamera() {
    const next = this.facingMode === 'environment' ? 'user' : 'environment';
    return this.start(next);
  }

  captureFrame({ maxWidth = 1600, quality = 0.92, aspectRatio = '3:4' } = {}) {
    if (!this.video || !this.video.videoWidth || !this.video.videoHeight) {
      return null;
    }

    const srcW = this.video.videoWidth;
    const srcH = this.video.videoHeight;
    const targetRatio = ASPECT_RATIOS[aspectRatio] || (srcW / srcH);
    const currentRatio = srcW / srcH;

    let cropX = 0;
    let cropY = 0;
    let cropW = srcW;
    let cropH = srcH;

    if (currentRatio > targetRatio) {
      cropW = Math.round(srcH * targetRatio);
      cropX = Math.round((srcW - cropW) / 2);
    } else if (currentRatio < targetRatio) {
      cropH = Math.round(srcW / targetRatio);
      cropY = Math.round((srcH - cropH) / 2);
    }

    const scale = cropW > maxWidth ? maxWidth / cropW : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(cropW * scale);
    canvas.height = Math.round(cropH * scale);

    const ctx = canvas.getContext('2d');
    if (this.facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(this.video, cropX, cropY, cropW, cropH, 0, 0, canvas.width, canvas.height);

    return {
      canvas,
      dataUrl: canvas.toDataURL('image/jpeg', quality)
    };
  }
}
