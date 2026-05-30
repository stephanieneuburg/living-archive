# Living Archive

An experimental, spatial visual-discovery interface for image collections. Not a
standard gallery — instead of opening one file at a time in a folder tree, Living
Archive arranges a whole folder of images into an interactive **atlas**: swarms,
clusters, and gradients that surface the relationships *between* images so you can
browse, compare, and notice patterns.

Drop a folder of images — or paste a Pinterest board / Are.na channel link — and the
tool analyses every image in the browser, then lays them out spatially according to
the sort mode you pick. Switching modes triggers a "POP" animation — all thumbnails
re-formate smoothly into the new arrangement.

## Features

- **Drag-and-drop / folder upload** — local images are analysed entirely client-side; nothing is uploaded to a server.
- **Pinterest board import** — paste a public board URL and its pins flow into the same pipeline (via the board's RSS feed, so only the board's own pins, ~25 most recent).
- **Are.na channel import** — paste a public channel URL and its image blocks flow in via Are.na's public API (paginated, up to 200 images). One link field auto-detects which source you pasted.
  - A tiny local Node server (`server.js`) fetches the board/channel list and proxies the images, since the browser can't do either cross-origin.
- **Five sort modes:**
  - **Color** — warm hues (left) → cool hues (right), with organic vertical scatter.
  - **Light** — dark (top-left) → bright (bottom-right) diagonal.
  - **Format** — three lanes by orientation: portrait / square / landscape.
  - **Density** — sparse (left) → busy (right), based on luminance variance.
  - **Mood** — AI-driven clusters (Serene, Wild, Joyful, Intimate, Urban, Nostalgic, Dramatic, Playful) using CLIP zero-shot classification.
- **3D / 2D views** — a rotating sphere ("globe") view or a flat scatter view, toggled top-left.
- **Inspector panel** — click any image for filename, dimensions, aspect ratio, dominant color, average hue, warm/cool temperature, saturation, brightness, density, mood label, placement reason, and nearest-related images.
- **Pan / zoom / rotate** — drag to rotate (3D) or pan (2D), scroll to zoom, plus rotation position/speed sliders.

## Tech stack

Client-side vanilla JavaScript (no build step, no bundler, no ES module graph for
app code), HTML, and CSS, plus a small **zero-dependency Node server** (`server.js`)
that serves the files and handles Pinterest's cross-origin work. External browser
libraries are loaded from CDN:

- [D3](https://d3js.org/) — utility helpers
- [anime.js](https://animejs.com/) — the "POP" layout transitions
- [Transformers.js](https://github.com/huggingface/transformers.js) — in-browser CLIP model (`Xenova/clip-vit-base-patch32`) for mood classification, running on WebGPU when available and falling back to WASM/CPU.

The CLIP model downloads once on first use and is cached by the browser thereafter.

## Running locally

Requires **Node 18+** (the server uses the global `fetch`). The server is
zero-dependency, so no `npm install` is needed. The app must be served over HTTP —
opening `index.html` via `file://` disables mood clustering and Pinterest import.

```bash
npm start            # runs `node server.js`, serving on http://localhost:8080
```

Then open the printed URL in a modern browser (Chrome/Edge recommended for WebGPU
acceleration). Set `PORT` to change the port (e.g. `PORT=3000 npm start`).

### Pinterest / Are.na import

Paste a public **Pinterest board** (`pinterest.com/user/board`) or **Are.na channel**
(`are.na/user/channel`) URL into the field on the welcome screen or the top bar and
press **Load** — the source is auto-detected from the link. The server fetches the
list of images and proxies them with CORS headers so they can be pixel-analysed like
local files. Private/empty/unreachable sources surface an inline error.

- **Pinterest** uses the board's RSS feed → only the board's own pins (no ads or "more ideas"), but capped at ~25 most-recent pins (RSS has no pagination).
- **Are.na** uses the public JSON API → the channel's own blocks only, paginated up to 200 images.

## Project structure

```
living archive/
├── server.js         # Zero-dependency Node server: static files + Pinterest endpoints
├── index.html        # Markup, CDN script tags, app shell
├── package.json      # `npm start` → node server.js  (Node 18+)
├── css/
│   └── style.css     # All styling (editorial minimal theme, CSS variables)
└── js/
    ├── analyzer.js   # Per-image pixel analysis: color, hue, brightness, density, rule-based mood
    ├── layout.js     # Five layout engines → {id, x, y} field coordinates
    ├── inspector.js  # Slide-in inspector panel rendering
    ├── pinterest.js  # Client helper: fetch a board's image URLs from the server
    ├── arena.js      # Client helper: fetch an Are.na channel's image blocks from the server
    ├── llm-moods.js  # CLIP zero-shot mood classification (ES module)
    └── main.js       # Entry point: upload, Pinterest/Are.na import, rendering, pan/zoom/rotate, mode switching
```

See [AGENTS.md](AGENTS.md) for a deeper architecture reference aimed at contributors
and AI coding agents.

## Limitations

- Image analysis runs in the browser; no persistence between sessions.
- Mood clustering needs an HTTP origin and downloads the CLIP model on first run.
- Pinterest import is capped at ~25 pins (RSS feed limit); Are.na import is capped at 200 images per channel.
- Designed for editorial-scale collections, not tens of thousands of images.
