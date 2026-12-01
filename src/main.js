import './styles.css';
import { zipSync } from 'fflate';
import { initAuthGate } from './authGate.js';
import { DEFAULT_ADJUSTMENTS, PHOTO_PRESETS } from './presets.js';
import {
  applyPhotographicPipeline,
  drawHistogram,
  renderGeometryToCanvas,
} from './engine.js';
import {
  ARCHIVE_THEMES,
  deleteArchivePhoto,
  getThemeLabel,
  listArchivePhotos,
  savePhotoToArchive,
  updateArchivePhotoTheme,
} from './archiveDb.js';
import { inpaintCanvasWithStrokes } from './inpaint.js';

const PREVIEW_MAX_EDGE = 1400;

function cloneAdj(adj) {
  return { ...adj, crop: { ...adj.crop } };
}

const state = {
  originalImg: null,
  sourceImg: null,
  sourceName: 'foto',
  adj: cloneAdj(DEFAULT_ADJUSTMENTS),
  history: [],
  future: [],
  compareMode: false,
  splitPos: 0.5,
  activePreset: 'original',
  activeTab: 'light',
  renderRaf: null,
  view: 'studio', // 'studio' | 'archive'
  archiveItems: [],
  archiveFilterTheme: 'all',
  archiveSearch: '',
  archiveThumbUrls: [],
  brushSizePx: 28,
  removeStrokes: [],
  isPaintingMask: false,
};

const els = {
  studioLayout: document.getElementById('studio-layout'),
  archiveView: document.getElementById('archive-view'),
  archiveToggleBtn: document.getElementById('archive-toggle-btn'),
  archiveCountBadge: document.getElementById('archive-count-badge'),
  saveArchiveBtn: document.getElementById('save-archive-btn'),
  archiveBackBtn: document.getElementById('archive-back-btn'),
  archiveSearch: document.getElementById('archive-search'),
  archiveImportInput: document.getElementById('archive-import-input'),
  archiveImportBtn: document.getElementById('archive-import-btn'),
  archiveZipBtn: document.getElementById('archive-zip-btn'),
  archiveThemeBar: document.getElementById('archive-theme-bar'),
  archiveEmpty: document.getElementById('archive-empty'),
  archiveGrid: document.getElementById('archive-grid'),
  saveArchiveDialog: document.getElementById('save-archive-dialog'),
  saveArchiveForm: document.getElementById('save-archive-form'),
  saveArchiveCloseBtn: document.getElementById('save-archive-close-btn'),
  saveArchiveCancelBtn: document.getElementById('save-archive-cancel-btn'),
  saveArchiveSubmitBtn: document.getElementById('save-archive-submit-btn'),
  archivePhotoTitle: document.getElementById('archive-photo-title'),
  archivePhotoTheme: document.getElementById('archive-photo-theme'),
  archivePhotoNote: document.getElementById('archive-photo-note'),
  fileInput: document.getElementById('file-input'),
  openBtn: document.getElementById('open-btn'),
  undoBtn: document.getElementById('undo-btn'),
  redoBtn: document.getElementById('redo-btn'),
  compareBtn: document.getElementById('compare-btn'),
  resetAllBtn: document.getElementById('reset-all-btn'),
  exportBtn: document.getElementById('export-btn'),
  photoInfo: document.getElementById('photo-info'),
  emptyDropzone: document.getElementById('empty-dropzone'),
  canvasStage: document.getElementById('canvas-stage'),
  canvasFrame: document.getElementById('canvas-frame'),
  previewCanvas: document.getElementById('preview-canvas'),
  beforeCanvas: document.getElementById('before-canvas'),
  maskCanvas: document.getElementById('mask-canvas'),
  splitHandle: document.getElementById('split-handle'),
  cropOverlay: document.getElementById('crop-overlay'),
  histogramCanvas: document.getElementById('histogram-canvas'),
  stageStatus: document.getElementById('stage-status'),
  bwToggle: document.getElementById('bw-toggle'),
  presetsGrid: document.getElementById('presets-grid'),
  rotLeftBtn: document.getElementById('rot-left-btn'),
  rotRightBtn: document.getElementById('rot-right-btn'),
  flipHBtn: document.getElementById('flip-h-btn'),
  flipVBtn: document.getElementById('flip-v-btn'),
  aspectButtons: document.getElementById('aspect-buttons'),
  brushSizeInput: document.getElementById('brush-size-input'),
  brushSizeVal: document.getElementById('brush-size-val'),
  removeAutoApply: document.getElementById('remove-auto-apply'),
  removeApplyBtn: document.getElementById('remove-apply-btn'),
  removeClearBtn: document.getElementById('remove-clear-btn'),
  exportDialog: document.getElementById('export-dialog'),
  exportForm: document.getElementById('export-form'),
  exportName: document.getElementById('export-name'),
  exportFormat: document.getElementById('export-format'),
  exportQualityRow: document.getElementById('export-quality-row'),
  exportQuality: document.getElementById('export-quality'),
  exportQualityVal: document.getElementById('export-quality-val'),
  exportMaxDim: document.getElementById('export-max-dim'),
  exportCloseBtn: document.getElementById('export-close-btn'),
  exportCancelBtn: document.getElementById('export-cancel-btn'),
  exportSubmitBtn: document.getElementById('export-submit-btn'),
  driveBtn: document.getElementById('drive-btn'),
  emptyDriveBtn: document.getElementById('empty-drive-btn'),
  driveDialog: document.getElementById('drive-dialog'),
  driveCloseBtn: document.getElementById('drive-close-btn'),
  driveOpenLink: document.getElementById('drive-open-link'),
  driveFolderUrl: document.getElementById('drive-folder-url'),
  driveSaveFolderBtn: document.getElementById('drive-save-folder-btn'),
  driveFolderStatus: document.getElementById('drive-folder-status'),
};

