# AGENTS.md

Architecture and conventions reference for Living Archive. Read this before making
changes so edits match the existing structure.

## What this project is

A zero-build, client-side web app that lays out images as an interactive spatial
atlas. All image analysis happens in the browser. Images come from a local folder, a
Pinterest board, or an Are.na channel (the remote sources go through a small
zero-dependency Node server, `server.js`). See [README.md](README.md) for the
user-facing overview.

## Running & verifying

There is **no build step and no test suite**. Requires **Node 18+** (the server uses
global `fetch`); the server is zero-dependency, so no `npm install`. To run:

```bash
npm start                  # node server.js → http://localhost:8080
```

Then open the served URL in a browser. **Always serve over HTTP** (not `file://`):
the mood model (`js/llm-moods.js`) is an ES module, and Pinterest import needs the
server's API endpoints. Under `file://` both degrade and show an error hint in the UI.

To verify a change, load a folder of images (and/or paste a public Pinterest board
URL) and exercise the affected mode / panel manually. Watch the browser console —
`analyzer`, `clip`, `mood`, and `[pinterest]` logs are intentional and useful.

## Module layout & loading order

App scripts are **plain (non-module) scripts** loaded in a fixed order in
`index.html`; they communicate through **globals on `window`**, not `import`. The
single exception is `js/llm-moods.js`, which is `type="module"` because it imports
Transformers.js from a CDN. Load order (do not reorder casually):

```
CDN: d3, anime.js
js/analyzer.js     → defines analyzeImage(), computeNearest()
js/layout.js       → defines FIELD_W, FIELD_H, computeLayout()
js/inspector.js    → defines showInspector(), hideInspector()
js/pinterest.js    → defines window.fetchPinterestBoard()
js/arena.js        → defines window.fetchArenaChannel()
js/llm-moods.js    → (module) sets window.runMoodAnalysis, window.preloadMoodModel
js/main.js         → entry point, depends on all of the above
```

`server.js` runs in Node (not loaded by the browser) and is the only non-browser
file. It serves the static files and exposes three endpoints:
- `GET /api/pinterest?board=<url>` → `{ images: [pinUrl, …] }`. Fetches the board's **RSS feed** (`…/user/board.rss`) — only the board's own pins, no ads/"more ideas" — then keeps real-pin size tokens and upgrades them to `/736x/` (capped at `MAX_IMAGES`). RSS has no pagination, so this is ~25 max.
- `GET /api/arena?channel=<url>` → `{ images: [{ url, title }, …] }`. Pages through Are.na's public JSON API (`api.are.na/v2/channels/<slug>/contents`), collecting image blocks up to `ARENA_MAX` (200). No auth/bot-blocking.
- `GET /api/img?url=<url>` → streams the image with `Access-Control-Allow-Origin: *`. Host-restricted to the `PROXY_HOSTS` set (`i.pinimg.com`, `images.are.na`) — not an open proxy.

### File responsibilities

| File | Role | Public surface |
|------|------|----------------|
| `js/analyzer.js` | Canvas pixel analysis per image: HSL conversion, average/dominant hue, brightness, saturation, luminance-variance density, warm/cool score, orientation, rule-based mood. | `analyzeImage(imgEl)`, `computeNearest(targetId, allImages, count)` |
| `js/layout.js` | Five pure layout engines, each returning `[{id, x, y}]` in field coordinates (`0…FIELD_W` × `0…FIELD_H`). | `FIELD_W`, `FIELD_H`, `computeLayout(images, mode)` |
| `js/inspector.js` | Renders the slide-in inspector panel and the nearest-related thumbnails. | `showInspector(imgData, allImages)`, `hideInspector()` |
| `js/pinterest.js` | Thin client: calls the server's `/api/pinterest` and returns the board's image URLs. | `window.fetchPinterestBoard(boardUrl)` |
| `js/arena.js` | Thin client: calls the server's `/api/arena` and returns the channel's `{url, title}` image blocks. | `window.fetchArenaChannel(channelUrl)` |
| `js/llm-moods.js` | CLIP zero-shot mood classification via Transformers.js; assigns `analysis.aiMood = {phrase, cluster}`; merges singleton clusters into `Other`. | `window.runMoodAnalysis(images, onProgress, onStatus)`, `window.preloadMoodModel()` |
| `js/main.js` | App state and orchestration: folder upload/drag-drop, Pinterest/Are.na import, image loading, thumbnail DOM, the rAF render loop, pan/zoom/rotate interaction, 3D-sphere mapping, mode switching + `anime.js` "POP" transitions. | — (boots on `DOMContentLoaded`) |
| `server.js` | Node-only: static file server + Pinterest RSS fetch + Are.na API fetch + CORS image proxy. | `/api/pinterest`, `/api/arena`, `/api/img` |

## Core data model

`main.js` holds the canonical `images` array. Each entry:

```js
{
  id,            // String(index)
  filename,
  objectURL,     // local: URL.createObjectURL(file)  ·  Pinterest: /api/img?url=… (CORS-safe proxy)
  naturalWidth, naturalHeight,
  analysis,      // see below
  z,             // 0..1 random depth, fixed per image across all modes
  rotation,      // small fixed scatter rotation
  displayW       // computed render width (set in buildThumbnails)
}
```

