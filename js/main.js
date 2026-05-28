/* ─────────────────────────────────────────────────────────────────────────────
   main.js — App entry point.
   Handles: upload / drag-drop, image loading, thumbnail rendering,
            pan / zoom, mode switching + "POP" animation via anime.js.

   Depends on (globals loaded before this file):
     d3, anime  — CDN
     analyzeImage, computeNearest   — analyzer.js
     FIELD_W, FIELD_H, computeLayout — layout.js
     showInspector, hideInspector    — inspector.js
   ───────────────────────────────────────────────────────────────────────────── */

'use strict';

let images      = [];          // [{id, filename, objectURL, naturalWidth, naturalHeight, analysis, z, rotation, displayW}]
let currentMode = 'COLOR_FLOW';
let rotY = 0, zoomScale = 1;
let rotSpeed = 1;           // 0 = stopped, 1 = default, 3 = fast
let isDragging3D = false, drag3DStartX = 0, drag3DStartRotY = 0;
let isPanning2D = false, pan2DStartX = 0, pan2DStartY = 0, pan2DOriginX = 0, pan2DOriginY = 0;
let panX = 0, panY = 0;
let displayMode = '3d';     // '3d' = sphere view, '2d' = flat scatter view

// Base image area in px² — width and height are derived per-image from aspect ratio
const BASE_AREA = 14400; // sqrt(14400) = 120px base for a 1:1 image

// Sphere radius in CSS px — depth comes from perspective, not manual scaling
const SPHERE_R = 500;

// Per-image animated positions — RAF reads these to drive CSS transforms.
// 3D mode: {x,y,z} = sphere-space coords (rotated by rotY in renderThumbs).
// 2D mode: {x2d,y2d} = flat layout coords.
const posCache = {}; // id → { x, y, z, x2d, y2d, opacity }

// ─── BOOT ─────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  const cw = document.getElementById('canvas-wrap');

  startRotationLoop();
  setupInteraction3D();
  setupUpload();
  setupModeButtons();
  setupViewToggle();
  document.getElementById('insp-close').addEventListener('click', hideInspector);
  setupApiKeyOverlay();

  // Rotation sliders
  document.getElementById('rot-speed').addEventListener('input', e => {
    rotSpeed = parseFloat(e.target.value);
  });
  document.getElementById('rot-position').addEventListener('input', e => {
    rotY = parseFloat(e.target.value);
  });

  // Click on empty area → close inspector
  cw.addEventListener('click', e => {
    if (!e.target.closest('.thumb') && !e.target.closest('#inspector')) {
      hideInspector();
    }
  });
});

// ─── RENDER THUMBS ──────────────────────────────────────────────────────────
// Rotates each image's sphere position by rotY in JS, then sets a pure
// translate3d — no CSS rotation on any element, so no perspective distortion.

function renderThumbs() {
  const field = document.getElementById('field');
  if (!images.length) {
    field.style.transform = displayMode === '2d'
      ? `translate(${panX}px, ${panY}px) scale(${zoomScale})`
      : `scale(${zoomScale})`;
    return;
  }
  if (displayMode === '3d') {
    field.style.transform = `scale(${zoomScale})`;
    const cosA = Math.cos(rotY * Math.PI / 180);
    const sinA = Math.sin(rotY * Math.PI / 180);
    images.forEach(img => {
      const p  = posCache[img.id];
      if (!p) return;
      const el = document.getElementById(`thumb-${img.id}`);
      if (!el) return;
      const dispH = img.displayW / img.analysis.aspectRatio;
      // Y-axis rotation of sphere position → world coords
      const wx = p.x * cosA + p.z * sinA;
      const wz = -p.x * sinA + p.z * cosA;
      el.style.transform = `translate3d(${wx - img.displayW / 2}px, ${p.y - dispH / 2}px, ${wz}px)`;
      el.style.opacity   = p.opacity;
    });
  } else {
    field.style.transform = `translate(${panX}px, ${panY}px) scale(${zoomScale})`;
    images.forEach(img => {
      const p  = posCache[img.id];
      if (!p) return;
      const el = document.getElementById(`thumb-${img.id}`);
      if (!el) return;
      el.style.transform = `translate(${p.x2d}px, ${p.y2d}px)`;
      el.style.opacity   = p.opacity;
    });
  }
}

