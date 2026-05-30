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
  setupInteraction();
  setupUpload();
  setupModeButtons();
  setupViewToggle();
  document.getElementById('insp-close').addEventListener('click', hideInspector);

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

  // Pre-load CLIP model in the background so it's ready when images arrive
  if (typeof window.preloadMoodModel === 'function') window.preloadMoodModel();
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

// ─── INTERACTION: DRAG-TO-ROTATE/PAN + ZOOM (mouse, touch, pinch) ─────────────
// Unified via Pointer Events so mouse, pen and touch share one code path.
//   1 pointer  → rotate (3D) / pan (2D)
//   2 pointers → pinch-zoom (+ two-finger pan in 2D via midpoint)
//   wheel      → zoom (desktop / trackpad)

function setupInteraction() {
  const cw = document.getElementById('canvas-wrap');

  // Live pointer positions, keyed by pointerId. size === 2 means pinch.
  const pointers = new Map();
  let pinchStartDist = 0, pinchStartZoom = 1;
  let pinchMidStartX = 0, pinchMidStartY = 0, pinchPanOriginX = 0, pinchPanOriginY = 0;

  const ZOOM_MIN = 0.25, ZOOM_MAX = 3;
  const clampZoom = z => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));

  const twoPointers = () => [...pointers.values()];
  const pinchDist = () => {
    const [a, b] = twoPointers();
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const pinchMid = () => {
    const [a, b] = twoPointers();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };

  function beginDrag(x, y) {
    if (displayMode === '2d') {
      isPanning2D  = true;
      pan2DStartX  = x;     pan2DStartY  = y;
      pan2DOriginX = panX;  pan2DOriginY = panY;
    } else {
      isDragging3D    = true;
      drag3DStartX    = x;
      drag3DStartRotY = rotY;
    }
  }

  function beginPinch() {
    isPanning2D = false;          // suspend single-pointer drag during pinch
    isDragging3D = false;
    pinchStartDist  = pinchDist();
    pinchStartZoom  = zoomScale;
    const m = pinchMid();
    pinchMidStartX  = m.x;  pinchMidStartY = m.y;
    pinchPanOriginX = panX; pinchPanOriginY = panY;
  }

  cw.addEventListener('pointerdown', e => {
    if (e.target.closest('.thumb') || e.target.closest('#inspector')) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1)      beginDrag(e.clientX, e.clientY);
    else if (pointers.size === 2) beginPinch();
    cw.classList.add('panning');
    e.preventDefault();
  });

  window.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size >= 2) {
      // Pinch-zoom relative to the gesture's starting spread
      if (pinchStartDist > 0) {
        zoomScale = clampZoom(pinchStartZoom * (pinchDist() / pinchStartDist));
      }
      // Two-finger pan in 2D follows the midpoint
      if (displayMode === '2d') {
        const m = pinchMid();
        panX = pinchPanOriginX + (m.x - pinchMidStartX);
        panY = pinchPanOriginY + (m.y - pinchMidStartY);
      }
      return;
    }

    if (isPanning2D) {
      panX = pan2DOriginX + (e.clientX - pan2DStartX);
      panY = pan2DOriginY + (e.clientY - pan2DStartY);
    } else if (isDragging3D) {
      rotY = drag3DStartRotY + (e.clientX - drag3DStartX) * 0.3;
    }
  });

  function releasePointer(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      // Dropped from pinch to single pointer — resume drag from the one that remains
      const [p] = twoPointers();
      beginDrag(p.x, p.y);
    } else if (pointers.size === 0) {
      isPanning2D = false;
      isDragging3D = false;
      cw.classList.remove('panning');
    }
  }
  window.addEventListener('pointerup', releasePointer);
  window.addEventListener('pointercancel', releasePointer);

  // Scroll / trackpad to zoom (desktop)
  cw.addEventListener('wheel', e => {
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0006);
    zoomScale = clampZoom(zoomScale * factor);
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

  // Kick off local mood analysis immediately — no API key needed
  startMoodAnalysis(images);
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


// ─── MOOD ANALYSIS (ml5.js Darknet) ────────────────────────────────────────────────

function startMoodAnalysis(imgs) {
  const moodBtn  = document.querySelector('[data-mode="MOOD_CLUSTERS"]');
  const progress = document.getElementById('ai-progress');
  const progBar  = document.getElementById('ai-progress-bar');
  const progText = document.getElementById('ai-progress-text');

  if (typeof window.runMoodAnalysis !== 'function') {
    console.warn('[mood] BLIP unavailable — open the project via a local HTTP server, not file://');
    if (moodBtn) { moodBtn.classList.remove('mood-processing'); moodBtn.classList.add('mood-error'); }
    if (progress) {
      progress.classList.remove('hidden');
      if (progText) progText.textContent = 'Mood AI needs a local server — run: python3 -m http.server 8080';
      setTimeout(() => progress.classList.add('hidden'), 5000);
    }
    return;
  }

  if (moodBtn)  { moodBtn.classList.remove('mood-error'); moodBtn.classList.add('mood-processing'); }
  if (progBar)  progBar.style.width = '0%';
  if (progress) progress.classList.remove('hidden');

  runMoodAnalysis(
    imgs,
    (done, total) => {
      if (progText) progText.textContent = `Classifying… ${done} / ${total}`;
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
    console.warn('Mood analysis failed:', err);
  });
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
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentMode = btn.dataset.mode;
      applyLayout(currentMode, false);
    });
  });
}
