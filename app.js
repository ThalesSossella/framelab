import { CameraController, RATIO_MAP, clamp } from './js/camera.js';
import { CompositionOverlay } from './js/overlays.js';
import {
  AICompositionCoach,
  analyzeFrameLocally,
  computeFrameSignature,
  extractPatchTemplate,
  trackPatchTemplate
} from './js/ai-coach.js';
import {
  ADJUSTMENT_IDS,
  FILM_PRESETS,
  computeExportWidth,
  renderEditedPhoto
} from './js/editor.js';

(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const video = $('camera-video');
  const canvas = $('photo-canvas');
  const fileInput = $('file-input');

  const camera = new CameraController(video);
  const overlay = new CompositionOverlay({
    gridOverlay: $('guide-overlay'),
    target: $('coach-target'),
    aim: $('coach-aim'),
    recommendedZone: $('coach-recommended-zone'),
    levelBar: $('coach-level'),
    vectorSvg: $('coach-vector-svg'),
    vectorLine: $('coach-vector-line'),
    directionPill: $('coach-direction-pill'),
    focusRing: $('coach-focus-ring')
  });
  const coach = new AICompositionCoach();

  const state = {
    source: null,
    ratio: '3:4',
    preset: 'original',
    frame: 'none',
    showDate: false,
    mode: 'camera',
    renderQueued: false,
    toastTimer: null,

    // Coach & tracking state
    coachInteractionMode: null, // null | 'subject' | 'frame'
    trackingTimer: null,
    autoScanTimer: null,
    freshnessTimer: null,
    trackingActive: false,
    targetTemplate: null,
    targetPoint: null,
    desiredPoint: null,
    recommendedBox: null,
    customRect: null,
    pointerStart: null,
    pointerMoved: false,
    roll: null,
    pitch: null,
    analysisCanvas: document.createElement('canvas')
  };

  const analysisCtx = state.analysisCanvas.getContext('2d', { willReadFrequently: true });

  function showToast(message) {
    const toast = $('toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
  }

  function setStatus(text, active = false) {
    $('status-label').textContent = text;
    $('status-dot').classList.toggle('active', active);
  }

  function updateNetworkIndicator() {
    const badge = $('network-badge');
    if (!badge) return;
    const online = navigator.onLine;
    badge.textContent = online ? 'ONLINE' : 'OFFLINE';
    badge.classList.toggle('offline', !online);
  }

  function setHasPhoto(hasPhoto) {
    $('export-button').disabled = !hasPhoto;
    $('download-direct-button').disabled = !hasPhoto;
    $('reset-button').disabled = !hasPhoto;
    $('edit-tab').disabled = !hasPhoto;
    $('retake-button').hidden = !hasPhoto;

    if (hasPhoto) {
      $('empty-state').hidden = true;
      canvas.hidden = false;
    }
  }

  function currentValues() {
    const values = {};
    ADJUSTMENT_IDS.forEach((id) => {
      values[id] = Number($(id).value);
    });
    return values;
  }

  function updateSliderOutput(input) {
    const output = document.querySelector(`output[for="${input.id}"]`);
    if (output) output.value = input.value;
    const min = Number(input.min);
    const max = Number(input.max);
    const val = Number(input.value);
    const percent = max > min ? ((val - min) / (max - min)) * 100 : 0;
    input.style.background = `linear-gradient(to right, #d6b982 0%, #d6b982 ${percent}%, #36393d ${percent}%, #36393d 100%)`;
  }

  function setValues(values) {
    ADJUSTMENT_IDS.forEach((id) => {
      if (values[id] !== undefined && $(id)) {
        $(id).value = values[id];
      }
      if ($(id)) updateSliderOutput($(id));
    });
    queueRender();
  }

  function selectPreset(name) {
    const preset = FILM_PRESETS[name] ? name : 'original';
    state.preset = preset;
    document.querySelectorAll('.preset-card').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.preset === preset);
    });
    setValues(FILM_PRESETS[preset].values);
  }

  function setRatio(ratio) {
    if (!RATIO_MAP[ratio]) return;
    state.ratio = ratio;
    $('ratio-label').textContent = ratio;
    document.querySelectorAll('.ratio-option').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.ratio === ratio);
    });
    const [w, h] = ratio.split(':').map(Number);
    $('preview-shell').style.aspectRatio = `${w}/${h}`;
    if (state.source) queueRender();
  }

  function setFrame(frame) {
    state.frame = frame;
    document.querySelectorAll('.frame-option').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.frame === frame);
    });
    if (state.source) queueRender();
  }

  function setMode(mode) {
    state.mode = mode;
    document.querySelectorAll('.mode-tab').forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    if (mode === 'camera' && !camera.stream) {
      startCamera();
      return;
    }

    if (mode === 'edit') {
      if (!state.source) {
        showToast('Capture ou importe uma foto primeiro.');
        return;
      }
      $('editor-panel').scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function updateFreshnessBadge() {
    const badge = $('coach-freshness');
    if (!badge) return;
    const info = coach.getFreshnessState();
    badge.textContent = info.label;
    badge.dataset.status = info.status;
  }

  function setCoachToolsEnabled(enabled) {
    ['mark-subject-button', 'draw-frame-button', 'clear-target-button', 'zoom-slider', 'auto-coach-toggle'].forEach((id) => {
      if ($(id)) $(id).disabled = !enabled;
    });
    document.querySelectorAll('[data-zoom]').forEach((btn) => {
      btn.disabled = !enabled;
    });
  }

  function showCoach(enabled) {
    $('coach-card').hidden = !enabled;
    $('coach-overlay').hidden = !enabled;
    if (!enabled) {
      stopAllCoachLoops();
      state.coachInteractionMode = null;
      $('coach-overlay').classList.remove('selecting-subject', 'drawing-frame');
    }
  }

  function stopAllCoachLoops() {
    state.trackingActive = false;
    if (state.trackingTimer) clearTimeout(state.trackingTimer);
    if (state.autoScanTimer) clearTimeout(state.autoScanTimer);
    if (state.freshnessTimer) clearInterval(state.freshnessTimer);
    state.trackingTimer = null;
    state.autoScanTimer = null;
    state.freshnessTimer = null;
  }

  function captureAnalysisFrame() {
    if (!camera.stream || !video.videoWidth || video.readyState < 2) return null;
    const width = 480;
    const aspect = RATIO_MAP[state.ratio] || 3 / 4;
    const height = clamp(Math.round(width / aspect), 270, 720);
    state.analysisCanvas.width = width;
    state.analysisCanvas.height = height;
    const ok = camera.drawViewportFrame(analysisCtx, width, height, state.ratio);
    if (!ok) return null;
    return analysisCtx.getImageData(0, 0, width, height);
  }

  function updateAlignmentState() {
    if (!state.targetPoint || !state.desiredPoint) {
      $('capture-button').classList.remove('ready');
      return;
    }
    const dist = Math.hypot(
      state.desiredPoint.x - state.targetPoint.x,
      state.desiredPoint.y - state.targetPoint.y
    );
    const aligned = dist < 0.075;
    $('capture-button').classList.toggle('ready', aligned && overlay.levelled);
  }

  function startLocalTrackingLoop() {
    if (state.trackingTimer) clearTimeout(state.trackingTimer);
    state.trackingActive = true;

    const step = () => {
      if (!state.trackingActive || !camera.stream || video.readyState < 2) return;
      if (state.targetTemplate) {
        const frameData = captureAnalysisFrame();
        if (frameData) {
          const tracked = trackPatchTemplate(frameData, state.targetTemplate);
          if (tracked?.point) {
            state.targetPoint = tracked.point;
            if (state.customRect) {
              state.customRect.x = clamp(tracked.point.x - state.customRect.w / 2, 0, 1 - state.customRect.w);
              state.customRect.y = clamp(tracked.point.y - state.customRect.h / 2, 0, 1 - state.customRect.h);
            }
            overlay.setTargets({
              subjectPoint: state.targetPoint,
              desiredPoint: state.desiredPoint,
              recommendedBox: state.recommendedBox,
              customRect: state.customRect,
              subjectLabel: coach.lastAnalysis?.subject || 'ASSUNTO'
            });
            updateAlignmentState();
          } else {
            // Lost visual lock; keep last known target or ask user to re-scan
            state.targetTemplate = null;
            $('coach-message').textContent =
              'Assunto saiu do quadro ou mudou rápido. Reenquadre ou toque em “Analisar cena”.';
          }
        }
      }
      state.trackingTimer = setTimeout(step, 140);
    };

    state.trackingTimer = setTimeout(step, 140);
  }

  function scheduleAutoCoachLoop() {
    if (state.autoScanTimer) clearTimeout(state.autoScanTimer);
    if (!coach.autoEnabled || !camera.stream) return;

    state.autoScanTimer = setTimeout(async () => {
      if (!coach.autoEnabled || !camera.stream) return;
      await runSceneAnalysis({ force: false, silent: true });
      scheduleAutoCoachLoop();
    }, 4500);
  }

  function renderAnalysisToUI(analysis, frameData) {
    $('coach-message').textContent = analysis.recommendation;
    $('ai-insight').hidden = false;
    $('ai-subject').textContent = analysis.subject || 'Cena geral';

    const confPct = Math.round((analysis.confidence ?? 0.5) * 100);
    $('ai-confidence').textContent = analysis.isFallback
      ? 'Análise local'
      : `Confiança ${confPct}%`;

    $('ai-composition').textContent = analysis.composition || '—';
    $('ai-framing').textContent = analysis.framing || '—';
    $('ai-exposure').textContent = analysis.exposure || '—';
    $('ai-angle').textContent = analysis.angle || '—';
    $('ai-lens').textContent = analysis.lens || '—';
    $('ai-distractions').textContent = analysis.distractions || '—';

    // Actionable quick chips (e.g., recommended aspect ratio)
    const chipsEl = $('ai-chips');
    chipsEl.replaceChildren();

    if (analysis.ratio && RATIO_MAP[analysis.ratio] && analysis.ratio !== state.ratio) {
      const ratioBtn = document.createElement('button');
      ratioBtn.type = 'button';
      ratioBtn.className = 'ai-chip action-chip';
      ratioBtn.textContent = `Aplicar proporção ${analysis.ratio}`;
      ratioBtn.addEventListener('click', () => {
        setRatio(analysis.ratio);
        showToast(`Proporção alterada para ${analysis.ratio}.`);
      });
      chipsEl.appendChild(ratioBtn);
    } else if (analysis.ratio) {
      const ratioTag = document.createElement('span');
      ratioTag.className = 'ai-chip';
      ratioTag.textContent = `Proporção ${analysis.ratio}`;
      chipsEl.appendChild(ratioTag);
    }

    if (analysis.movement) {
      const moveTag = document.createElement('span');
      moveTag.className = 'ai-chip';
      moveTag.textContent = analysis.movement;
      chipsEl.appendChild(moveTag);
    }

    // Update overlay targets
    state.customRect = null;
    state.recommendedBox = analysis.recommendedBox || null;

    if (analysis.subjectPosition) {
      state.targetPoint = {
        x: clamp(analysis.subjectPosition.x, 0.05, 0.95),
        y: clamp(analysis.subjectPosition.y, 0.05, 0.95)
      };
      state.desiredPoint = analysis.desiredPosition
        ? {
            x: clamp(analysis.desiredPosition.x, 0.1, 0.9),
            y: clamp(analysis.desiredPosition.y, 0.1, 0.9)
          }
        : {
            x: state.targetPoint.x < 0.5 ? 0.333 : 0.667,
            y: state.targetPoint.y < 0.5 ? 0.333 : 0.667
          };

      if (frameData) {
        state.targetTemplate = extractPatchTemplate(frameData, state.targetPoint);
      }
      startLocalTrackingLoop();
    } else {
      // Honest handling when no distinct subject is present
      state.targetPoint = null;
      state.desiredPoint = null;
      state.targetTemplate = null;
      $('capture-button').classList.remove('ready');
    }

    if (overlay.gridMode === 'off') {
      overlay.setGridMode('thirds');
      $('guide-button').setAttribute('aria-pressed', 'true');
    }

    overlay.setTargets({
      subjectPoint: state.targetPoint,
      desiredPoint: state.desiredPoint,
      recommendedBox: state.recommendedBox,
      customRect: null,
      subjectLabel: analysis.subject
    });

    updateAlignmentState();
    updateFreshnessBadge();
  }

  async function runSceneAnalysis({ force = true, silent = false } = {}) {
    if (!camera.stream || !video.videoWidth) {
      if (!silent) showToast('Abra a câmera antes de analisar a cena.');
      return;
    }

    const frameData = captureAnalysisFrame();
    if (!frameData) {
      if (!silent) showToast('Aguarde a câmera estabilizar e tente novamente.');
      return;
    }

    const signature = computeFrameSignature(frameData);
    const scanButton = $('scan-button');

    if (force) {
      scanButton.disabled = true;
      scanButton.innerHTML = '<span class="spin-glyph">◌</span> Analisando…';
    }

    try {
      const base64Jpeg = state.analysisCanvas.toDataURL('image/jpeg', 0.78).split(',')[1];
      const { skipped, analysis } = await coach.requestAnalysis({
        base64Jpeg,
        signature,
        force,
        context: {
          ratio: state.ratio,
          facing: camera.facing,
          roll: state.roll
        }
      });

      if (!skipped && analysis) {
        renderAnalysisToUI(analysis, frameData);
        if (!silent) showToast('Análise fotográfica atualizada.');
      } else {
        updateFreshnessBadge();
      }
    } catch (error) {
      console.warn('Usando análise local como contingência:', error?.message || error);
      const fallback = analyzeFrameLocally(frameData);
      fallback.recommendation = `${error?.message || 'IA indisponível.'} ${fallback.recommendation}`;
      coach.lastAnalysis = fallback;
      coach.lastResultAt = Date.now();
      renderAnalysisToUI(fallback, frameData);
      if (!silent) {
        showToast(
          navigator.onLine
            ? 'IA indisponível no momento; análise local ativada.'
            : 'Sem internet; operando com análise visual local.'
        );
      }
    } finally {
      if (force) {
        scanButton.disabled = false;
        scanButton.innerHTML = '<span>✳</span> Analisar cena';
      }
    }
  }

  function configureHardwareControls(caps) {
    // 1. Zoom slider & badge
    const zoomSlider = $('zoom-slider');
    zoomSlider.min = caps.zoom.min;
    zoomSlider.max = caps.zoom.max;
    zoomSlider.step = caps.zoom.step || 0.1;
    zoomSlider.value = camera.zoom;
    $('zoom-value').textContent = `${camera.zoom.toFixed(1).replace('.', ',')}×`;
    $('zoom-mode-badge').textContent = caps.zoom.hardware ? 'SENSOR / ÓPTICO' : 'DIGITAL (RECORTE)';

    document.querySelectorAll('[data-zoom]').forEach((btn) => {
      const z = Number(btn.dataset.zoom);
      btn.hidden = z > caps.zoom.max + 0.05;
      btn.classList.toggle('active', Math.abs(z - camera.zoom) < 0.08);
    });

    // 2. Exposure Compensation (EV) — real hardware only
    const evSlider = $('ev-slider');
    const evBadge = $('ev-mode-badge');
    if (caps.exposure.supported) {
      evSlider.disabled = false;
      evSlider.min = caps.exposure.min;
      evSlider.max = caps.exposure.max;
      evSlider.step = caps.exposure.step || 0.1;
      evSlider.value = camera.exposureCompensation;
      $('ev-value').textContent = `${camera.exposureCompensation >= 0 ? '+' : ''}${camera.exposureCompensation.toFixed(1)} EV`;
      evBadge.textContent = 'HARDWARE EV';
    } else {
      evSlider.disabled = true;
      evSlider.value = 0;
      $('ev-value').textContent = 'N/D';
      evBadge.textContent = 'NÃO SUPORTADO';
    }

    // 3. Torch button
    const torchBtn = $('torch-button');
    torchBtn.disabled = !caps.torch.supported;
    torchBtn.setAttribute('aria-pressed', 'false');
    torchBtn.title = caps.torch.supported
      ? 'Alternar lanterna / luz contínua'
      : 'Lanterna indisponível nesta câmera';

    // 4. Multi-lens rear camera selector (Android Chrome)
    const lensSelect = $('lens-select');
    const rearDevices = camera.devices.filter((d) => !/front|frontal|user/i.test(d.label));
    if (camera.facing === 'environment' && rearDevices.length > 1) {
      lensSelect.hidden = false;
      lensSelect.replaceChildren();
      rearDevices.forEach((dev, idx) => {
        const opt = document.createElement('option');
        opt.value = dev.deviceId;
        opt.textContent = dev.label ? dev.label.replace(/\s*\(.*?\)/g, '').slice(0, 24) : `Lente ${idx + 1}`;
        opt.selected = dev.deviceId === camera.getVideoTrack()?.getSettings?.()?.deviceId;
        lensSelect.appendChild(opt);
      });
    } else {
      lensSelect.hidden = true;
    }
  }

  async function startCamera(options = {}) {
    try {
      const caps = await camera.start(options);
      canvas.hidden = true;
      $('empty-state').hidden = true;
      $('capture-button').disabled = false;
      $('flip-button').disabled = false;
      $('retake-button').hidden = true;

      setStatus(
        camera.facing === 'user' ? 'CÂMERA FRONTAL ATIVA' : 'CÂMERA TRASEIRA ATIVA',
        true
      );

      showCoach(true);
      setCoachToolsEnabled(true);
      configureHardwareControls(caps);

      overlay.setGridMode(overlay.gridMode || 'thirds');
      $('guide-button').setAttribute('aria-pressed', String(overlay.gridMode !== 'off'));

      if (state.freshnessTimer) clearInterval(state.freshnessTimer);
      state.freshnessTimer = setInterval(updateFreshnessBadge, 1000);
      updateFreshnessBadge();

      if (coach.autoEnabled) {
        scheduleAutoCoachLoop();
      }
    } catch (error) {
      console.error('Erro ao iniciar câmera:', error);
      setStatus('CÂMERA INDISPONÍVEL', false);
      const msg =
        error?.name === 'NotAllowedError'
          ? 'Permissão da câmera negada. Libere o acesso nas configurações do Chrome e tente novamente.'
          : error?.name === 'NotFoundError'
            ? 'Nenhuma câmera encontrada neste dispositivo.'
            : error?.message || 'Não foi possível abrir a câmera. Você pode importar uma foto.';
      showToast(msg);
    }
  }

  function stopCamera() {
    camera.stop();
    stopAllCoachLoops();
    showCoach(false);
    $('capture-button').disabled = true;
    $('capture-button').classList.remove('ready');
    $('flip-button').disabled = true;
    $('torch-button').disabled = true;
    $('torch-button').setAttribute('aria-pressed', 'false');
  }

  async function flipCamera() {
    $('flip-button').disabled = true;
    coach.reset();
    clearCoachTarget();
    try {
      const caps = await camera.flip();
      setStatus(
        camera.facing === 'user' ? 'CÂMERA FRONTAL ATIVA' : 'CÂMERA TRASEIRA ATIVA',
        true
      );
      configureHardwareControls(caps);
      if (coach.autoEnabled) scheduleAutoCoachLoop();
    } catch (error) {
      console.error(error);
      showToast('Não foi possível alternar a câmera.');
    } finally {
      $('flip-button').disabled = false;
    }
  }

  function capturePhoto() {
    if (!camera.stream || !video.videoWidth) return;
    const capturedCanvas = camera.captureFullResolution(state.ratio);
    if (!capturedCanvas) return;
    stopCamera();
    loadImageSource(capturedCanvas, 'captura-camera');
    setStatus('FOTO CAPTURADA', true);
    showToast('Foto capturada. Ajuste o visual ou salve em alta resolução.');
  }

  function loadImageSource(image, label = 'foto') {
    stopCamera();
    state.source = image;
    clearCoachTarget();
    setHasPhoto(true);
    setStatus('MODO EDIÇÃO', true);
    selectPreset('original');
    queueRender();
    if (label !== 'captura-camera') {
      showToast('Foto importada. Pronta para editar.');
    }
  }

  function importFile(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Selecione um arquivo de imagem válido (JPEG, PNG ou WebP).');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      loadImageSource(img, file.name);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showToast('Não foi possível ler esta imagem.');
    };
    img.src = url;
  }

  function queueRender() {
    if (!state.source || state.renderQueued) return;
    state.renderQueued = true;
    requestAnimationFrame(() => {
      state.renderQueued = false;
      renderEditedPhoto({
        targetCanvas: canvas,
        source: state.source,
        ratio: state.ratio,
        frame: state.frame,
        values: currentValues(),
        showDate: state.showDate,
        targetWidth: 1080
      });
    });
  }

  async function buildExportBlob() {
    const fullWidth = computeExportWidth(state.source);
    const exportCanvas = document.createElement('canvas');
    renderEditedPhoto({
      targetCanvas: exportCanvas,
      source: state.source,
      ratio: state.ratio,
      frame: state.frame,
      values: currentValues(),
      showDate: state.showDate,
      targetWidth: fullWidth
    });

    const blob = await new Promise((resolve) => exportCanvas.toBlob(resolve, 'image/jpeg', 0.95));
    if (!blob) throw new Error('Falha ao codificar JPEG em alta resolução.');
    return { blob, width: exportCanvas.width, height: exportCanvas.height };
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function exportPhoto({ forceDownload = false } = {}) {
    if (!state.source) return;
    const btn = forceDownload ? $('download-direct-button') : $('export-button');
    btn.disabled = true;

    try {
      const { blob, width, height } = await buildExportBlob();
      const filename = `framelab-${Date.now()}.jpg`;
      const file = new File([blob], filename, { type: 'image/jpeg' });

      if (!forceDownload && navigator.canShare?.({ files: [file] }) && navigator.share) {
        await navigator.share({
          files: [file],
          title: 'Fotografia — FrameLab'
        });
        showToast(`Compartilhada (${width}×${height}px).`);
      } else {
        triggerBlobDownload(blob, filename);
        showToast(`Salva em alta resolução (${width}×${height}px).`);
      }
    } catch (error) {
      if (error?.name !== 'AbortError') {
        console.error(error);
        showToast('Não foi possível exportar a fotografia.');
      }
    } finally {
      btn.disabled = false;
    }
  }

  function resetPhoto() {
    stopCamera();
    state.source = null;
    coach.reset();
    clearCoachTarget();
    canvas.hidden = true;
    $('empty-state').hidden = false;
    $('reset-button').disabled = true;
    $('export-button').disabled = true;
    $('download-direct-button').disabled = true;
    $('edit-tab').disabled = true;
    $('retake-button').hidden = true;
    setStatus('PRONTO PARA CRIAR', false);
    selectPreset('original');
    setFrame('none');
    state.showDate = false;
    $('date-toggle').checked = false;
    showToast('Área de trabalho limpa.');
  }

  function activateSelectionMode(mode) {
    state.coachInteractionMode = mode;
    const overlayEl = $('coach-overlay');
    overlayEl.classList.toggle('selecting-subject', mode === 'subject');
    overlayEl.classList.toggle('drawing-frame', mode === 'frame');
    if (mode === 'subject') {
      $('coach-message').textContent = 'Toque diretamente sobre o assunto principal na imagem.';
    } else if (mode === 'frame') {
      $('coach-message').textContent = 'Arraste sobre a imagem para definir a área de enquadramento.';
    }
  }

  function clearCoachTarget() {
    state.targetPoint = null;
    state.desiredPoint = null;
    state.targetTemplate = null;
    state.recommendedBox = null;
    state.customRect = null;
    overlay.clear();
    $('capture-button').classList.remove('ready');
    $('coach-message').textContent =
      'Guia limpa. Toque em “Analisar cena” ou marque o assunto manualmente.';
  }

  function normalizedPointer(event) {
    const rect = $('preview-shell').getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1),
      y: clamp((event.clientY - rect.top) / Math.max(1, rect.height), 0, 1)
    };
  }

  async function onViewfinderPointerDown(event) {
    if (!camera.stream) return;
    const pt = normalizedPointer(event);
    state.pointerStart = pt;
    state.pointerMoved = false;

    if (state.coachInteractionMode === 'subject') {
      event.preventDefault();
      const frameData = captureAnalysisFrame();
      if (!frameData) return;

      state.targetPoint = pt;
      state.customRect = null;
      state.recommendedBox = null;
      state.desiredPoint = {
        x: pt.x < 0.5 ? 0.333 : 0.667,
        y: pt.y < 0.5 ? 0.333 : 0.667
      };
      state.targetTemplate = extractPatchTemplate(frameData, pt);
      overlay.setTargets({
        subjectPoint: state.targetPoint,
        desiredPoint: state.desiredPoint,
        subjectLabel: 'ASSUNTO MANUAL'
      });
      activateSelectionMode(null);
      startLocalTrackingLoop();
      updateAlignmentState();
      showToast('Assunto travado para acompanhamento local.');
      return;
    }

    if (state.coachInteractionMode === 'frame') {
      event.preventDefault();
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {}
      overlay.setTargets({
        subjectPoint: pt,
        customRect: { x: pt.x, y: pt.y, w: 0.02, h: 0.02 },
        subjectLabel: 'QUADRO'
      });
    }
  }

  function onViewfinderPointerMove(event) {
    if (state.coachInteractionMode !== 'frame' || !state.pointerStart) return;
    event.preventDefault();
    state.pointerMoved = true;
    const cur = normalizedPointer(event);
    const x = Math.min(cur.x, state.pointerStart.x);
    const y = Math.min(cur.y, state.pointerStart.y);
    const w = Math.max(0.04, Math.abs(cur.x - state.pointerStart.x));
    const h = Math.max(0.04, Math.abs(cur.y - state.pointerStart.y));

    overlay.setTargets({
      subjectPoint: { x: x + w / 2, y: y + h / 2 },
      customRect: { x, y, w, h },
      subjectLabel: 'QUADRO'
    });
  }

  async function onViewfinderPointerUp(event) {
    if (!camera.stream) return;

    if (state.coachInteractionMode === 'frame' && state.pointerStart) {
      event.preventDefault();
      const end = normalizedPointer(event);
      const start = state.pointerStart;
      const x = Math.min(start.x, end.x);
      const y = Math.min(start.y, end.y);
      const w = Math.max(0.08, Math.abs(end.x - start.x));
      const h = Math.max(0.08, Math.abs(end.y - start.y));
      const center = { x: x + w / 2, y: y + h / 2 };

      const frameData = captureAnalysisFrame();
      state.targetPoint = center;
      state.customRect = { x, y, w, h };
      state.desiredPoint = {
        x: center.x < 0.5 ? 0.333 : 0.667,
        y: center.y < 0.5 ? 0.333 : 0.667
      };
      state.targetTemplate = frameData ? extractPatchTemplate(frameData, center) : null;
      state.pointerStart = null;
      activateSelectionMode(null);

      overlay.setTargets({
        subjectPoint: center,
        desiredPoint: state.desiredPoint,
        customRect: state.customRect,
        subjectLabel: 'QUADRO'
      });
      startLocalTrackingLoop();
      updateAlignmentState();
      showToast('Área de enquadramento personalizada definida.');
      return;
    }

    // Tap-to-focus when not in subject/frame selection mode
    if (!state.coachInteractionMode && state.pointerStart && !state.pointerMoved) {
      const pt = normalizedPointer(event);
      overlay.showFocusReticle(pt);
      await camera.focusAt(pt);
    }
    state.pointerStart = null;
  }

  function handleDeviceOrientation(event) {
    const roll = typeof event.gamma === 'number' ? event.gamma : null;
    // On portrait mobile, beta ~ 90deg means vertical phone; compute tilt relative to 90deg
    const pitch = typeof event.beta === 'number' ? Number((event.beta - 90).toFixed(1)) : null;
    if (roll !== null) {
      state.roll = roll;
      state.pitch = pitch;
      overlay.updateOrientation({ roll, pitch });

      const pitchText =
        pitch === null
          ? ''
          : Math.abs(pitch) < 6
            ? ' · vertical'
            : pitch > 0
              ? ` · inclinado ${Math.abs(pitch).toFixed(0)}° p/ cima`
              : ` · inclinado ${Math.abs(pitch).toFixed(0)}° p/ baixo`;

      $('horizon-readout').textContent = `${Math.abs(roll).toFixed(1)}°${pitchText}`;
      updateAlignmentState();
    }
  }

  // Event Bindings
  $('start-camera-empty').addEventListener('click', () => startCamera());
  $('retake-button').addEventListener('click', () => startCamera());
  $('capture-button').addEventListener('click', capturePhoto);
  $('flip-button').addEventListener('click', flipCamera);

  $('torch-button').addEventListener('click', async () => {
    try {
      const active = await camera.toggleTorch();
      $('torch-button').setAttribute('aria-pressed', String(active));
      showToast(active ? 'Lanterna ativada.' : 'Lanterna desligada.');
    } catch {
      showToast('Não foi possível acionar a lanterna neste aparelho.');
    }
  });

  $('lens-select').addEventListener('change', (event) => {
    startCamera({ deviceId: event.target.value });
  });

  $('upload-button').addEventListener('click', () => fileInput.click());
  $('upload-empty').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (event) => {
    importFile(event.target.files?.[0]);
    event.target.value = '';
  });

  $('reset-button').addEventListener('click', resetPhoto);
  $('export-button').addEventListener('click', () => exportPhoto({ forceDownload: false }));
  $('download-direct-button').addEventListener('click', () => exportPhoto({ forceDownload: true }));

  $('guide-button').addEventListener('click', () => {
    const mode = overlay.cycleGridMode();
    const labels = { thirds: 'Terços', golden: 'Áurea', diagonal: 'Diagonal', off: 'Grade' };
    $('guide-label').textContent = labels[mode] || 'Grade';
    $('guide-button').setAttribute('aria-pressed', String(mode !== 'off'));
  });

  $('scan-button').addEventListener('click', () => runSceneAnalysis({ force: true, silent: false }));

  $('auto-coach-toggle').addEventListener('change', (event) => {
    coach.autoEnabled = event.target.checked;
    if (coach.autoEnabled) {
      showToast('AI Composition Coach automático ativado.');
      runSceneAnalysis({ force: true, silent: true }).then(() => scheduleAutoCoachLoop());
    } else {
      if (state.autoScanTimer) clearTimeout(state.autoScanTimer);
      showToast('Modo automático pausado.');
    }
  });

  $('mark-subject-button').addEventListener('click', () => activateSelectionMode('subject'));
  $('draw-frame-button').addEventListener('click', () => activateSelectionMode('frame'));
  $('clear-target-button').addEventListener('click', clearCoachTarget);

  $('zoom-slider').addEventListener('input', async (event) => {
    const z = await camera.setZoom(event.target.value, state.targetPoint || { x: 0.5, y: 0.5 });
    $('zoom-value').textContent = `${z.toFixed(1).replace('.', ',')}×`;
    document.querySelectorAll('[data-zoom]').forEach((btn) => {
      btn.classList.toggle('active', Math.abs(Number(btn.dataset.zoom) - z) < 0.08);
    });
  });

  document.querySelectorAll('[data-zoom]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const z = await camera.setZoom(btn.dataset.zoom, state.targetPoint || { x: 0.5, y: 0.5 });
      $('zoom-slider').value = z;
      $('zoom-value').textContent = `${z.toFixed(1).replace('.', ',')}×`;
      document.querySelectorAll('[data-zoom]').forEach((b) => {
        b.classList.toggle('active', Math.abs(Number(b.dataset.zoom) - z) < 0.08);
      });
    });
  });

  $('ev-slider').addEventListener('input', async (event) => {
    const applied = await camera.setExposureCompensation(event.target.value);
    if (applied !== null) {
      $('ev-value').textContent = `${applied >= 0 ? '+' : ''}${applied.toFixed(1)} EV`;
    }
  });

  const previewShell = $('preview-shell');
  previewShell.addEventListener('pointerdown', onViewfinderPointerDown);
  previewShell.addEventListener('pointermove', onViewfinderPointerMove);
  previewShell.addEventListener('pointerup', onViewfinderPointerUp);
  previewShell.addEventListener('pointercancel', () => {
    state.pointerStart = null;
  });

  window.addEventListener('deviceorientation', handleDeviceOrientation, true);
  window.addEventListener('online', updateNetworkIndicator);
  window.addEventListener('offline', updateNetworkIndicator);

  document.querySelectorAll('.mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  document.querySelectorAll('.ratio-option').forEach((btn) => {
    btn.addEventListener('click', () => setRatio(btn.dataset.ratio));
  });

  document.querySelectorAll('.preset-card').forEach((btn) => {
    btn.addEventListener('click', () => selectPreset(btn.dataset.preset));
  });

  document.querySelectorAll('.frame-option').forEach((btn) => {
    btn.addEventListener('click', () => setFrame(btn.dataset.frame));
  });

  ADJUSTMENT_IDS.forEach((id) => {
    const el = $(id);
    if (el) {
      el.addEventListener('input', (event) => {
        updateSliderOutput(event.target);
        queueRender();
      });
    }
  });

  $('reset-adjustments').addEventListener('click', () => selectPreset('original'));
  $('date-toggle').addEventListener('change', (event) => {
    state.showDate = event.target.checked;
    queueRender();
  });

  window.addEventListener('pagehide', stopCamera);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopCamera();
  });

  // PWA Install Prompt (Android Chrome WebAPK)
  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    $('install-button').hidden = false;
  });

  $('install-button').addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    $('install-button').hidden = true;
  });

  window.addEventListener('appinstalled', () => {
    $('install-button').hidden = true;
    showToast('FrameLab instalado na tela inicial!');
  });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('SW:', err));
    });
  }

  // Handle PWA shortcut deep links (?action=camera | ?action=import)
  const params = new URLSearchParams(location.search);
  if (params.get('action') === 'camera') {
    startCamera();
  }

  updateNetworkIndicator();
  ADJUSTMENT_IDS.forEach((id) => {
    if ($(id)) updateSliderOutput($(id));
  });
})();