// ─── 3D INTERACTION: DRAG-TO-ROTATE + SCROLL-TO-ZOOM ─────────────────────────

function setupInteraction3D() {
  const cw = document.getElementById('canvas-wrap');

  cw.addEventListener('mousedown', e => {
    if (e.target.closest('.thumb') || e.target.closest('#inspector')) return;
    if (displayMode === '2d') {
      isPanning2D = true;
      pan2DStartX  = e.clientX;
      pan2DStartY  = e.clientY;
      pan2DOriginX = panX;
      pan2DOriginY = panY;
    } else {
      isDragging3D = true;
      drag3DStartX  = e.clientX;
      drag3DStartRotY = rotY;
    }
    cw.classList.add('panning');
    e.preventDefault();
  });

  window.addEventListener('mousemove', e => {
    if (isPanning2D) {
      panX = pan2DOriginX + (e.clientX - pan2DStartX);
      panY = pan2DOriginY + (e.clientY - pan2DStartY);
    }
    if (isDragging3D) {
      rotY = drag3DStartRotY + (e.clientX - drag3DStartX) * 0.3;
    }
  });

  window.addEventListener('mouseup', () => {
    if (isPanning2D) {
      isPanning2D = false;
      document.getElementById('canvas-wrap').classList.remove('panning');
    }
    if (isDragging3D) {
      isDragging3D = false;
      document.getElementById('canvas-wrap').classList.remove('panning');
    }
  });

  // Scroll to zoom
  cw.addEventListener('wheel', e => {
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0006);
    zoomScale = Math.max(0.25, Math.min(3, zoomScale * factor));
  }, { passive: false });
}

// ─── AUTO-ROTATION LOOP ───────────────────────────────────────────────────────

function startRotationLoop() {
  let lastTime = performance.now();
  function loop(now) {
    const dt = Math.min(now - lastTime, 50); // cap to avoid jump on tab re-focus
    lastTime = now;
    if (!isDragging3D && displayMode === '3d') rotY += 0.015 * rotSpeed * (dt / 16.667);
    renderThumbs();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

// ─── SPHERE COORDINATE MAPPING ────────────────────────────────────────────────
// Maps a 2D layout position (field coords) to a 3D point on the sphere surface.

function layoutToSphere(x2d, y2d, imgData) {
  // x  → azimuthal angle θ: full wrap-around [-π, π]
  const theta = ((x2d / FIELD_W) * 2 - 1) * Math.PI;
  // y  → polar angle φ: from near-top to near-bottom [π/6, 5π/6]
  const phi   = (y2d / FIELD_H) * (2 * Math.PI / 3) + Math.PI / 6;
  // Slight radial scatter per image so clusters have real depth, not a flat shell
  const r     = SPHERE_R * (1 + (imgData.z - 0.5) * 0.12);
  return {
    x:  r * Math.sin(phi) * Math.sin(theta),
    y: -r * Math.cos(phi),                     // −cos → top of sphere at screen top
    z:  r * Math.sin(phi) * Math.cos(theta)    // positive Z = towards viewer
  };
}

// ─── UPLOAD & DRAG-DROP ───────────────────────────────────────────────────────

function setupUpload() {
  document.getElementById('folder-input').addEventListener('change', e => {
    handleFiles(e.target.files);
    // Reset input so re-selecting same folder fires change again
    e.target.value = '';
  });

  let dragCount = 0;
  const overlay = document.getElementById('drop-overlay');

  document.addEventListener('dragenter', e => {
    e.preventDefault();
    dragCount++;
    overlay.classList.add('visible');
  });
  document.addEventListener('dragleave', () => {
    if (--dragCount <= 0) { dragCount = 0; overlay.classList.remove('visible'); }
  });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', async e => {
    e.preventDefault();
    dragCount = 0;
    overlay.classList.remove('visible');
    const files = await resolveDropFiles(e.dataTransfer);
    if (files.length) handleFiles(files);
  });
}

