/* ─────────────────────────────────────────────────────────────────────────────
   server.js — Zero-dependency static server + Pinterest helpers.

   Replaces `npx serve .`. Requires Node 18+ (uses the global fetch()).

   Routes:
     GET /                       → static files (index.html, css/, js/)
     GET /api/pinterest?board=…  → scrape a board, return { images: [url, …] }
     GET /api/img?url=…          → proxy an i.pinimg.com image with CORS headers
                                    so the browser canvas stays untainted.

   Run:  npm start   (or: node server.js)   then open http://localhost:8080
   ───────────────────────────────────────────────────────────────────────────── */

'use strict';

const http = require('http');
const fs   = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;
const ROOT = __dirname;
const MAX_IMAGES = 100;  // Pinterest cap so analysis + layout stay smooth
const ARENA_MAX  = 200;  // Are.na channels can be huge — cap collected images

// Hosts the /api/img proxy is allowed to fetch (never a general open proxy).
// images.are.na is Are.na's resizer (most blocks); the cloudfront host is its
// underlying image storage, used by the few blocks without a resized variant.
const PROXY_HOSTS = new Set([
  'i.pinimg.com',
  'images.are.na',
  'd2w9rnfcy7mm78.cloudfront.net',
]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg':  'image/svg+xml',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico':  'image/x-icon',
};

// Pretend to be a real browser — Pinterest serves little useful HTML otherwise.
const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
                '(KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

// ─── HELPERS ────────────────────────────────────────────────────────────────

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

// Pinterest serves the same image at /236x/, /474x/, /564x/, /736x/, /originals/.
// Upgrade to 736x for better pixel analysis without the weight of originals.
function upgradePinUrl(url) {
  return url.replace(
    /\/(?:\d+x\d*|originals)\//,
    '/736x/'
  );
}

// True only for actual pin images. Pins use a single-dimension size token
// (236x, 474x, 736x, 1200x, …) or "originals". Anything else — profile pictures /
// avatars (…_RS, square NxN like 136x136), odd UI crops, video poster frames
// (videos/…) — is excluded.
function isPinImage(url) {
  const token = (url.split('i.pinimg.com/')[1] || '').split('/')[0];
  return /^\d+x$/.test(token) || token === 'originals';
}

// A board page mixes the board's own pins with "More ideas", related pins and ads,
// which are indistinguishable in the rendered HTML. The board's *own* pins are the
// only thing in its RSS feed (…/user/board.rss), so we fetch that instead.
function boardToRssUrl(boardUrl) {
  const segs = boardUrl.pathname.split('/').filter(Boolean).slice(0, 2); // user/board
  return `https://www.pinterest.com/${segs.join('/')}.rss`;
}