function formatSliderValue(key, val) {
  if (key === 'exposure') {
    const n = Number(val);
    return `${n > 0 ? '+' : ''}${n.toFixed(2)} EV`;
  }
  if (key === 'straighten') {
    const n = Number(val);
    return `${n > 0 ? '+' : ''}${n.toFixed(1)}°`;
  }
  const n = Math.round(Number(val));
  return n > 0 ? `+${n}` : String(n);
}

function syncControlsFromState() {
  document.querySelectorAll('[data-input]').forEach((input) => {
    const key = input.dataset.input;
    input.value = state.adj[key];
    const label = document.querySelector(`[data-val="${key}"]`);
    if (label) label.textContent = formatSliderValue(key, state.adj[key]);
  });
  els.bwToggle.checked = Boolean(state.adj.bw);

  els.presetsGrid.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === state.activePreset);
  });

  els.aspectButtons.querySelectorAll('.aspect-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.aspect === state.adj.aspect);
  });

  els.undoBtn.disabled = !state.sourceImg || state.history.length === 0;
  els.redoBtn.disabled = !state.sourceImg || state.future.length === 0;
  els.compareBtn.disabled = !state.sourceImg;
  els.compareBtn.classList.toggle('active', state.compareMode);
  els.resetAllBtn.disabled = !state.sourceImg;
  els.saveArchiveBtn.disabled = !state.sourceImg;
  els.exportBtn.disabled = !state.sourceImg;

  const hasMask = state.removeStrokes.length > 0;
  els.removeApplyBtn.disabled = !state.sourceImg || !hasMask;
  els.removeClearBtn.disabled = !state.sourceImg || !hasMask;
}

function pushHistorySnapshot() {
  state.history.push({ adj: cloneAdj(state.adj), sourceImg: state.sourceImg });
  if (state.history.length > 30) state.history.shift();
  state.future = [];
  syncControlsFromState();
}

function undo() {
  if (!state.history.length) return;
  state.future.push({ adj: cloneAdj(state.adj), sourceImg: state.sourceImg });
  const prev = state.history.pop();
  state.adj = prev.adj;
  state.sourceImg = prev.sourceImg;
  state.removeStrokes = [];
  state.activePreset = '';
  syncControlsFromState();
  scheduleRender();
}

function redo() {
  if (!state.future.length) return;
  state.history.push({ adj: cloneAdj(state.adj), sourceImg: state.sourceImg });
  const next = state.future.pop();
  state.adj = next.adj;
  state.sourceImg = next.sourceImg;
  state.removeStrokes = [];
  state.activePreset = '';
  syncControlsFromState();
  scheduleRender();
}

function redrawMaskOverlay() {
  const showMask = state.activeTab === 'remove' && Boolean(state.sourceImg) && !state.compareMode;
  els.maskCanvas.classList.toggle('hidden', !showMask);
  if (!showMask) return;

  const w = els.previewCanvas.width;
  const h = els.previewCanvas.height;
  if (els.maskCanvas.width !== w || els.maskCanvas.height !== h) {
    els.maskCanvas.width = w;
    els.maskCanvas.height = h;
  }
  const ctx = els.maskCanvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const longEdge = Math.max(w, h);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(217, 130, 43, 0.58)';
  ctx.fillStyle = 'rgba(217, 130, 43, 0.58)';

  for (const stroke of state.removeStrokes) {
    const r = Math.max(2, stroke.radiusNorm * longEdge);
    const pts = stroke.points;
    if (!pts.length) continue;
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x * w, pts[0].y * h, r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.lineWidth = r * 2;
      ctx.beginPath();
      ctx.moveTo(pts[0].x * w, pts[0].y * h);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x * w, pts[i].y * h);
      }
      ctx.stroke();
    }
  }
}

function updateSplitVisuals() {
  const show = state.compareMode && Boolean(state.sourceImg);
  els.beforeCanvas.classList.toggle('hidden', !show);
  els.splitHandle.classList.toggle('hidden', !show);
  if (show) {
    const pct = Math.round(state.splitPos * 100);
    els.beforeCanvas.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    els.splitHandle.style.left = `${pct}%`;
  }
  redrawMaskOverlay();
}