// Resolve DataTransfer → flat array of image File objects (supports folder drop)
async function resolveDropFiles(dt) {
  const files = [];
  const IMG   = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;

  const processEntry = entry => new Promise(resolve => {
    if (entry.isFile) {
      entry.getFile(f => { files.push(f); resolve(); });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const read   = () => {
        reader.readEntries(async batch => {
          if (!batch.length) { resolve(); return; }
          await Promise.all(batch.map(processEntry));
          read(); // readEntries returns max 100 at a time — loop until empty
        });
      };
      read();
    } else {
      resolve();
    }
  });

  const items = [...(dt.items || [])];
  await Promise.all(items.map(item => {
    const entry = item.webkitGetAsEntry && item.webkitGetAsEntry();
    if (entry) return processEntry(entry);
    const f = item.getAsFile && item.getAsFile();
    if (f) files.push(f);
    return Promise.resolve();
  }));

  return files.filter(f => f && (f.type.startsWith('image/') || IMG.test(f.name)));
}

// ─── FILE LOADING & ANALYSIS ─────────────────────────────────────────────────

async function handleFiles(fileList) {
  const IMG   = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;
  const valid = Array.from(fileList).filter(f => f && (f.type.startsWith('image/') || IMG.test(f.name)));
  if (!valid.length) return;

  // Show loading screen
  document.getElementById('empty-state').style.display   = 'none';
  document.getElementById('loading-indicator').style.display = 'flex';

  const loaded = await Promise.all(valid.map((f, i) => loadOneImage(f, i)));
  images = loaded.filter(Boolean);

  document.getElementById('loading-indicator').style.display = 'none';
  document.getElementById('image-count').textContent = String(images.length);
  document.getElementById('app').classList.add('has-images');

  // Reset to default mode
  document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
  document.querySelector('[data-mode="COLOR_FLOW"]').classList.add('active');
  currentMode = 'COLOR_FLOW';

  buildThumbnails();
  applyLayout(currentMode, true /* initial */);

  // Kick off LLM mood analysis if a key is already stored
  const storedKey = getGeminiKey();
  if (storedKey) {
    startLLMMoodAnalysis(images, storedKey);
  }
}

function loadOneImage(file, index) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        id:           String(index),
        filename:     file.name,
        objectURL:    url,
        naturalWidth: img.naturalWidth,
        naturalHeight:img.naturalHeight,
        analysis:     analyzeImage(img),
        // z: 0 (back / small) → 1 (front / large). Random, fixed per image across all modes.
        z:            Math.random(),
        // Slight physical scatter rotation, fixed per image
        rotation:     (Math.random() - 0.5) * 9
      });
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

// ─── THUMBNAIL DOM ────────────────────────────────────────────────────────────

function buildThumbnails() {
  const field = document.getElementById('field');
  // Remove old thumbnails if re-uploading
  field.querySelectorAll('.thumb').forEach(el => el.remove());
  // Reset position cache so stale entries don't affect new images
  Object.keys(posCache).forEach(k => delete posCache[k]);

  images.forEach(img => {
    // ── Natural proportions — perspective handles depth scaling automatically ──
    const ar    = img.analysis.aspectRatio;
    const dispW = Math.round(Math.sqrt(BASE_AREA * ar));
    img.displayW = dispW;

    const wrap = document.createElement('div');
    wrap.className = 'thumb';
    wrap.id        = `thumb-${img.id}`;
    wrap.style.cssText = [
      `width:${dispW}px`,
      `opacity:0`,
      `transform:translate3d(0,0,0)`
    ].join(';');

    const imgEl = document.createElement('img');
    imgEl.src       = img.objectURL;
    imgEl.alt       = img.filename;
    imgEl.draggable = false;

    const label = document.createElement('span');
    label.className   = 'thumb-label';
    label.textContent = img.filename.replace(/\.[^.]+$/, ''); // strip extension

    wrap.append(imgEl, label);
    wrap.addEventListener('click', e => {
      e.stopPropagation();
      showInspector(img, images);
    });

    field.appendChild(wrap);
  });
}

