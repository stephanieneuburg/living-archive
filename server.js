/* ─────────────────────────────────────────────────────────────────────────────
   server.js — Zero-dependency static file server.

   The app is fully front-end: image sources (Are.na) are fetched directly from
   the browser, and mood analysis runs locally via CLIP. This server only exists
   so the app is served over http:// (the CLIP ES module won't load from file://).
   Any static host works just as well — GitHub Pages, Netlify, `npx serve`, etc.

   Run:  npm start   (or: node server.js)   then open http://localhost:8080
   ───────────────────────────────────────────────────────────────────────────── */

'use strict';

const http = require('http');
const fs   = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;
const ROOT = __dirname;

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

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  serveStatic(req, res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`Living Archive → http://localhost:${PORT}`);
});