function renderPreview() {
  if (!state.sourceImg) return;

  // Render geometry-adjusted frame (Before)
  const geoCanvas = renderGeometryToCanvas(state.sourceImg, state.adj, PREVIEW_MAX_EDGE);
  const w = geoCanvas.width;
  const h = geoCanvas.height;

  els.beforeCanvas.width = w;
  els.beforeCanvas.height = h;
  els.beforeCanvas.getContext('2d').drawImage(geoCanvas, 0, 0);

  // Process pixels for After
  const gctx = geoCanvas.getContext('2d', { willReadFrequently: true });
  const imgData = gctx.getImageData(0, 0, w, h);
  applyPhotographicPipeline(imgData, state.adj);

  els.previewCanvas.width = w;
  els.previewCanvas.height = h;
  els.previewCanvas.getContext('2d').putImageData(imgData, 0, 0);

  // Live RGB histogram
  drawHistogram(els.histogramCanvas, imgData);

  // Crop overlay visible when on crop tab
  els.cropOverlay.classList.toggle('hidden', state.activeTab !== 'crop');
  updateSplitVisuals();
}

function scheduleRender() {
  if (state.renderRaf) cancelAnimationFrame(state.renderRaf);
  state.renderRaf = requestAnimationFrame(() => {
    state.renderRaf = null;
    renderPreview();
  });
}

function applyAspectCrop(aspect) {
  if (!state.sourceImg) return;
  pushHistorySnapshot();
  state.adj.aspect = aspect;

  if (aspect === 'free') {
    state.adj.crop = { x: 0, y: 0, w: 1, h: 1 };
  } else {
    const [aw, ah] = aspect.split(':').map(Number);
    const targetRatio = aw / ah;
    const rot90 = state.adj.rotate === 90 || state.adj.rotate === 270;
    const srcW = rot90 ? state.sourceImg.naturalHeight : state.sourceImg.naturalWidth;
    const srcH = rot90 ? state.sourceImg.naturalWidth : state.sourceImg.naturalHeight;
    const curRatio = srcW / srcH;

    if (curRatio > targetRatio) {
      const wNorm = targetRatio / curRatio;
      state.adj.crop = { x: (1 - wNorm) / 2, y: 0, w: wNorm, h: 1 };
    } else {
      const hNorm = curRatio / targetRatio;
      state.adj.crop = { x: 0, y: (1 - hNorm) / 2, w: 1, h: hNorm };
    }
  }

  syncControlsFromState();
  scheduleRender();
}

function loadPhotoFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    state.originalImg = img;
    state.sourceImg = img;
    state.sourceName = file.name.replace(/\.[^.]+$/, '') || 'foto';
    state.adj = cloneAdj(DEFAULT_ADJUSTMENTS);
    state.history = [];
    state.future = [];
    state.removeStrokes = [];
    state.compareMode = false;
    state.activePreset = 'original';

    els.photoInfo.textContent = `${file.name} · ${img.naturalWidth}×${img.naturalHeight} px`;
    els.emptyDropzone.classList.add('hidden');
    els.canvasStage.classList.remove('hidden');
    syncControlsFromState();
    scheduleRender();
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    els.stageStatus.textContent = 'Impossibile aprire questo file immagine.';
  };
  img.src = url;
}