// ─── LAYOUT + ANIMATION ───────────────────────────────────────────────────────

function applyLayout(mode, initial) {
  const targets = computeLayout(images, mode);
  const map     = Object.fromEntries(targets.map(t => [t.id, t]));

  // Shuffled stagger order — replicates anime.stagger({ from: 'random' })
  const order = images.map((_, i) => i).sort(() => Math.random() - 0.5);

  images.forEach((img, i) => {
    const t = map[img.id];
    if (!t) return;
    const dispH = img.displayW / img.analysis.aspectRatio;

    // Initialise cache entry at sphere centre on very first load
    if (!posCache[img.id]) {
      posCache[img.id] = { x: 0, y: 0, z: 0, x2d: 0, y2d: 0, opacity: 0 };
    }

    anime.remove(posCache[img.id]); // cancel any in-flight animation

    const delay    = order.indexOf(i) * (initial ? 14 : 5);
    const duration = initial ? 900 : 820;
    const easing   = initial ? 'easeOutCubic' : 'easeOutElastic(1, .58)';

    if (displayMode === '3d') {
      const sp = layoutToSphere(t.x, t.y, img);
      anime({ targets: posCache[img.id],
              x: sp.x, y: sp.y, z: sp.z, opacity: 1,
              duration, delay, easing });
    } else {
      anime({ targets: posCache[img.id],
              x2d: t.x - FIELD_W / 2 - img.displayW / 2,
              y2d: t.y - FIELD_H / 2 - dispH / 2,
              opacity: 1,
              duration, delay, easing });
    }
  });
}


// ─── LLM MOOD ANALYSIS ───────────────────────────────────────────────────────

function startLLMMoodAnalysis(imgs, apiKey) {
  const moodBtn  = document.querySelector('[data-mode="MOOD_CLUSTERS"]');
  const progress = document.getElementById('ai-progress');
  const progBar  = document.getElementById('ai-progress-bar');
  const progText = document.getElementById('ai-progress-text');

  if (moodBtn)  { moodBtn.classList.remove('mood-error'); moodBtn.classList.add('mood-processing'); }
  if (progText) progText.textContent = 'Connecting to Gemini…';
  if (progBar)  progBar.style.width = '0%';
  if (progress) progress.classList.remove('hidden');

  runLLMMoodAnalysis(
    imgs,
    apiKey,
    (done, total) => {
      if (progText) progText.textContent = `Reading moods… ${done} / ${total}`;
      if (progBar)  progBar.style.width  = `${Math.round(done / total * 100)}%`;
    },
    (status) => {
      if (progText && status) progText.textContent = status;
    }
  ).then(() => {
    if (moodBtn)  moodBtn.classList.remove('mood-processing');
    if (progress) progress.classList.add('hidden');
    if (currentMode === 'MOOD_CLUSTERS') applyLayout('MOOD_CLUSTERS', false);
  }).catch(err => {
    if (moodBtn)  moodBtn.classList.remove('mood-processing');
    if (progress) progress.classList.add('hidden');
    if (err.isAuthError) {
      if (moodBtn) moodBtn.classList.add('mood-error');
      const inp  = document.getElementById('api-key-input');
      const desc = document.querySelector('.api-key-desc');
      if (inp)  inp.value = '';
      if (desc) desc.textContent = `Key error: ${err.message} — paste a valid Gemini key and try again.`;
      document.getElementById('api-key-overlay').classList.remove('hidden');
      setTimeout(() => { if (inp) inp.focus(); }, 60);
    } else if (err.isNetworkError) {
      if (moodBtn) moodBtn.classList.add('mood-error');
      const inp  = document.getElementById('api-key-input');
      const desc = document.querySelector('.api-key-desc');
      if (inp)  inp.value = getGeminiKey();
      if (desc) desc.textContent = `Connection failed: ${err.message}

This usually happens when the file is opened directly (file://). Try running a local server instead:
  python3 -m http.server 8080

Then open http://localhost:8080 in your browser.`;
      document.getElementById('api-key-overlay').classList.remove('hidden');
    } else {
      console.warn('LLM mood analysis failed:', err);
    }
  });
}

