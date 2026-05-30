/* ─────────────────────────────────────────────────────────────────────────────
   arena.js — Fetch an Are.na channel's image blocks via the local server.

   Are.na has a clean public JSON API, so server.js pages through the channel and
   returns image blocks as { url, title }. main.js loads each image through
   /api/img (the CORS proxy) so canvas pixel analysis works.

   Exports (global): fetchArenaChannel(channelUrl) → Promise<{url, title}[]>
   ───────────────────────────────────────────────────────────────────────────── */

'use strict';

async function fetchArenaChannel(channelUrl) {
  const resp = await fetch('/api/arena?channel=' + encodeURIComponent(channelUrl));
  let data = {};
  try { data = await resp.json(); } catch (_) { /* fall through to error below */ }

  if (!resp.ok) {
    throw new Error(data.error || `Are.na request failed (${resp.status})`);
  }
  return Array.isArray(data.images) ? data.images : [];
}

window.fetchArenaChannel = fetchArenaChannel;
