/* ─────────────────────────────────────────────────────────────────────────────
   layout.js — Five layout engines.
   Each returns [{id, x, y}] in field coordinates (0…FIELD_W × 0…FIELD_H).
   Thumbnails are THUMB_BOX × THUMB_BOX in bounding-box terms.

   Exports (global): FIELD_W, FIELD_H, computeLayout(images, mode)
   ───────────────────────────────────────────────────────────────────────────── */

'use strict';

const FIELD_W  = 3000;
const FIELD_H  = 2200;
const THUMB_BOX = 130; // layout bounding box per thumbnail (incl. label + gap)

// ─── DISPATCHER ───────────────────────────────────────────────────────────────

function computeLayout(images, mode) {
  if (!images.length) return [];
  switch (mode) {
    case 'COLOR_FLOW':     return colorFlowLayout(images);
    case 'LIGHT_MAP':      return lightMapLayout(images);
    case 'SHAPE_GRID':     return shapeGridLayout(images);
    case 'VISUAL_DENSITY': return visualDensityLayout(images);
    case 'MOOD_CLUSTERS':  return moodClustersLayout(images);
    default:               return colorFlowLayout(images);
  }
}

// ─── HELPERS ──────────────────────────────────────────────────────────────────

function clampX(v) { return Math.max(40, Math.min(FIELD_W - THUMB_BOX - 40, v)); }
function clampY(v) { return Math.max(40, Math.min(FIELD_H - THUMB_BOX - 40, v)); }

// Arrange a group as a centred grid inside an allocated lane centre cx
function gridArrange(group, cx, availW) {
  const gap  = 18;
  const cell = THUMB_BOX + gap;
  const cols = Math.max(1, Math.min(Math.floor(availW / cell), Math.ceil(Math.sqrt(group.length))));
  const rows = Math.ceil(group.length / cols);
  const totalW = cols * cell - gap;
  const totalH = rows * cell - gap;
  const startX = cx - totalW / 2;
  const startY = FIELD_H / 2 - totalH / 2;

  return group.map((img, i) => ({
    id: img.id,
    x: startX + (i % cols) * cell,
    y: startY + Math.floor(i / cols) * cell
  }));
}

// ─── 1. COLOR FLOW ────────────────────────────────────────────────────────────
// Warm hues (left) → cool hues (right).
// Y position encodes saturation offset + organic sine-wave scatter.

function colorFlowLayout(images) {
  const sorted = [...images].sort((a, b) => a.analysis.avgHue - b.analysis.avgHue);
  const margin = 180;
  const availW = FIELD_W - margin * 2;
  const cy = FIELD_H / 2;

  return sorted.map((img, i) => {
    const t = sorted.length > 1 ? i / (sorted.length - 1) : 0.5;
    const x = margin + t * availW - THUMB_BOX / 2;
    // organic vertical scatter: sine wave + saturation bias
    const wave  = Math.sin(i * 2.27) * 190 + Math.cos(i * 3.83) * 95;
    const satBias = (img.analysis.saturation - 0.4) * 260;
    const y = cy - THUMB_BOX / 2 + wave + satBias;
    return { id: img.id, x: clampX(x), y: clampY(y) };
  });
}

// ─── 2. LIGHT MAP ─────────────────────────────────────────────────────────────
// Dark (top-left) → bright (bottom-right) diagonal.
// Off-diagonal scatter keeps dense collections readable.

function lightMapLayout(images) {
  const sorted = [...images].sort((a, b) => a.analysis.brightness - b.analysis.brightness);
  const pad = 190;

  return sorted.map((img, i) => {
    const t  = sorted.length > 1 ? i / (sorted.length - 1) : 0.5;
    const bx = pad + t * (FIELD_W - pad * 2) - THUMB_BOX / 2;
    const by = pad + t * (FIELD_H - pad * 2) - THUMB_BOX / 2;
    // scatter perpendicular to the diagonal
    const scatter = Math.sin(i * 2.1) * 85 + Math.cos(i * 1.6) * 105;
    return {
      id:  img.id,
      x:   clampX(bx + scatter * 0.5),
      y:   clampY(by - scatter * 0.5)
    };
  });
}

// ─── 3. SHAPE GRID ────────────────────────────────────────────────────────────
// Three labelled lanes: portrait | square | landscape

