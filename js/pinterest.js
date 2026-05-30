/* ─────────────────────────────────────────────────────────────────────────────
   pinterest.js — Fetch a Pinterest board's image URLs via the local server.

   The browser can't read a Pinterest board cross-origin, so server.js does it
   and returns a flat list of i.pinimg.com URLs. main.js then loads each image
   through /api/img (the CORS proxy) so canvas pixel analysis works.

   Exports (global): fetchPinterestBoard(boardUrl) → Promise<string[]>
   ───────────────────────────────────────────────────────────────────────────── */

'use strict';

async function fetchPinterestBoard(boardUrl) {
  const resp = await fetch('/api/pinterest?board=' + encodeURIComponent(boardUrl));
  let data = {};
  try { data = await resp.json(); } catch (_) { /* fall through to error below */ }

  if (!resp.ok) {
    throw new Error(data.error || `Pinterest request failed (${resp.status})`);
  }
  return Array.isArray(data.images) ? data.images : [];
}

window.fetchPinterestBoard = fetchPinterestBoard;
