/* ─────────────────────────────────────────────────────────────────────────────
   arena.js — Fetch an Are.na channel's image blocks directly from the browser.

   Are.na's public JSON API (api.are.na/v2) sends `Access-Control-Allow-Origin: *`,
   and so do the images on images.are.na — so the whole flow runs front-end with no
   server. We page through the channel's contents and collect image blocks. main.js
   loads each image with crossOrigin="anonymous", which keeps the canvas untainted
   for pixel analysis + CLIP without any proxy.

   Exports (global): fetchArenaChannel(channelUrl) → Promise<{url, title}[]>
   ───────────────────────────────────────────────────────────────────────────── */

'use strict';

const ARENA_MAX = 200;   // channels can be huge — cap collected images
const ARENA_PER = 100;   // page size for the contents endpoint

// Accept a full are.na URL (are.na/user/channel-slug) or a bare slug.
function arenaSlug(input) {
  const v = (input || '').trim().replace(/\/+$/, '');
  if (/are\.na/i.test(v)) {
    const segs = v.split('?')[0].split('/').filter(Boolean);
    return segs[segs.length - 1] || '';
  }
  return v;
}

async function fetchArenaChannel(channelUrl) {
  const slug = arenaSlug(channelUrl);
  if (!slug) throw new Error('Could not read an Are.na channel from that URL.');

  const images = [];
  let page = 1;

  while (images.length < ARENA_MAX) {
    const api = `https://api.are.na/v2/channels/${encodeURIComponent(slug)}/contents?per=${ARENA_PER}&page=${page}`;
    const resp = await fetch(api, { headers: { 'Accept': 'application/json' } });
    if (resp.status === 404) throw new Error('Are.na channel not found — is it public?');
    if (!resp.ok)            throw new Error(`Are.na returned ${resp.status}`);

    const json = await resp.json();
    const contents = Array.isArray(json.contents) ? json.contents : [];
    if (!contents.length) break;

    for (const b of contents) {
      const img = b && b.image;
      const url = img && (img.display || img.large || img.original || {}).url;
      if (!url) continue;                 // skip non-image blocks (text, links, …)
      images.push({ url, title: b.title || b.generated_title || img.filename || '' });
      if (images.length >= ARENA_MAX) break;
    }
    if (contents.length < ARENA_PER) break; // last page (no total_pages on this endpoint)
    page++;
  }

  return images;
}

window.fetchArenaChannel = fetchArenaChannel;
