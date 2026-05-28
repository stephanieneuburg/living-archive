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
// D3 force simulation groups images by mood label into organic swarms.

function moodClustersLayout(images) {
  const moods    = [...new Set(images.map(img => img.analysis.aiMood?.cluster || img.analysis.mood.label))];
  const fieldCx  = FIELD_W / 2;
  const fieldCy  = FIELD_H / 2;
  const orbitR   = Math.min(FIELD_W, FIELD_H) * 0.27;

  // Place cluster attractors in a circle
  const centers = {};
  moods.forEach((mood, i) => {
    const angle = (i / moods.length) * 2 * Math.PI - Math.PI / 2;
    centers[mood] = {
      x: fieldCx + Math.cos(angle) * orbitR,
      y: fieldCy + Math.sin(angle) * orbitR
    };
  });

  // Seed each node near its cluster centre with a small random offset
  const nodes = images.map(img => {
    const c = centers[img.analysis.mood.label];
    return {
      id:   img.id,
      mood: img.analysis.aiMood?.cluster || img.analysis.mood.label,
      x:    c.x + (Math.random() - 0.5) * 100,
      y:    c.y + (Math.random() - 0.5) * 100,
    };
  });

  // Run force simulation synchronously (no rendering)
  const sim = d3.forceSimulation(nodes)
    .force('cluster',  makeClusterForce(centers, 0.22))
    .force('collide',  d3.forceCollide(THUMB_BOX / 2 + 8))
    .force('boundary', makeBoundaryForce(80, 80, FIELD_W - 80, FIELD_H - 80))
    .stop();

  for (let tick = 0; tick < 320; tick++) sim.tick();

  return nodes.map(n => ({
    id: n.id,
    x:  clampX(n.x - THUMB_BOX / 2),
    y:  clampY(n.y - THUMB_BOX / 2)
  }));
}

// Custom force: attracts each node toward its cluster centre
function makeClusterForce(centers, strength) {
  let nodes;
  function force(alpha) {
    for (const n of nodes) {
      const c = centers[n.mood];
      if (!c) continue;
      n.vx += (c.x - n.x) * strength * alpha;
      n.vy += (c.y - n.y) * strength * alpha;
    }
  }
  force.initialize = ns => { nodes = ns; };
  return force;
}

// Custom force: soft walls keep nodes within the field boundary
function makeBoundaryForce(x0, y0, x1, y1, s) {
  s = s || 0.1;
  let nodes;
  function force() {
    for (const n of nodes) {
      if (n.x < x0) n.vx += (x0 - n.x) * s;
      if (n.x > x1) n.vx += (x1 - n.x) * s;
      if (n.y < y0) n.vy += (y0 - n.y) * s;
      if (n.y > y1) n.vy += (y1 - n.y) * s;
    }
  }
  force.initialize = ns => { nodes = ns; };
  return force;
}