function shapeGridLayout(images) {
  const groups = {
    portrait:  images.filter(img => img.analysis.orientation === 'portrait'),
    square:    images.filter(img => img.analysis.orientation === 'square'),
    landscape: images.filter(img => img.analysis.orientation === 'landscape'),
  };
  const laneW = FIELD_W / 3;
  const centres = { portrait: laneW * 0.5, square: laneW * 1.5, landscape: laneW * 2.5 };

  const result = [];
  for (const [orient, group] of Object.entries(groups)) {
    if (!group.length) continue;
    result.push(...gridArrange(group, centres[orient], laneW * 0.88));
  }
  return result;
}

// ─── 4. VISUAL DENSITY ────────────────────────────────────────────────────────
// Sparse (left) → busy (right), sine-wave vertical scatter.

function visualDensityLayout(images) {
  const sorted = [...images].sort((a, b) => a.analysis.density - b.analysis.density);
  const margin = 180;
  const availW = FIELD_W - margin * 2;
  const cy = FIELD_H / 2;

  return sorted.map((img, i) => {
    const t = sorted.length > 1 ? i / (sorted.length - 1) : 0.5;
    const x = margin + t * availW - THUMB_BOX / 2;
    const y = cy - THUMB_BOX / 2 + Math.sin(i * 3.14) * (FIELD_H * 0.34);
    return { id: img.id, x: clampX(x), y: clampY(y) };
  });
}

// ─── 5. MOOD CLUSTERS ─────────────────────────────────────────────────────────
// Each AI mood becomes its own pile, piles arranged in a grid of lanes.
// Cell size adapts to the actual largest image in the pile so big panoramic
// images don't end up stacked on top of each other.

const MOOD_ORDER = [
  'Serene', 'Intimate', 'Nostalgic', 'Joyful',
  'Playful', 'Urban', 'Wild', 'Dramatic', 'Other'
];

function moodClustersLayout(images) {
  // Group by AI cluster, fall back to rule-based mood, then 'Other'
  const groups = {};
  images.forEach(img => {
    const key = img.analysis.aiMood?.cluster || img.analysis.mood?.label || 'Other';
    (groups[key] = groups[key] || []).push(img);
  });

  const present = Object.keys(groups);
  const ordered = [
    ...MOOD_ORDER.filter(m => present.includes(m)),
    ...present.filter(m => !MOOD_ORDER.includes(m))
  ];
  if (!ordered.length) return [];

  // Sort each pile by hue so it reads as a small colour-flow inside the pile
  ordered.forEach(m => groups[m].sort((a, b) => a.analysis.avgHue - b.analysis.avgHue));

  // Pile grid: at most 3 piles per row, generous spacing
  const n = ordered.length;
  const cols = Math.min(3, Math.ceil(Math.sqrt(n)));
  const rows = Math.ceil(n / cols);

  const marginX = 180;
  const marginY = 200;
  const laneW = (FIELD_W - marginX * 2) / cols;
  const laneH = (FIELD_H - marginY * 2) / rows;

  const result = [];
  ordered.forEach((mood, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = marginX + laneW * (col + 0.5);
    const cy = marginY + laneH * (row + 0.5);
    // Reserve a small top strip inside the lane for a label/visual breath
    result.push(...arrangePile(groups[mood], cx, cy + 30, laneW * 0.82, laneH * 0.72));
  });
  return result;
}

// Pile arrangement that sizes each cell from the largest image actually present,
// so wide panoramic thumbnails don't overlap each other.
function arrangePile(group, cx, cy, availW, availH) {
  const maxW = Math.max(...group.map(img => img.displayW || THUMB_BOX));
  const maxH = Math.max(...group.map(img => (img.displayW || THUMB_BOX) / (img.analysis.aspectRatio || 1)));
  const gap  = 22;
  const cellW = Math.max(THUMB_BOX, maxW) + gap;
  const cellH = Math.max(THUMB_BOX, maxH) + gap;

  const maxCols = Math.max(1, Math.floor(availW / cellW));
  const cols = Math.max(1, Math.min(maxCols, Math.ceil(Math.sqrt(group.length))));
  const rows = Math.ceil(group.length / cols);
  const totalW = cols * cellW - gap;
  const totalH = rows * cellH - gap;
  const startX = cx - totalW / 2;
  const startY = cy - totalH / 2;

  return group.map((img, i) => ({
    id: img.id,
    x: clampX(startX + (i % cols) * cellW),
    y: clampY(startY + Math.floor(i / cols) * cellH)
  }));
}
