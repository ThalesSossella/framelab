import { CameraController } from './camera.js';
import { CompositionOverlay } from './overlays.js';
import { analyzeSceneWithFallback } from './ai-coach.js';
import { AnalogEditor, ADJUSTMENT_SPECS, FILM_PRESETS, FRAME_STYLES } from './editor.js';

const STORAGE_KEY_API = 'framelab_gemini_api_key';
const RATIO_SEQUENCE = ['3:4', '9:16', '1:1', '16:9'];
const TIMER_SEQUENCE = [0, 3, 10];

document.addEventListener('DOMContentLoaded', () => {
  const videoEl = document.getElementById('cameraVideo');
  const overlayCanvas = document.getElementById('overlayCanvas');
  const cameraFallback = document.getElementById('cameraFallback');
  const editorCanvas = document.getElementById('editorCanvas');

  const cameraView = document.getElementById('cameraView');
  const editorView = document.getElementById('editorView');

  const camera = new CameraController(videoEl);
  const overlay = new CompositionOverlay(overlayCanvas, videoEl);
  const editor = new AnalogEditor(editorCanvas);

  let currentAspectRatio = '3:4';
  let timerSeconds = 0;
  let liveCoachInterval = null;
  let lastAiAnalysis = null;
  let currentZoom = 1.0;
  let currentEv = 0.0;
  const captureHistory = [];

  // Toast
  const toastEl = document.getElementById('toast');
  let toastTimer = null;
  const showToast = (msg) => {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2800);
  };

  // Service Worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Configurações / Chave Gemini opcional
  const settingsModal = document.getElementById('settingsModal');
  const inputClientApiKey = document.getElementById('inputClientApiKey');
  inputClientApiKey.value = localStorage.getItem(STORAGE_KEY_API) || '';

  document.getElementById('btnOpenSettings').addEventListener('click', () => {
    settingsModal.classList.remove('hidden');
  });
  document.getElementById('btnCloseSettings').addEventListener('click', () => {
    settingsModal.classList.add('hidden');
  });
  document.getElementById('btnSaveSettings').addEventListener('click', () => {
    const val = inputClientApiKey.value.trim();
    if (val) {
      localStorage.setItem(STORAGE_KEY_API, val);
      showToast('Chave Gemini salva no navegador!');
    } else {
      localStorage.removeItem(STORAGE_KEY_API);
      showToast('Configurações salvas.');
    }
    settingsModal.classList.add('hidden');
  });
  document.getElementById('btnClearApiKey').addEventListener('click', () => {
    inputClientApiKey.value = '';
    localStorage.removeItem(STORAGE_KEY_API);
    showToast('Chave removida.');
  });

  // Aspect Ratio & Timer
  const btnAspectRatio = document.getElementById('btnAspectRatio');
  const hudSpecs = document.getElementById('hudSpecs');

  const updateHud = () => {
    hudSpecs.textContent = `${currentAspectRatio} • ${currentZoom.toFixed(1)}x • EV ${currentEv >= 0 ? '+' : ''}${currentEv.toFixed(1)}`;
  };

  btnAspectRatio.addEventListener('click', () => {
    const idx = RATIO_SEQUENCE.indexOf(currentAspectRatio);
    currentAspectRatio = RATIO_SEQUENCE[(idx + 1) % RATIO_SEQUENCE.length];
    btnAspectRatio.textContent = currentAspectRatio;
    updateHud();
    showToast(`Proporção: ${currentAspectRatio}`);
  });

  const btnTimer = document.getElementById('btnTimer');
  btnTimer.addEventListener('click', () => {
    const idx = TIMER_SEQUENCE.indexOf(timerSeconds);
    timerSeconds = TIMER_SEQUENCE[(idx + 1) % TIMER_SEQUENCE.length];
    btnTimer.textContent = timerSeconds ? `⏱ ${timerSeconds}s` : '⏱ OFF';
    btnTimer.classList.toggle('active', timerSeconds > 0);
  });

  // Câmera & Hardware
  const zoomSlider = document.getElementById('zoomSlider');
  const evSlider = document.getElementById('evSlider');
  const focusSlider = document.getElementById('focusSlider');
  const btnTorch = document.getElementById('btnTorch');

  const configureHardwareControls = (support) => {
    if (support.zoom) {
      zoomSlider.min = support.zoom.min;
      zoomSlider.max = Math.min(support.zoom.max, 6);
      zoomSlider.step = support.zoom.step;
      zoomSlider.value = support.zoom.min;
      zoomSlider.disabled = false;
    } else {
      zoomSlider.disabled = true;
    }

    if (support.ev) {
      evSlider.min = support.ev.min;
      evSlider.max = support.ev.max;
      evSlider.step = support.ev.step;
      evSlider.value = 0;
      evSlider.disabled = false;
    } else {
      evSlider.disabled = true;
    }

    if (support.focus) {
      focusSlider.min = support.focus.min;
      focusSlider.max = support.focus.max;
      focusSlider.step = support.focus.step;
      focusSlider.disabled = false;
    } else {
      focusSlider.disabled = true;
    }

    btnTorch.disabled = !support.torch;
    btnTorch.classList.remove('active');
  };

  const initCamera = async () => {
    try {
      const support = await camera.start();
      cameraFallback.classList.add('hidden');
      configureHardwareControls(support);
      overlay.start();
      updateHud();
    } catch (err) {
      cameraFallback.classList.remove('hidden');
      showToast(err.message || 'Permita o acesso à câmera ou abra uma foto.');
    }
  };

  document.getElementById('btnStartCamera').addEventListener('click', initCamera);
  initCamera();

  zoomSlider.addEventListener('input', async (e) => {
    currentZoom = Number(e.target.value);
    document.getElementById('zoomValue').textContent = `${currentZoom.toFixed(1)}x`;
    updateHud();
    await camera.setZoom(currentZoom);
  });

  evSlider.addEventListener('input', async (e) => {
    currentEv = Number(e.target.value);
    document.getElementById('evValue').textContent = `${currentEv >= 0 ? '+' : ''}${currentEv.toFixed(1)}`;
    updateHud();
    await camera.setExposureCompensation(currentEv);
  });

  focusSlider.addEventListener('input', async (e) => {
    const val = Number(e.target.value);
    document.getElementById('focusValue').textContent = val.toFixed(2);
    await camera.setFocusDistance(val);
  });

  btnTorch.addEventListener('click', async () => {
    const active = await camera.toggleTorch();
    btnTorch.classList.toggle('active', active);
  });

  document.getElementById('btnSwitchCam').addEventListener('click', async () => {
    try {
      const support = await camera.switchCamera();
      configureHardwareControls(support);
      showToast('Câmera alternada');
    } catch {
      showToast('Outra câmera não disponível.');
    }
  });

  // Guias e Tracking
  document.querySelectorAll('[data-grid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-grid]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      overlay.setGridMode(btn.dataset.grid);
    });
  });

  const btnToggleLevel = document.getElementById('btnToggleLevel');
  btnToggleLevel.addEventListener('click', () => {
    const isOn = overlay.toggleLevel();
    btnToggleLevel.classList.toggle('active', isOn);
  });

  const btnClearTrack = document.getElementById('btnClearTrack');
  const hudTracker = document.getElementById('hudTracker');
  overlayCanvas.addEventListener('click', () => {
    btnClearTrack.classList.remove('hidden');
    hudTracker.classList.remove('hidden');
    showToast('Alvo travado no visor');
  });

  btnClearTrack.addEventListener('click', () => {
    overlay.clearTarget();
    btnClearTrack.classList.add('hidden');
    hudTracker.classList.add('hidden');
  });

  // Coach Contínuo ao Vivo
  const btnLiveCoach = document.getElementById('btnLiveCoach');
  const liveCoachBanner = document.getElementById('liveCoachBanner');
  const liveCoachText = document.getElementById('liveCoachText');

  btnLiveCoach.addEventListener('click', () => {
    if (liveCoachInterval) {
      clearInterval(liveCoachInterval);
      liveCoachInterval = null;
      btnLiveCoach.classList.remove('active');
      liveCoachBanner.classList.add('hidden');
      return;
    }

    btnLiveCoach.classList.add('active');
    liveCoachBanner.classList.remove('hidden');

    const tickCoach = async () => {
      const shot = camera.captureFrame({ maxWidth: 480, quality: 0.7, aspectRatio: currentAspectRatio });
      if (!shot) return;
      const result = await analyzeSceneWithFallback({
        imageDataUrl: shot.dataUrl,
        sourceCanvas: shot.canvas,
        gridMode: overlay.gridMode,
        aspectRatio: currentAspectRatio,
        targetPoint: overlay.targetPoint,
        rollDegrees: overlay.rollDegrees,
        clientApiKey: localStorage.getItem(STORAGE_KEY_API) || ''
      });
      liveCoachText.textContent = `${result.score}/100 • ${result.directionHint}`;
    };

    tickCoach();
    liveCoachInterval = setInterval(tickCoach, 4500);
  });

  // Histórico de capturas
  const btnOpenHistory = document.getElementById('btnOpenHistory');
  const lastThumbImg = document.getElementById('lastThumbImg');
  const historyModal = document.getElementById('historyModal');
  const historyGrid = document.getElementById('historyGrid');

  const saveToHistory = (canvas) => {
    const thumbUrl = canvas.toDataURL('image/jpeg', 0.8);
    captureHistory.unshift(thumbUrl);
    if (captureHistory.length > 9) captureHistory.pop();
    lastThumbImg.src = thumbUrl;
    btnOpenHistory.classList.remove('hidden');
  };

  btnOpenHistory.addEventListener('click', () => {
    historyGrid.innerHTML = '';
    captureHistory.forEach((dataUrl) => {
      const div = document.createElement('div');
      div.className = 'history-item';
      div.innerHTML = `<img src="${dataUrl}" alt="Captura" />`;
      div.addEventListener('click', () => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = img.height;
          c.getContext('2d').drawImage(img, 0, 0);
          historyModal.classList.add('hidden');
          openEditorWithCanvas(c);
        };
        img.src = dataUrl;
      });
      historyGrid.appendChild(div);
    });
    historyModal.classList.remove('hidden');
  });

  document.getElementById('btnCloseHistory').addEventListener('click', () => {
    historyModal.classList.add('hidden');
  });

  // Editor Analógico
  const openEditorWithCanvas = (sourceCanvas, presetToApply = 'natural') => {
    editor.loadFromCanvasOrImage(sourceCanvas);
    const state = editor.applyPreset(presetToApply);
    syncEditorControls(presetToApply, state);
    cameraView.classList.add('hidden');
    editorView.classList.remove('hidden');
  };

  const handleImageFile = (file) => {
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      const maxDim = 1600;
      const scale = Math.max(img.width, img.height) > maxDim ? maxDim / Math.max(img.width, img.height) : 1;
      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = Math.round(img.width * scale);
      tempCanvas.height = Math.round(img.height * scale);
      tempCanvas.getContext('2d').drawImage(img, 0, 0, tempCanvas.width, tempCanvas.height);
      saveToHistory(tempCanvas);
      openEditorWithCanvas(tempCanvas);
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(file);
  };

  document.getElementById('fileUploadInput').addEventListener('change', (e) => handleImageFile(e.target.files[0]));
  document.getElementById('galleryImportInput').addEventListener('change', (e) => handleImageFile(e.target.files[0]));

  // Disparo com suporte a Timer
  const timerCountdown = document.getElementById('timerCountdown');
  const executeShutter = () => {
    const shot = camera.captureFrame({ aspectRatio: currentAspectRatio });
    if (!shot) {
      showToast('Ative a câmera ou abra uma foto da galeria.');
      return;
    }
    saveToHistory(shot.canvas);
    openEditorWithCanvas(shot.canvas);
  };

  document.getElementById('btnShutter').addEventListener('click', () => {
    if (timerSeconds <= 0) {
      executeShutter();
      return;
    }
    let remaining = timerSeconds;
    timerCountdown.textContent = remaining;
    timerCountdown.classList.remove('hidden');
    const interval = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(interval);
        timerCountdown.classList.add('hidden');
        executeShutter();
      } else {
        timerCountdown.textContent = remaining;
      }
    }, 1000);
  });

  // Análise IA Sob Demanda (Gemini + Fallback Local)
  const aiDrawer = document.getElementById('aiDrawer');
  const btnAnalyzeAi = document.getElementById('btnAnalyzeAi');
  const btnAnalyzeLabel = document.getElementById('btnAnalyzeLabel');

  const runFullAnalysis = async (shot) => {
    btnAnalyzeAi.disabled = true;
    btnAnalyzeLabel.textContent = 'Analisando...';

    try {
      const focusHint = overlay.targetPoint
        ? `Assunto em x=${Math.round(overlay.targetPoint.x * 100)}%, y=${Math.round(overlay.targetPoint.y * 100)}%`
        : '';

      const a = await analyzeSceneWithFallback({
        imageDataUrl: shot.dataUrl,
        sourceCanvas: shot.canvas,
        gridMode: overlay.gridMode,
        aspectRatio: currentAspectRatio,
        focusHint,
        targetPoint: overlay.targetPoint,
        rollDegrees: overlay.rollDegrees,
        clientApiKey: localStorage.getItem(STORAGE_KEY_API) || ''
      });

      lastAiAnalysis = a;
      document.getElementById('aiScore').textContent = a.score;
      document.getElementById('aiSceneType').textContent = a.sceneType.toUpperCase();
      document.getElementById('aiSourcePill').textContent =
        a.source === 'local-vision' ? 'VISÃO LOCAL' : 'GEMINI 2.5';
      document.getElementById('aiActionTip').textContent = a.actionableTip;
      document.getElementById('aiDirectionChip').textContent = `🧭 ${a.directionHint}`;
      document.getElementById('aiZoomChip').textContent = `🔍 Zoom ${a.suggestedZoom.toFixed(1)}x`;
      document.getElementById('aiEvChip').textContent = `☀️ EV ${a.suggestedEv >= 0 ? '+' : ''}${a.suggestedEv.toFixed(1)}`;
      document.getElementById('aiComposition').textContent = a.composition;
      document.getElementById('aiExposure').textContent = a.exposure;
      document.getElementById('aiFraming').textContent = a.framing;

      aiDrawer.classList.remove('hidden');
    } finally {
      btnAnalyzeAi.disabled = false;
      btnAnalyzeLabel.textContent = 'Analisar IA';
    }
  };

  btnAnalyzeAi.addEventListener('click', () => {
    const shot = camera.captureFrame({ maxWidth: 1024, quality: 0.85, aspectRatio: currentAspectRatio });
    if (!shot) {
      showToast('Ative a câmera ou abra uma foto primeiro.');
      return;
    }
    runFullAnalysis(shot);
  });

  document.getElementById('btnCloseAi').addEventListener('click', () => {
    aiDrawer.classList.add('hidden');
  });

  document.getElementById('btnApplyHardwareHints').addEventListener('click', async () => {
    if (!lastAiAnalysis) return;
    if (!zoomSlider.disabled) {
      currentZoom = Math.min(Number(zoomSlider.max), Math.max(Number(zoomSlider.min), lastAiAnalysis.suggestedZoom));
      zoomSlider.value = currentZoom;
      document.getElementById('zoomValue').textContent = `${currentZoom.toFixed(1)}x`;
      await camera.setZoom(currentZoom);
    }
    if (!evSlider.disabled) {
      currentEv = Math.min(Number(evSlider.max), Math.max(Number(evSlider.min), lastAiAnalysis.suggestedEv));
      evSlider.value = currentEv;
      document.getElementById('evValue').textContent = `${currentEv >= 0 ? '+' : ''}${currentEv.toFixed(1)}`;
      await camera.setExposureCompensation(currentEv);
    }
    updateHud();
    showToast('Parâmetros sugeridos aplicados!');
  });

  document.getElementById('btnApplySuggestedPreset').addEventListener('click', () => {
    const shot = camera.captureFrame({ aspectRatio: currentAspectRatio });
    const preset = lastAiAnalysis?.recommendedPreset || 'kodak-portra';
    aiDrawer.classList.add('hidden');
    if (shot) {
      saveToHistory(shot.canvas);
      openEditorWithCanvas(shot.canvas, preset);
      showToast(`Preset ${FILM_PRESETS[preset]?.name || ''} aplicado`);
    }
  });

  // Abas do Editor (Filmes | Ajustes | Moldura & Data)
  document.querySelectorAll('[data-editor-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('[data-editor-tab]').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const target = tab.dataset.editorTab;
      document.getElementById('tabPresets').classList.toggle('hidden', target !== 'presets');
      document.getElementById('tabAdjust').classList.toggle('hidden', target !== 'adjust');
      document.getElementById('tabFrames').classList.toggle('hidden', target !== 'frames');
    });
  });

  // Popular Presets
  const presetsRow = document.getElementById('presetsRow');
  Object.entries(FILM_PRESETS).forEach(([key, preset]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-chip';
    btn.dataset.preset = key;
    btn.textContent = preset.name;
    btn.addEventListener('click', () => {
      const nextState = editor.applyPreset(key);
      syncEditorControls(key, nextState);
    });
    presetsRow.appendChild(btn);
  });

  // Popular 10 Ajustes
  const adjustmentsList = document.getElementById('adjustmentsList');
  ADJUSTMENT_SPECS.forEach((spec) => {
    const wrapper = document.createElement('label');
    wrapper.className = 'adj-control';
    wrapper.innerHTML = `
      <header>
        <span>${spec.label}</span>
        <output id="out-${spec.key}">${spec.default}</output>
      </header>
      <input id="in-${spec.key}" type="range" min="${spec.min}" max="${spec.max}" value="${spec.default}" />
    `;
    const input = wrapper.querySelector('input');
    input.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      document.getElementById(`out-${spec.key}`).textContent = val;
      editor.setAdjustment(spec.key, val);
    });
    adjustmentsList.appendChild(wrapper);
  });

  // Popular Molduras Retrô
  const framesRow = document.getElementById('framesRow');
  Object.entries(FRAME_STYLES).forEach(([key, style]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `preset-chip ${key === 'none' ? 'active' : ''}`;
    btn.dataset.frame = key;
    btn.textContent = style.name;
    btn.addEventListener('click', () => {
      framesRow.querySelectorAll('.preset-chip').forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      editor.setFrameStyle(key);
    });
    framesRow.appendChild(btn);
  });

  // Carimbo de Data Retrô
  const chkDateStamp = document.getElementById('chkDateStamp');
  const dateStampText = document.getElementById('dateStampText');
  const syncDateStamp = () => editor.setDateStamp(chkDateStamp.checked, dateStampText.value);
  chkDateStamp.addEventListener('change', syncDateStamp);
  dateStampText.addEventListener('input', syncDateStamp);

  // Botão Comparar Original (Segurar)
  const btnCompareOriginal = document.getElementById('btnCompareOriginal');
  btnCompareOriginal.addEventListener('pointerdown', () => editor.setShowOriginal(true));
  btnCompareOriginal.addEventListener('pointerup', () => editor.setShowOriginal(false));
  btnCompareOriginal.addEventListener('pointerleave', () => editor.setShowOriginal(false));

  function syncEditorControls(activePresetKey, state) {
    presetsRow.querySelectorAll('.preset-chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.preset === activePresetKey);
    });
    ADJUSTMENT_SPECS.forEach((spec) => {
      const val = state[spec.key] ?? spec.default;
      const input = document.getElementById(`in-${spec.key}`);
      const output = document.getElementById(`out-${spec.key}`);
      if (input) input.value = val;
      if (output) output.textContent = val;
    });
  }

  document.getElementById('btnBackToCamera').addEventListener('click', () => {
    editorView.classList.add('hidden');
    cameraView.classList.remove('hidden');
  });

  document.getElementById('btnResetEdits').addEventListener('click', () => {
    const state = editor.reset();
    chkDateStamp.checked = false;
    framesRow.querySelectorAll('.preset-chip').forEach((c) => {
      c.classList.toggle('active', c.dataset.frame === 'none');
    });
    syncEditorControls('natural', state);
    showToast('Edições resetadas');
  });

  document.getElementById('btnExportPhoto').addEventListener('click', () => {
    const url = editor.exportDataUrl(0.95);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FrameLab-${Date.now()}.jpg`;
    a.click();
    showToast('Foto exportada em alta resolução!');
  });

  document.getElementById('btnAnalyzeEdited').addEventListener('click', () => {
    editorView.classList.add('hidden');
    cameraView.classList.remove('hidden');
    runFullAnalysis({
      canvas: editorCanvas,
      dataUrl: editor.exportDataUrl(0.85)
    });
  });
});
