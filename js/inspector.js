/* ─────────────────────────────────────────────────────────────────────────────
   inspector.js — Slide-in panel showing per-image stats and nearest relatives.
   Exports (global): showInspector(imgData, allImages), hideInspector()
   ───────────────────────────────────────────────────────────────────────────── */

'use strict';

function showInspector(imgData, allImages) {
  const panel = document.getElementById('inspector');
  const a     = imgData.analysis;

  // ── Preview ──────────────────────────────────────────────────────────────
  const preview = document.getElementById('insp-preview');
  preview.src = imgData.objectURL;
  preview.alt = imgData.filename;

  // ── File info ─────────────────────────────────────────────────────────────
  document.getElementById('insp-filename').textContent    = imgData.filename;
  document.getElementById('insp-dimensions').textContent  = `${imgData.naturalWidth} × ${imgData.naturalHeight}`;
  document.getElementById('insp-aspect').textContent      = a.aspectRatio;
  document.getElementById('insp-orientation').textContent = capitalise(a.orientation);

  // ── Colour ────────────────────────────────────────────────────────────────
  document.getElementById('insp-swatch').style.background = a.dominantColor;
  document.getElementById('insp-hue').textContent         = `${a.avgHue}°`;

  const wc = a.warmScore > 0.55 ? 'warm' : a.warmScore < 0.45 ? 'cool' : 'neutral';
  document.getElementById('insp-warmcool').textContent = wc;

  // ── Numeric stats ─────────────────────────────────────────────────────────
  document.getElementById('insp-saturation').textContent = pct(a.saturation);
  document.getElementById('insp-brightness').textContent = pct(a.brightness);
  document.getElementById('insp-density').textContent    = pct(a.density);

  // ── Mood & archive logic ──────────────────────────────────────────────────
  document.getElementById('insp-mood').textContent   = a.mood.label;
  document.getElementById('insp-reason').textContent = a.mood.reason;

  const mode = document.querySelector('.mode-btn.active')?.dataset.mode || '';
  document.getElementById('insp-cluster').textContent = clusterDesc(mode, a, wc);

  // ── AI Mood ───────────────────────────────────────────────────────────────
  const aiMoodBlock = document.getElementById('insp-ai-mood-block');
  if (a.aiMood) {
    document.getElementById('insp-ai-phrase').textContent  = a.aiMood.phrase;
    document.getElementById('insp-ai-cluster').textContent = a.aiMood.cluster || a.aiMood.phrase;
    aiMoodBlock.classList.remove('hidden');
  } else {
    aiMoodBlock.classList.add('hidden');
  }

  // ── Nearest related ───────────────────────────────────────────────────────
  const nearestIds = computeNearest(imgData.id, allImages, 6);
  const container  = document.getElementById('insp-nearest');
  container.innerHTML = '';

  nearestIds.forEach(id => {
    const rel = allImages.find(img => img.id === id);
    if (!rel) return;

    const wrap = document.createElement('div');
    wrap.className = 'nearest-thumb';
    wrap.title     = rel.filename;

    const img = document.createElement('img');
    img.src   = rel.objectURL;
    img.alt   = rel.filename;

    wrap.appendChild(img);
    // Clicking a related thumbnail re-inspects that image
    wrap.addEventListener('click', () => showInspector(rel, allImages));
    container.appendChild(wrap);
  });

  // ── Show panel ────────────────────────────────────────────────────────────
  panel.classList.remove('hidden');
  panel.classList.add('visible');
}

function hideInspector() {
  const panel = document.getElementById('inspector');
  panel.classList.remove('visible');
  panel.classList.add('hidden');
}

// ─── HELPERS ──────────────────────────────────────────────────────────────────

function capitalise(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function pct(v) {
  return Math.round(v * 100) + '%';
}

// Human-readable placement reason for the active sort mode
function clusterDesc(mode, a, wc) {
  switch (mode) {
    case 'COLOR_FLOW':     return `hue ${a.avgHue}° — ${wc}`;
    case 'LIGHT_MAP':      return `${pct(a.brightness)} brightness`;
    case 'SHAPE_GRID':     return `${capitalise(a.orientation)} format`;
    case 'VISUAL_DENSITY': return `${densityWord(a.density)} (${pct(a.density)})`;
    case 'MOOD_CLUSTERS':  return a.aiMood?.cluster || a.mood.label;
    default:               return a.mood.label;
  }
}

function densityWord(d) {
  if (d < 0.25) return 'sparse';
  if (d < 0.55) return 'moderate';
  return 'busy';
}