`analysis` (from `analyzeImage`, later augmented by mood AI):

```js
{
  avgHue, dominantHue, dominantColor,   // color
  brightness, saturation, density,      // 0..1 normalised
  warmScore,                            // 0 cool … 1 warm
  orientation,                          // 'portrait' | 'square' | 'landscape'
  aspectRatio,
  mood: { label, reason },              // rule-based, always present
  aiMood: { phrase, cluster } | null    // CLIP result, filled in asynchronously
}
```

## Key conventions

- **Coordinate spaces:** layout engines work in a fixed virtual field (`FIELD_W` × `FIELD_H`). `main.js` maps those to either the sphere (`layoutToSphere`) in 3D mode or flat translated coords in 2D mode.
- **Rendering:** a single `requestAnimationFrame` loop (`startRotationLoop` → `renderThumbs`) reads `posCache` (`id → {x,y,z,x2d,y2d,opacity}`) and writes `transform`/`opacity`. Animations mutate `posCache` entries via `anime()`; the loop just paints. Don't set transforms directly outside this flow.
- **No CSS rotation on thumbnails** — sphere rotation is computed in JS and applied as a pure `translate3d` so perspective doesn't distort the images. Preserve this.
- **Mode switching** re-runs `computeLayout` and re-animates via `applyLayout(mode, initial)`. `initial=true` is the first-load entrance (longer, ease-out); `false` is the snappier "POP".
- **Mood is progressive:** rule-based `mood` is available immediately; `aiMood` fills in asynchronously. The `MOOD_CLUSTERS` layout falls back `aiMood.cluster → mood.label → 'Other'`. If you re-layout while still in mood mode, call `applyLayout('MOOD_CLUSTERS', false)` after analysis completes (see `startMoodAnalysis`).
- **Styling** lives entirely in `css/style.css`. Use the existing CSS custom properties (`:root`) — colors, spacing, `--topbar-h`, `--panel-w`, `--thumb`, fonts, `--ease-out`. The aesthetic is intentionally minimal/editorial; keep chrome quiet.
- **Vanilla DOM only** — `document.getElementById` / `querySelector`, no framework. Match the existing `'use strict'` files, section-comment banners, and naming style.
- **Many sources, one pipeline:** `handleFiles` (local) and `ingestRemote` (Pinterest/Are.na) both build a plain array of image records and hand it to `finishIngest(loaded)`, which does the shared work (`buildThumbnails` → `applyLayout` → `startMoodAnalysis`). A pasted link goes through `handleSourceLink`, which auto-detects the source by host and calls `handlePinterestBoard`/`handleArenaChannel`; both delegate to `ingestRemote` with a `fetch` + `toItem` adapter. Add new remote sources by writing those two adapters, not by duplicating the flow.
- **CORS / canvas:** remote images are loaded with `img.crossOrigin = 'anonymous'` (set **before** `src`) via the `/api/img` proxy. This is what keeps the analysis canvas untainted so `getImageData()` works. If either the crossOrigin attribute or the proxy's `Access-Control-Allow-Origin` is dropped, every remote image silently degrades to `fallbackAnalysis()` (fake neutral stats) — verify real color/brightness values in the inspector after changes here. New remote image hosts must be added to `PROXY_HOSTS` in `server.js`.

## Gotchas

- Adding a new sort mode means: a `data-mode` button in `index.html`, a `case` in `computeLayout` (`layout.js`), a new layout function, and a branch in `clusterDesc` (`inspector.js`).
- Pinterest uses the board **RSS feed** (`boardToRssUrl`), which returns only the board's own pins but is capped at ~25 (no pagination). Getting more accurately needs a headless browser — the internal board-feed API is bot-blocked (403). The endpoint returns a non-200 + `{error}` on private/empty boards; errors surface via `.source-error`.
- `isPinImage()` filters the RSS images to real pins by **size token**: keeps `^\d+x$` (e.g. `736x`) and `originals`, drops avatars/profile pics (`…_RS`, square `NxN` like `136x136`) and video posters (`videos/…`).
- Are.na's contents endpoint has **no `total_pages`** in the response, so `handleArena` paginates until it sees a short page (`contents.length < per`) or hits `ARENA_MAX`. Non-image blocks (text/link/media) are skipped — only blocks with an `image` object are kept.
- `/api/img` is host-restricted via `PROXY_HOSTS` on purpose — don't widen it into an open proxy. Add a host there (not elsewhere) when introducing a new image source.
- Mood labels/clusters are defined in the `MOODS` array in `llm-moods.js`; `MOOD_ORDER` in `layout.js` controls cluster pile ordering. Keep cluster names in sync between the two.
- `computeNearest` uses a 5-dimensional Euclidean distance over normalised features — keep new features normalised to comparable ranges if you extend it.
- Re-uploading clears old thumbnails and `posCache` in `buildThumbnails`; preserve that reset if you touch loading.

## Git / commits

- Default and main branch: `main`.
- Commit or push only when asked.