async function handleExport(e) {
  e.preventDefault();
  if (!state.sourceImg) return;

  els.exportSubmitBtn.disabled = true;
  els.exportSubmitBtn.textContent = 'Elaborazione…';

  // Let UI paint the busy state before full-res pixel work
  await new Promise((r) => setTimeout(r, 30));

  try {
    const maxDim = Number(els.exportMaxDim.value || 0);
    const fullCanvas = renderGeometryToCanvas(state.sourceImg, state.adj, maxDim);
    const ctx = fullCanvas.getContext('2d', { willReadFrequently: true });
    const imgData = ctx.getImageData(0, 0, fullCanvas.width, fullCanvas.height);
    applyPhotographicPipeline(imgData, state.adj);
    ctx.putImageData(imgData, 0, 0);

    const mime = els.exportFormat.value;
    const ext = els.exportFormat.selectedOptions[0]?.dataset.ext || 'jpg';
    const quality = mime === 'image/png' ? undefined : Number(els.exportQuality.value) / 100;

    const blob = await new Promise((resolve) => fullCanvas.toBlob(resolve, mime, quality));
    if (!blob) throw new Error('Esportazione non riuscita');

    const base = (els.exportName.value || `${state.sourceName}_margot`).trim().replace(/\.[^.]+$/, '');
    const dlUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = dlUrl;
    a.download = `${base}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(dlUrl), 5000);
    els.exportDialog.close();
  } finally {
    els.exportSubmitBtn.disabled = false;
    els.exportSubmitBtn.textContent = 'Scarica foto';
  }
}

function buildPresetsUI() {
  els.presetsGrid.innerHTML = '';
  for (const preset of PHOTO_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    btn.dataset.preset = preset.id;

    const name = document.createElement('span');
    name.className = 'preset-name';
    name.textContent = preset.name;

    const desc = document.createElement('span');
    desc.className = 'preset-desc';
    desc.textContent = preset.desc;

    btn.append(name, desc);
    btn.addEventListener('click', () => {
      if (!state.sourceImg) return;
      pushHistorySnapshot();
      Object.assign(state.adj, preset.values);
      state.activePreset = preset.id;
      syncControlsFromState();
      scheduleRender();
    });
    els.presetsGrid.appendChild(btn);
  }
}

function initStudio() {
  buildPresetsUI();
  syncControlsFromState();

  // Open photo
  els.openBtn.addEventListener('click', () => els.fileInput.click());
  els.emptyDropzone.addEventListener('click', () => els.fileInput.click());
  els.emptyDropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });
  els.fileInput.addEventListener('change', (e) => {
    if (e.target.files?.[0]) loadPhotoFile(e.target.files[0]);
    els.fileInput.value = '';
  });

  // Drag & drop anywhere on stage
  const dropTargets = [els.emptyDropzone, els.canvasStage];
  dropTargets.forEach((target) => {
    ['dragenter', 'dragover'].forEach((evt) => {
      target.addEventListener(evt, (e) => {
        e.preventDefault();
        els.emptyDropzone.classList.add('drag-over');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      target.addEventListener(evt, (e) => {
        e.preventDefault();
        els.emptyDropzone.classList.remove('drag-over');
      });
    });
    target.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file) loadPhotoFile(file);
    });
  });

  // Inspector tabs
  document.querySelectorAll('.itab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const id = tab.dataset.tab;
      state.activeTab = id;
      document.querySelectorAll('.itab').forEach((t) => {
        const active = t.dataset.tab === id;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('.tab-pane').forEach((pane) => {
        pane.classList.toggle('hidden', pane.dataset.pane !== id);
      });
      if (state.sourceImg) scheduleRender();
    });
  });

  // Sliders (snapshot on pointerdown, live update on input, double-click to reset)
  document.querySelectorAll('[data-input]').forEach((input) => {
    const key = input.dataset.input;
    let snapped = false;

    const snapOnce = () => {
      if (!snapped && state.sourceImg) {
        pushHistorySnapshot();
        snapped = true;
      }
    };
    input.addEventListener('pointerdown', snapOnce);
    input.addEventListener('change', () => {
      snapped = false;
    });

    input.addEventListener('input', () => {
      state.adj[key] = Number(input.value);
      state.activePreset = '';
      const valEl = document.querySelector(`[data-val="${key}"]`);
      if (valEl) valEl.textContent = formatSliderValue(key, state.adj[key]);
      scheduleRender();
    });

    const resetSingle = () => {
      if (!state.sourceImg) return;
      pushHistorySnapshot();
      state.adj[key] = DEFAULT_ADJUSTMENTS[key];
      state.activePreset = '';
      syncControlsFromState();
      scheduleRender();
    };
    input.addEventListener('dblclick', resetSingle);
    const group = input.closest('.slider-group');
    group?.querySelector('.slider-label')?.addEventListener('dblclick', resetSingle);
  });

  // B&W toggle
  els.bwToggle.addEventListener('change', () => {
    if (!state.sourceImg) return;
    pushHistorySnapshot();
    state.adj.bw = els.bwToggle.checked;
    state.activePreset = '';
    syncControlsFromState();
    scheduleRender();
  });

  // Geometry buttons
  els.rotLeftBtn.addEventListener('click', () => {
    if (!state.sourceImg) return;
    pushHistorySnapshot();
    state.adj.rotate = (state.adj.rotate + 270) % 360;
    syncControlsFromState();
    scheduleRender();
  });
  els.rotRightBtn.addEventListener('click', () => {
    if (!state.sourceImg) return;
    pushHistorySnapshot();
    state.adj.rotate = (state.adj.rotate + 90) % 360;
    syncControlsFromState();
    scheduleRender();
  });
  els.flipHBtn.addEventListener('click', () => {
    if (!state.sourceImg) return;
    pushHistorySnapshot();
    state.adj.flipH = !state.adj.flipH;
    syncControlsFromState();
    scheduleRender();
  });
  els.flipVBtn.addEventListener('click', () => {
    if (!state.sourceImg) return;
    pushHistorySnapshot();
    state.adj.flipV = !state.adj.flipV;
    syncControlsFromState();
    scheduleRender();
  });

  // Aspect crop buttons
  els.aspectButtons.querySelectorAll('.aspect-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyAspectCrop(btn.dataset.aspect));
  });

  // Topbar actions
  els.undoBtn.addEventListener('click', undo);
  els.redoBtn.addEventListener('click', redo);
  els.compareBtn.addEventListener('click', () => {
    if (!state.sourceImg) return;
    state.compareMode = !state.compareMode;
    syncControlsFromState();
    updateSplitVisuals();
  });
  els.resetAllBtn.addEventListener('click', () => {
    if (!state.sourceImg) return;
    pushHistorySnapshot();
    state.sourceImg = state.originalImg || state.sourceImg;
    state.adj = cloneAdj(DEFAULT_ADJUSTMENTS);
    state.removeStrokes = [];
    state.activePreset = 'original';
    syncControlsFromState();
    scheduleRender();
  });

  // Split drag handle
  let draggingSplit = false;
  const moveSplit = (clientX) => {
    const rect = els.canvasFrame.getBoundingClientRect();
    if (rect.width <= 0) return;
    state.splitPos = Math.max(0.02, Math.min(0.98, (clientX - rect.left) / rect.width));
    updateSplitVisuals();
  };
  els.splitHandle.addEventListener('pointerdown', (e) => {
    draggingSplit = true;
    els.splitHandle.setPointerCapture(e.pointerId);
  });
  window.addEventListener('pointermove', (e) => {
    if (draggingSplit) moveSplit(e.clientX);
  });
  window.addEventListener('pointerup', () => {
    draggingSplit = false;
  });

  // Export dialog
  els.exportBtn.addEventListener('click', () => {
    if (!state.sourceImg) return;
    els.exportName.value = `${state.sourceName}_margot`;
    els.exportDialog.showModal();
  });
  els.exportCloseBtn.addEventListener('click', () => els.exportDialog.close());
  els.exportCancelBtn.addEventListener('click', () => els.exportDialog.close());
  els.exportFormat.addEventListener('change', () => {
    els.exportQualityRow.classList.toggle('hidden', els.exportFormat.value === 'image/png');
  });
  els.exportQuality.addEventListener('input', () => {
    els.exportQualityVal.textContent = `${els.exportQuality.value}%`;
  });
  els.exportForm.addEventListener('submit', handleExport);

  // Google Drive modal & favorite folder (always via Google AccountChooser)
  const DRIVE_FOLDER_KEY = 'fotoritocco_margot_drive_folder_v1';
  const DEFAULT_DRIVE_URL = 'https://drive.google.com/drive/my-drive';
  const withAccountChooser = (targetUrl) =>
    `https://accounts.google.com/AccountChooser?continue=${encodeURIComponent(targetUrl)}`;

  const loadSavedDriveFolder = () => {
    try {
      const saved = localStorage.getItem(DRIVE_FOLDER_KEY);
      if (saved && /^https:\/\/drive\.google\.com\//i.test(saved)) {
        els.driveFolderUrl.value = saved;
        els.driveOpenLink.href = withAccountChooser(saved);
        els.driveOpenLink.textContent = 'Accedi alla cartella Drive ↗';
        els.driveFolderStatus.textContent = 'Cartella preferita salvata (richiede sempre scelta account Google).';
        return;
      }
    } catch {
      // ignore
    }
    els.driveOpenLink.href = withAccountChooser(DEFAULT_DRIVE_URL);
    els.driveOpenLink.textContent = 'Accedi a Google Drive ↗';
  };
  loadSavedDriveFolder();

  const openDriveModal = (e) => {
    e?.stopPropagation();
    loadSavedDriveFolder();
    els.driveDialog.showModal();
  };

  els.driveBtn.addEventListener('click', openDriveModal);
  els.emptyDriveBtn.addEventListener('click', openDriveModal);
  els.driveCloseBtn.addEventListener('click', () => els.driveDialog.close());
  els.driveDialog.addEventListener('click', (e) => {
    if (e.target === els.driveDialog) els.driveDialog.close();
  });

  els.driveSaveFolderBtn.addEventListener('click', () => {
    const val = els.driveFolderUrl.value.trim();
    if (!val) {
      try { localStorage.removeItem(DRIVE_FOLDER_KEY); } catch { /* ignore */ }
      els.driveOpenLink.href = withAccountChooser(DEFAULT_DRIVE_URL);
      els.driveOpenLink.textContent = 'Accedi a Google Drive ↗';
      els.driveFolderStatus.textContent = 'Ripristinato il link predefinito con scelta account Google.';
      return;
    }
    if (!/^https:\/\/drive\.google\.com\//i.test(val)) {
      els.driveFolderStatus.textContent = 'Inserisci un link valido che inizi con https://drive.google.com/';
      return;
    }
    try { localStorage.setItem(DRIVE_FOLDER_KEY, val); } catch { /* ignore */ }
    els.driveOpenLink.href = withAccountChooser(val);
    els.driveOpenLink.textContent = 'Accedi alla cartella Drive ↗';
    els.driveFolderStatus.textContent = 'Cartella salvata! Si aprirà chiedendo prima le credenziali Google.';
  });

  // Photo Archive (IndexedDB, 6 themes)
  const populateArchiveThemeSelect = (selectEl, selectedId) => {
    selectEl.innerHTML = '';
    for (const theme of ARCHIVE_THEMES) {
      const opt = document.createElement('option');
      opt.value = theme.id;
      opt.textContent = theme.label;
      if (theme.id === selectedId) opt.selected = true;
      selectEl.appendChild(opt);
    }
  };
  populateArchiveThemeSelect(els.archivePhotoTheme, 'uccelli');

  const switchView = (nextView) => {
    state.view = nextView;
    const inArchive = nextView === 'archive';
    els.studioLayout.classList.toggle('hidden', inArchive);
    els.archiveView.classList.toggle('hidden', !inArchive);
    els.archiveToggleBtn.classList.toggle('active', inArchive);
    if (inArchive) {
      renderArchive();
    }
  };

  const revokeArchiveThumbs = () => {
    for (const url of state.archiveThumbUrls) URL.revokeObjectURL(url);
    state.archiveThumbUrls = [];
  };

  let currentFilteredArchive = [];

  const getFilteredArchive = () => {
    const q = state.archiveSearch.trim().toLowerCase();
    return state.archiveItems.filter((item) => {
      if (state.archiveFilterTheme !== 'all' && item.theme !== state.archiveFilterTheme) {
        return false;
      }
      if (!q) return true;
      return (
        (item.title || '').toLowerCase().includes(q) ||
        (item.note || '').toLowerCase().includes(q) ||
        getThemeLabel(item.theme).toLowerCase().includes(q)
      );
    });
  };

  const renderArchive = () => {
    els.archiveCountBadge.textContent = String(state.archiveItems.length);

    // Theme filter bar with live counts
    const counts = { all: state.archiveItems.length };
    for (const t of ARCHIVE_THEMES) counts[t.id] = 0;
    for (const it of state.archiveItems) {
      counts[it.theme] = (counts[it.theme] || 0) + 1;
    }

    els.archiveThemeBar.innerHTML = '';
    const allTabs = [{ id: 'all', label: 'Tutte' }, ...ARCHIVE_THEMES];
    for (const tab of allTabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `theme-pill ${state.archiveFilterTheme === tab.id ? 'active' : ''}`.trim();
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(state.archiveFilterTheme === tab.id));

      const lbl = document.createElement('span');
      lbl.textContent = tab.label;
      const cnt = document.createElement('span');
      cnt.className = 'theme-pill-count';
      cnt.textContent = String(counts[tab.id] || 0);
      btn.append(lbl, cnt);

      btn.addEventListener('click', () => {
        state.archiveFilterTheme = tab.id;
        renderArchive();
      });
      els.archiveThemeBar.appendChild(btn);
    }

    const filtered = getFilteredArchive();
    currentFilteredArchive = filtered;
    els.archiveZipBtn.disabled = filtered.length === 0;
    els.archiveZipBtn.textContent = filtered.length > 0 ? `Scarica ZIP (${filtered.length})` : 'Scarica ZIP';

    revokeArchiveThumbs();
    els.archiveGrid.innerHTML = '';
    els.archiveEmpty.classList.toggle('hidden', filtered.length > 0);

    for (const item of filtered) {
      const card = document.createElement('article');
      card.className = 'archive-card';

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'archive-thumb-wrap';
      thumbWrap.title = 'Clicca per aprire nel fotoritocco';

      const thumbUrl = URL.createObjectURL(item.thumbBlob || item.blob);
      state.archiveThumbUrls.push(thumbUrl);
      const img = document.createElement('img');
      img.src = thumbUrl;
      img.alt = item.title;
      img.loading = 'lazy';
      thumbWrap.appendChild(img);

      const tag = document.createElement('span');
      tag.className = 'archive-theme-tag';
      tag.textContent = getThemeLabel(item.theme);
      thumbWrap.appendChild(tag);

      const openInEditor = () => {
        const file = new File([item.blob], item.filename || `${item.title}.jpg`, {
          type: item.mime || 'image/jpeg',
        });
        loadPhotoFile(file);
        switchView('studio');
      };
      thumbWrap.addEventListener('click', openInEditor);

      const body = document.createElement('div');
      body.className = 'archive-card-body';

      const titleEl = document.createElement('h3');
      titleEl.className = 'archive-card-title';
      titleEl.textContent = item.title;
      titleEl.title = item.title;
      body.appendChild(titleEl);

      if (item.note) {
        const noteEl = document.createElement('p');
        noteEl.className = 'archive-card-note';
        noteEl.textContent = item.note;
        noteEl.title = item.note;
        body.appendChild(noteEl);
      }

      const dateStr = new Date(item.createdAt).toLocaleDateString('it-IT', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      const metaEl = document.createElement('div');
      metaEl.className = 'archive-card-meta mono';
      metaEl.textContent = `${item.width}×${item.height} · ${dateStr}`;
      body.appendChild(metaEl);

      const actions = document.createElement('div');
      actions.className = 'archive-card-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-secondary btn-sm';
      editBtn.textContent = 'Ritocca';
      editBtn.addEventListener('click', openInEditor);
      actions.appendChild(editBtn);

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'btn btn-ghost btn-sm';
      dlBtn.textContent = 'Scarica';
      dlBtn.addEventListener('click', () => {
        const dlUrl = URL.createObjectURL(item.blob);
        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = item.filename || `${item.title}.jpg`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(dlUrl), 4000);
      });
      actions.appendChild(dlBtn);

      const themeSelect = document.createElement('select');
      themeSelect.className = 'dark-select archive-theme-select';
      themeSelect.setAttribute('aria-label', `Tema per ${item.title}`);
      populateArchiveThemeSelect(themeSelect, item.theme);
      themeSelect.addEventListener('change', async () => {
        await updateArchivePhotoTheme(item.id, themeSelect.value);
        await refreshArchive();
      });
      actions.appendChild(themeSelect);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn';
      delBtn.title = 'Elimina dall\'archivio';
      delBtn.setAttribute('aria-label', `Elimina ${item.title}`);
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', async () => {
        if (!window.confirm(`Eliminare "${item.title}" dall'archivio?`)) return;
        await deleteArchivePhoto(item.id);
        await refreshArchive();
      });
      actions.appendChild(delBtn);

      body.appendChild(actions);
      card.append(thumbWrap, body);
      els.archiveGrid.appendChild(card);
    }
  };

  const refreshArchive = async () => {
    try {
      state.archiveItems = await listArchivePhotos();
      els.archiveCountBadge.textContent = String(state.archiveItems.length);
      if (state.view === 'archive') renderArchive();
    } catch {
      // ignore IndexedDB errors
    }
  };
  refreshArchive();

  els.archiveToggleBtn.addEventListener('click', () => {
    switchView(state.view === 'archive' ? 'studio' : 'archive');
  });
  els.archiveBackBtn.addEventListener('click', () => switchView('studio'));
  els.archiveSearch.addEventListener('input', (e) => {
    state.archiveSearch = e.target.value;
    renderArchive();
  });

  // Direct import into Archive (uses currently selected theme or 'altro')
  els.archiveImportBtn.addEventListener('click', () => els.archiveImportInput.click());
  els.archiveImportInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []).filter((f) => f.type.startsWith('image/'));
    els.archiveImportInput.value = '';
    if (!files.length) return;

    const targetTheme = state.archiveFilterTheme === 'all' ? 'altro' : state.archiveFilterTheme;
    els.archiveImportBtn.disabled = true;
    els.archiveImportBtn.textContent = 'Salvataggio…';
    try {
      for (const file of files) {
        const title = file.name.replace(/\.[^.]+$/, '') || 'Foto';
        await savePhotoToArchive({ title, theme: targetTheme, blob: file, filename: file.name });
      }
      await refreshArchive();
    } finally {
      els.archiveImportBtn.disabled = false;
      els.archiveImportBtn.textContent = '+ Importa foto';
    }
  });

  // Download currently visible archive photos as ZIP (with theme subfolders when viewing "Tutte")
  els.archiveZipBtn.addEventListener('click', async () => {
    const list = currentFilteredArchive;
    if (!list.length) return;

    els.archiveZipBtn.disabled = true;
    els.archiveZipBtn.textContent = 'Creazione ZIP…';
    try {
      const entries = {};
      const usedPaths = new Set();
      const useSubfolders = state.archiveFilterTheme === 'all';

      for (const item of list) {
        const rawName = (item.filename || `${item.title || 'foto'}.jpg`).replace(/[\\/:*?"<>|]/g, '_');
        const folder = useSubfolders ? `${getThemeLabel(item.theme)}/` : '';
        let path = `${folder}${rawName}`;
        let c = 1;
        while (usedPaths.has(path)) {
          const dot = rawName.lastIndexOf('.');
          const unique = dot === -1 ? `${rawName}_${c}` : `${rawName.slice(0, dot)}_${c}${rawName.slice(dot)}`;
          path = `${folder}${unique}`;
          c++;
        }
        usedPaths.add(path);
        entries[path] = new Uint8Array(await item.blob.arrayBuffer());
      }

      const zipped = zipSync(entries, { level: 0 });
      const zipBlob = new Blob([zipped], { type: 'application/zip' });
      const dlUrl = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = dlUrl;
      const slug = state.archiveFilterTheme === 'all' ? 'archivio_completo' : state.archiveFilterTheme;
      a.download = `margot_${slug}_${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(dlUrl), 5000);
    } finally {
      els.archiveZipBtn.disabled = currentFilteredArchive.length === 0;
      els.archiveZipBtn.textContent =
        currentFilteredArchive.length > 0 ? `Scarica ZIP (${currentFilteredArchive.length})` : 'Scarica ZIP';
    }
  });

  // Save current edited photo to Archive
  els.saveArchiveBtn.addEventListener('click', () => {
    if (!state.sourceImg) return;
    els.archivePhotoTitle.value = state.sourceName;
    els.archivePhotoNote.value = '';
    if (state.archiveFilterTheme !== 'all') {
      els.archivePhotoTheme.value = state.archiveFilterTheme;
    }
    els.saveArchiveDialog.showModal();
  });
  els.saveArchiveCloseBtn.addEventListener('click', () => els.saveArchiveDialog.close());
  els.saveArchiveCancelBtn.addEventListener('click', () => els.saveArchiveDialog.close());
  els.saveArchiveForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.sourceImg) return;

    els.saveArchiveSubmitBtn.disabled = true;
    els.saveArchiveSubmitBtn.textContent = 'Salvataggio…';
    await new Promise((r) => setTimeout(r, 30));

    try {
      const fullCanvas = renderGeometryToCanvas(state.sourceImg, state.adj, 2560);
      const ctx = fullCanvas.getContext('2d', { willReadFrequently: true });
      const imgData = ctx.getImageData(0, 0, fullCanvas.width, fullCanvas.height);
      applyPhotographicPipeline(imgData, state.adj);
      ctx.putImageData(imgData, 0, 0);

      const blob = await new Promise((resolve) => fullCanvas.toBlob(resolve, 'image/jpeg', 0.92));
      const title = els.archivePhotoTitle.value.trim() || state.sourceName;
      const theme = els.archivePhotoTheme.value;
      const note = els.archivePhotoNote.value.trim();

      await savePhotoToArchive({
        title,
        theme,
        note,
        blob,
        filename: `${title}.jpg`,
      });
      await refreshArchive();
      els.saveArchiveDialog.close();
      els.stageStatus.textContent = `Salvata nell'archivio (${getThemeLabel(theme)})`;
    } finally {
      els.saveArchiveSubmitBtn.disabled = false;
      els.saveArchiveSubmitBtn.textContent = 'Salva nell\'archivio';
    }
  });

  // Drag & drop files directly into Archive view
  ['dragenter', 'dragover'].forEach((evt) => {
    els.archiveView.addEventListener(evt, (e) => {
      e.preventDefault();
    });
  });
  els.archiveView.addEventListener('drop', async (e) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    const targetTheme = state.archiveFilterTheme === 'all' ? 'altro' : state.archiveFilterTheme;
    for (const file of files) {
      const title = file.name.replace(/\.[^.]+$/, '') || 'Foto';
      await savePhotoToArchive({ title, theme: targetTheme, blob: file, filename: file.name });
    }
    await refreshArchive();
  });

  // Global Ctrl+V paste support (from Google Photos, Drive, or any image copied to clipboard)
  window.addEventListener('paste', async (e) => {
    if (e.target.matches('input, textarea')) return;
    const items = Array.from(e.clipboardData?.items || []);
    const imgItem = items.find((it) => it.type.startsWith('image/'));
    if (!imgItem) return;

    const blob = imgItem.getAsFile();
    if (!blob) return;
    e.preventDefault();

    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    const file = new File([blob], `incollata_${stamp}.png`, { type: blob.type || 'image/png' });

    if (state.view === 'archive') {
      const targetTheme = state.archiveFilterTheme === 'all' ? 'altro' : state.archiveFilterTheme;
      await savePhotoToArchive({
        title: `Foto ${stamp}`,
        theme: targetTheme,
        blob: file,
        filename: file.name,
      });
      await refreshArchive();
    } else {
      loadPhotoFile(file);
    }
  });

  // Object Removal (Brush Mask + Local Inpainting)
  const applyObjectRemoval = async () => {
    if (!state.sourceImg || state.removeStrokes.length === 0) return;

    els.removeApplyBtn.disabled = true;
    els.removeApplyBtn.textContent = 'Rimozione in corso…';
    els.stageStatus.textContent = 'Ricostruzione sfondo in corso…';
    await new Promise((r) => setTimeout(r, 25));

    try {
      pushHistorySnapshot();
      // Bake current geometry up to 2400px long edge so removal is crisp and fast
      const workCanvas = renderGeometryToCanvas(state.sourceImg, state.adj, 2400);
      const changed = inpaintCanvasWithStrokes(workCanvas, state.removeStrokes);

      if (changed) {
        const bakedUrl = workCanvas.toDataURL('image/png');
        const cleanedImg = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = reject;
          im.src = bakedUrl;
        });
        state.sourceImg = cleanedImg;
        // Geometry was already baked into cleanedImg; reset geometry transforms while keeping all light/color/style sliders
        state.adj.rotate = 0;
        state.adj.straighten = 0;
        state.adj.flipH = false;
        state.adj.flipV = false;
        state.adj.crop = { x: 0, y: 0, w: 1, h: 1 };
        state.adj.aspect = 'free';
      }

      state.removeStrokes = [];
      els.stageStatus.textContent = 'Oggetto rimosso · Puoi annullare con Ctrl+Z';
      syncControlsFromState();
      scheduleRender();
    } finally {
      els.removeApplyBtn.textContent = 'Rimuovi selezione';
      syncControlsFromState();
    }
  };

  els.brushSizeInput.addEventListener('input', () => {
    state.brushSizePx = Number(els.brushSizeInput.value);
    els.brushSizeVal.textContent = `${state.brushSizePx} px`;
  });

  els.removeClearBtn.addEventListener('click', () => {
    state.removeStrokes = [];
    syncControlsFromState();
    redrawMaskOverlay();
  });

  els.removeApplyBtn.addEventListener('click', applyObjectRemoval);

  const getMaskPoint = (e) => {
    const rect = els.maskCanvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
      longCss: Math.max(rect.width, rect.height),
    };
  };

  els.maskCanvas.addEventListener('pointerdown', (e) => {
    if (state.activeTab !== 'remove' || !state.sourceImg) return;
    e.preventDefault();
    state.isPaintingMask = true;
    els.maskCanvas.setPointerCapture(e.pointerId);
    const pt = getMaskPoint(e);
    const radiusNorm = (state.brushSizePx * 0.5) / Math.max(1, pt.longCss);
    state.removeStrokes.push({ points: [{ x: pt.x, y: pt.y }], radiusNorm });
    syncControlsFromState();
    redrawMaskOverlay();
  });

  els.maskCanvas.addEventListener('pointermove', (e) => {
    if (!state.isPaintingMask) return;
    const pt = getMaskPoint(e);
    const current = state.removeStrokes[state.removeStrokes.length - 1];
    if (current) {
      current.points.push({ x: pt.x, y: pt.y });
      redrawMaskOverlay();
    }
  });

  const finishStroke = () => {
    if (!state.isPaintingMask) return;
    state.isPaintingMask = false;
    if (els.removeAutoApply.checked && state.removeStrokes.length > 0) {
      applyObjectRemoval();
    }
  };
  els.maskCanvas.addEventListener('pointerup', finishStroke);
  els.maskCanvas.addEventListener('pointercancel', finishStroke);

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (!state.sourceImg || e.target.matches('input, textarea, select')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (e.key === '\\') {
      e.preventDefault();
      state.compareMode = !state.compareMode;
      syncControlsFromState();
      updateSplitVisuals();
    }
  });
}

initAuthGate(() => initStudio());
