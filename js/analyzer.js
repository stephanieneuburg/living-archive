/* ─────────────────────────────────────────────────────────────────────────────
   analyzer.js — Canvas pixel analysis for every loaded image.
   Exports (global): analyzeImage(imgEl, id), computeNearest(id, all, n)
   ───────────────────────────────────────────────────────────────────────────── */

'use strict';

const SAMPLE_RES = 96; // max edge length for the analysis canvas

// ─── COLOUR MATH ──────────────────────────────────────────────────────────────

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      case b: h = ((r - g) / d + 4) / 6; break;
    }
  }
  return [h * 360, s, l];
}

function hslToRgbString(h, s, l) {
  s = Math.max(0, Math.min(1, s));
  l = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  let r, g, b;
  if      (h < 60)  { r = c; g = x; b = 0; }
  else if (h < 120) { r = x; g = c; b = 0; }
  else if (h < 180) { r = 0; g = c; b = x; }
  else if (h < 240) { r = 0; g = x; b = c; }
  else if (h < 300) { r = x; g = 0; b = c; }
  else              { r = c; g = 0; b = x; }
  return `rgb(${Math.round((r + m) * 255)},${Math.round((g + m) * 255)},${Math.round((b + m) * 255)})`;
}

// ─── MAIN ANALYSIS ────────────────────────────────────────────────────────────

function analyzeImage(imgEl) {
  // Scale down to SAMPLE_RES for fast pixel sampling
  const scale = Math.min(1, SAMPLE_RES / Math.max(imgEl.naturalWidth, imgEl.naturalHeight, 1));
  const sw = Math.max(1, Math.round(imgEl.naturalWidth  * scale));
  const sh = Math.max(1, Math.round(imgEl.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width  = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(imgEl, 0, 0, sw, sh);

  let data;
  try {
    data = ctx.getImageData(0, 0, sw, sh).data;
  } catch (_) {
    return fallbackAnalysis(imgEl);
  }

  const total = sw * sh;
  let sumL = 0, sumS = 0;
  let warmPx = 0, coolPx = 0, neutralPx = 0;
  const hueBuckets = new Array(36).fill(0); // 10° each
  const lumValues  = [];
  let hueVecX = 0, hueVecY = 0, coloredPx = 0;

  for (let i = 0; i < data.length; i += 4) {
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    sumL += l;
    sumS += s;
    lumValues.push(l);

    if (s > 0.12) {
      coloredPx++;
      hueBuckets[Math.min(35, Math.floor(h / 10))]++;
      const rad = (h * Math.PI) / 180;
      hueVecX += Math.cos(rad);
      hueVecY += Math.sin(rad);
      if      (h < 70 || h > 310)         warmPx++;
      else if (h > 150 && h < 290)         coolPx++;
      else                                  neutralPx++;
    }
  }

  const avgBrightness = sumL / total;
  const avgSaturation = sumS / total;

  // Circular mean → average hue (handles hue wrap-around correctly)
  const avgHue = coloredPx > 0
    ? ((Math.atan2(hueVecY / coloredPx, hueVecX / coloredPx) * 180 / Math.PI) + 360) % 360
    : 0;

  // Dominant hue = centre of the most populated 10° bucket
  const maxBucketIdx  = hueBuckets.indexOf(Math.max(...hueBuckets));
  const dominantHue   = maxBucketIdx * 10 + 5;

  // Dominant colour swatch: use dominant hue, moderate saturation + brightness
  const dominantColor = hslToRgbString(
    dominantHue,
    Math.min(1, avgSaturation * 1.4 + 0.04),
    Math.max(0.22, Math.min(0.76, avgBrightness))
  );

  // Warm / cool score (0 = fully cool, 1 = fully warm)
  const classified = warmPx + coolPx + neutralPx;
  const warmScore  = classified > 0 ? warmPx / classified : 0.5;

  // Visual density = normalised std-dev of luminance (high variance → busy image)
  const variance = lumValues.reduce((acc, v) => acc + (v - avgBrightness) ** 2, 0) / total;
  const density  = Math.min(1, Math.sqrt(variance) * 3.6);

  // Orientation
  const ar = imgEl.naturalWidth / imgEl.naturalHeight;
  const orientation = ar < 0.8 ? 'portrait' : ar > 1.25 ? 'landscape' : 'square';

  return {
    avgHue:       Math.round(avgHue),
    dominantHue:  Math.round(dominantHue),
    dominantColor,
    brightness:   +avgBrightness.toFixed(3),
    saturation:   +avgSaturation.toFixed(3),
    density:      +density.toFixed(3),
    warmScore:    +warmScore.toFixed(3),
    orientation,
    aspectRatio:  +ar.toFixed(2),
    mood:         getMood(avgBrightness, avgSaturation, density),
    aiMood:       null
  };
}

// Fallback when canvas read fails (CORS edge-case)
function fallbackAnalysis(imgEl) {
  const ar = imgEl.naturalWidth / imgEl.naturalHeight;
  return {
    avgHue: 0, dominantHue: 0,
    dominantColor: 'rgb(140,140,136)',
    brightness: 0.5, saturation: 0.08, density: 0.3, warmScore: 0.5,
    orientation: ar < 0.8 ? 'portrait' : ar > 1.25 ? 'landscape' : 'square',
    aspectRatio: +ar.toFixed(2),
    mood: { label: 'neutral', reason: 'pixel analysis unavailable' },
    aiMood: null
  };
}

// ─── MOOD CLASSIFICATION ──────────────────────────────────────────────────────

function getMood(b, s, d) {
  if (b > 0.72 && s < 0.22)  return { label: 'soft',     reason: 'bright tones with low saturation' };
  if (b < 0.28)               return { label: 'dark',     reason: 'predominantly dark tonality' };
  if (s > 0.52 && d > 0.50)  return { label: 'loud',     reason: 'high saturation and visual complexity' };
  if (s > 0.48 && d < 0.28)  return { label: 'vivid',    reason: 'saturated colour with minimal detail' };
  if (d > 0.60)               return { label: 'dense',    reason: 'high visual complexity and fine detail' };
  if (d < 0.18 && s < 0.28)  return { label: 'calm',     reason: 'minimal detail and muted tones' };
  if (s < 0.20)               return { label: 'neutral',  reason: 'desaturated, near-monochrome palette' };
  return                             { label: 'balanced', reason: 'moderate contrast and saturation' };
}

// ─── NEAREST NEIGHBOUR ────────────────────────────────────────────────────────

function computeNearest(targetId, allImages, count) {
  count = count || 6;
  const target = allImages.find(img => img.id === targetId);
  if (!target || !target.analysis) return [];
  const a = target.analysis;

  return allImages
    .filter(img => img.id !== targetId && img.analysis)
    .map(img => {
      const b = img.analysis;
      // 5-dimensional Euclidean distance in normalised feature space
      const dist = Math.sqrt(
        ((a.avgHue    - b.avgHue)    / 360) ** 2 +
        (a.brightness - b.brightness) ** 2 +
        (a.saturation - b.saturation) ** 2 +
        (a.density    - b.density)    ** 2 +
        (a.warmScore  - b.warmScore)  ** 2
      );
      return { id: img.id, dist };
    })
    .sort((x, y) => x.dist - y.dist)
    .slice(0, count)
    .map(item => item.id);
}