// Extract pin image URLs from the RSS feed (each <item> embeds an escaped <img>).
function extractPinImages(feed) {
  // The feed HTML-escapes the <img> markup (&quot; etc.); URLs themselves are clean
  // (no &, <, >), so excluding those chars is enough to isolate each URL.
  const re = /https:\/\/i\.pinimg\.com\/[^"'\\\s)<>&]+?\.(?:jpg|jpeg|png|webp|gif)/gi;
  const found = feed.match(re) || [];
  const seen = new Set();
  const out = [];
  for (const raw of found) {
    if (!isPinImage(raw)) continue;       // skip avatars / profile pics / video posters
    const url = upgradePinUrl(raw);
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(url);
    if (out.length >= MAX_IMAGES) break;
  }
  return out;
}

// ─── /api/pinterest ───────────────────────────────────────────────────────────

async function handlePinterest(req, res, query) {
  const board = query.get('board');
  if (!board) return sendJson(res, 400, { error: 'Missing ?board= parameter' });

  let boardUrl;
  try {
    boardUrl = new URL(board);
  } catch {
    return sendJson(res, 400, { error: 'Invalid board URL' });
  }
  if (!/(^|\.)pinterest\.[a-z.]+$/i.test(boardUrl.hostname)) {
    return sendJson(res, 400, { error: 'URL must be a pinterest.com board link' });
  }
  if (boardUrl.pathname.split('/').filter(Boolean).length < 2) {
    return sendJson(res, 400, { error: 'Please paste a full board URL, e.g. pinterest.com/user/board' });
  }

  const rssUrl = boardToRssUrl(boardUrl);
  let feed;
  try {
    const resp = await fetch(rssUrl, { headers: BROWSER_HEADERS, redirect: 'follow' });
    if (!resp.ok) {
      return sendJson(res, 502, { error: `Pinterest returned ${resp.status} for that board's feed` });
    }
    feed = await resp.text();
  } catch (e) {
    return sendJson(res, 502, { error: 'Could not reach Pinterest: ' + e.message });
  }

  const images = extractPinImages(feed);
  if (!images.length) {
    return sendJson(res, 404, {
      error: 'No pins found. The board may be private, empty, or use a non-standard URL.',
    });
  }
  return sendJson(res, 200, { images });
}

// ─── /api/arena ─────────────────────────────────────────────────────────────────
// Are.na has a clean public JSON API (no auth/bot-blocking for public channels), so
// we page through the channel's contents and collect image blocks. Returns
// { images: [{ url, title }, …] } — title is used as the thumbnail label.

// Accept a full are.na URL (are.na/user/channel-slug) or a bare slug.
function arenaSlug(input) {
  const v = input.trim().replace(/\/+$/, '');
  if (/are\.na/i.test(v)) {
    const segs = v.split('?')[0].split('/').filter(Boolean);
    return segs[segs.length - 1] || '';
  }
  return v;
}

async function handleArena(req, res, query) {
  const channel = query.get('channel');
  if (!channel) return sendJson(res, 400, { error: 'Missing ?channel= parameter' });
  const slug = arenaSlug(channel);
  if (!slug) return sendJson(res, 400, { error: 'Could not read an Are.na channel from that URL' });

  const per = 100;
  const images = [];
  let page = 1;
  try {
    while (images.length < ARENA_MAX) {
      const api = `https://api.are.na/v2/channels/${encodeURIComponent(slug)}/contents?per=${per}&page=${page}`;
      const resp = await fetch(api, { headers: { 'User-Agent': 'living-archive', 'Accept': 'application/json' } });
      if (resp.status === 404) return sendJson(res, 404, { error: 'Are.na channel not found — is it public?' });
      if (!resp.ok)            return sendJson(res, 502, { error: `Are.na returned ${resp.status}` });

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
      if (contents.length < per) break;     // last page (contents endpoint has no total_pages)
      page++;
    }
  } catch (e) {
    return sendJson(res, 502, { error: 'Could not reach Are.na: ' + e.message });
  }

  if (!images.length) return sendJson(res, 404, { error: 'That channel has no images.' });
  return sendJson(res, 200, { images });
}

// ─── /api/img (CORS image proxy) ────────────────────────────────────────────

async function handleImageProxy(req, res, query) {
  const target = query.get('url');
  if (!target) return sendJson(res, 400, { error: 'Missing ?url= parameter' });

  let imgUrl;
  try {
    imgUrl = new URL(target);
  } catch {
    return sendJson(res, 400, { error: 'Invalid image URL' });
  }
  // Not an open proxy — only the known image CDNs are allowed.
  if (!PROXY_HOSTS.has(imgUrl.hostname)) {
    return sendJson(res, 403, { error: 'Only i.pinimg.com and images.are.na images may be proxied' });
  }

  try {
    const resp = await fetch(imgUrl.href, { headers: BROWSER_HEADERS, redirect: 'follow' });
    if (!resp.ok || !resp.body) {
      return sendJson(res, 502, { error: `Image fetch failed (${resp.status})` });
    }
    res.writeHead(200, {
      'Content-Type': resp.headers.get('content-type') || 'image/jpeg',
      'Cache-Control': 'public, max-age=86400',
      'Access-Control-Allow-Origin': '*',
    });
    const buf = Buffer.from(await resp.arrayBuffer());
    res.end(buf);
  } catch (e) {
    return sendJson(res, 502, { error: 'Image proxy error: ' + e.message });
  }
}

// ─── STATIC FILES ─────────────────────────────────────────────────────────────

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';

  // Resolve and confine to ROOT (no path traversal)
  const filePath = path.normalize(path.join(ROOT, rel));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}

// ─── ROUTER ─────────────────────────────────────────────────────────────────

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const { pathname, searchParams } = url;

  if (pathname === '/api/pinterest') return void handlePinterest(req, res, searchParams);
  if (pathname === '/api/arena')     return void handleArena(req, res, searchParams);
  if (pathname === '/api/img')       return void handleImageProxy(req, res, searchParams);
  return serveStatic(req, res, pathname);
});

server.listen(PORT, () => {
  console.log(`Living Archive → http://localhost:${PORT}`);
});
