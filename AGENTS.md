# AGENTS.md

Architecture and conventions reference for Living Archive. Read this before making
changes so edits match the existing structure.

## What this project is

A zero-build, client-side web app that lays out images as an interactive spatial
atlas. All image analysis happens in the browser. Images come either from a local
folder or from a Pinterest board (the latter via a small zero-dependency Node
server, `server.js`). See [README.md](README.md) for the user-facing overview.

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
js/llm-moods.js    → (module) sets window.runMoodAnalysis, window.preloadMoodModel
js/main.js         → entry point, depends on all of the above
```

`server.js` runs in Node (not loaded by the browser) and is the only non-browser
file. It serves the static files and exposes two endpoints:
- `GET /api/pinterest?board=<url>` → `{ images: [pinUrl, …] }` (scrapes the board HTML for `i.pinimg.com` URLs, upgrades them to `/736x/`, caps at ~100).
- `GET /api/img?url=<i.pinimg.com url>` → streams the image with `Access-Control-Allow-Origin: *`. Restricted to `i.pinimg.com` (not an open proxy).

### File responsibilities

| File | Role | Public surface |
|------|------|----------------|
| `js/analyzer.js` | Canvas pixel analysis per image: HSL conversion, average/dominant hue, brightness, saturation, luminance-variance density, warm/cool score, orientation, rule-based mood. | `analyzeImage(imgEl)`, `computeNearest(targetId, allImages, count)` |
| `js/layout.js` | Five pure layout engines, each returning `[{id, x, y}]` in field coordinates (`0…FIELD_W` × `0…FIELD_H`). | `FIELD_W`, `FIELD_H`, `computeLayout(images, mode)` |
| `js/inspector.js` | Renders the slide-in inspector panel and the nearest-related thumbnails. | `showInspector(imgData, allImages)`, `hideInspector()` |
| `js/pinterest.js` | Thin client: calls the server's `/api/pinterest` and returns the board's image URLs. | `window.fetchPinterestBoard(boardUrl)` |
| `js/llm-moods.js` | CLIP zero-shot mood classification via Transformers.js; assigns `analysis.aiMood = {phrase, cluster}`; merges singleton clusters into `Other`. | `window.runMoodAnalysis(images, onProgress, onStatus)`, `window.preloadMoodModel()` |
| `js/main.js` | App state and orchestration: folder upload/drag-drop, Pinterest import, image loading, thumbnail DOM, the rAF render loop, pan/zoom/rotate interaction, 3D-sphere mapping, mode switching + `anime.js` "POP" transitions. | — (boots on `DOMContentLoaded`) |
| `server.js` | Node-only: static file server + Pinterest board scrape + CORS image proxy. | `/api/pinterest`, `/api/img` |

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
- **Two ingest paths, one pipeline:** `handleFiles` (local) and `handlePinterestBoard` (remote) both build a plain array of image records and hand it to `finishIngest(loaded)`, which does the shared work (`buildThumbnails` → `applyLayout` → `startMoodAnalysis`). Add new sources by producing that record shape and calling `finishIngest`, not by duplicating the tail.
- **CORS / canvas:** Pinterest images are loaded with `img.crossOrigin = 'anonymous'` (set **before** `src`) via the `/api/img` proxy. This is what keeps the analysis canvas untainted so `getImageData()` works. If either the crossOrigin attribute or the proxy's `Access-Control-Allow-Origin` is dropped, every Pinterest image silently degrades to `fallbackAnalysis()` (fake neutral stats) — verify real color/brightness values in the inspector after changes here.

## Gotchas

- Adding a new sort mode means: a `data-mode` button in `index.html`, a `case` in `computeLayout` (`layout.js`), a new layout function, and a branch in `clusterDesc` (`inspector.js`).
- Pinterest board scraping (`server.js`) is **best-effort** — it regexes `i.pinimg.com` URLs out of the board HTML, which breaks if Pinterest changes markup or the board is private/empty. The endpoint returns a non-200 + `{error}` in those cases; `handlePinterestBoard` shows it via `.pinterest-error`.
- `isPinImage()` filters the scrape down to real pins by **size token**: it keeps `^\d+x$` (e.g. `736x`) and `originals`, and drops avatars/profile pics (`…_RS`, square `NxN` like `136x136`) and video posters (`videos/…`). If pins ever stop appearing, check whether Pinterest changed its size-token format before widening this rule.
- `/api/img` is host-restricted to `i.pinimg.com` on purpose — don't widen it into an open proxy.
- Mood labels/clusters are defined in the `MOODS` array in `llm-moods.js`; `MOOD_ORDER` in `layout.js` controls cluster pile ordering. Keep cluster names in sync between the two.
- `computeNearest` uses a 5-dimensional Euclidean distance over normalised features — keep new features normalised to comparable ranges if you extend it.
- Re-uploading clears old thumbnails and `posCache` in `buildThumbnails`; preserve that reset if you touch loading.

## Git / commits

- Default and main branch: `main`.
- Commit or push only when asked.