// ─── API KEY OVERLAY ──────────────────────────────────────────────────────────

function setupApiKeyOverlay() {
  const overlay    = document.getElementById('api-key-overlay');
  const input      = document.getElementById('api-key-input');
  const confirm    = document.getElementById('api-key-confirm');
  const cancel     = document.getElementById('api-key-cancel');
  const clearBtn   = document.getElementById('clear-api-key');
  const clearStored = document.getElementById('api-key-clear-stored');

  confirm.addEventListener('click', () => {
    const key = input.value.trim();
    if (!key) return;
    setGeminiKey(key);
    overlay.classList.add('hidden');
    input.value = '';
    const desc = overlay.querySelector('.api-key-desc');
    if (desc) desc.textContent = 'A free Google AI key lets the archive read the actual mood of your images — not just pixel values, but what they feel like. Your key is stored locally in the browser and never sent anywhere else.';
    const moodBtnConfirm = document.querySelector('[data-mode="MOOD_CLUSTERS"]');
    if (moodBtnConfirm) moodBtnConfirm.classList.remove('mood-error');
    startLLMMoodAnalysis(images, key);
    document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
    const moodBtn = document.querySelector('[data-mode="MOOD_CLUSTERS"]');
    if (moodBtn) moodBtn.classList.add('active');
    currentMode = 'MOOD_CLUSTERS';
    applyLayout('MOOD_CLUSTERS', false);
  });

  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') confirm.click();
    if (e.key === 'Escape') cancel.click();
  });

  cancel.addEventListener('click', () => {
    overlay.classList.add('hidden');
    input.value = '';
  });

  if (clearStored) {
    clearStored.addEventListener('click', () => {
      clearGeminiKey();
      input.value = '';
      input.placeholder = 'Paste your Gemini API key here';
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      // Open the key overlay so user can view / update their key
      const existing = localStorage.getItem('living-archive-gemini-key') || '';
      const inp = document.getElementById('api-key-input');
      if (inp) inp.value = existing;
      document.getElementById('api-key-overlay').classList.remove('hidden');
      setTimeout(() => { if (inp) inp.focus(); }, 60);
    });
  }
}

// Called from Mood button click when no key is stored
function promptForApiKey() {
  const overlay = document.getElementById('api-key-overlay');
  const input   = document.getElementById('api-key-input');
  if (input) input.value = localStorage.getItem('living-archive-gemini-key') || '';
  overlay.classList.remove('hidden');
  setTimeout(() => { if (input) input.focus(); }, 60);
}

// ─── MODE BUTTONS ─────────────────────────────────────────────────────────────

// ─── DISPLAY MODE TOGGLE ────────────────────────────────────────────────────

function setDisplayMode(dm) {
  displayMode = dm;
  document.querySelectorAll('#view-toggle button').forEach(b => {
    b.classList.toggle('active', b.dataset.view === dm);
  });
  document.getElementById('bottom-controls').style.display = dm === '2d' ? 'none' : '';
  applyLayout(currentMode, false);
}

function setupViewToggle() {
  document.querySelectorAll('#view-toggle button').forEach(btn => {
    btn.addEventListener('click', () => setDisplayMode(btn.dataset.view));
  });
}

function setupModeButtons() {
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!images.length) return;
      // Mood button: prompt for API key if not set and analysis hasn't run yet
      if (btn.dataset.mode === 'MOOD_CLUSTERS' && !getGeminiKey() && !images.some(img => img.analysis.aiMood)) {
        promptForApiKey();
        return;
      }
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentMode = btn.dataset.mode;
      applyLayout(currentMode, false);
    });
  });
}
