# Living Archive

A spatial visual discovery tool. Drop in a folder of images (or import an Are.na
channel) and they arrange themselves on an interactive 3-D sphere — sortable by
colour, light, format, density, and AI-detected mood.

![status](https://img.shields.io/badge/status-prototype-blue)

Drop a folder of images — or paste an Are.na channel link — and the tool analyses
every picture in your browser, then arranges them on a rotatable 3-D sphere you can
sort five different ways.

## Features

- **Local-first analysis** — every image is analysed in the browser canvas; nothing is uploaded.
- **Are.na channel import** — paste a channel URL to pull in its image blocks (up to 200), entirely front-end.
- **Five sort modes** — Color, Light, Format, Density, and Mood.
- **AI mood clustering** — a CLIP model (Xenova/clip-vit-base-patch32) runs locally via Transformers.js to tag each image with a mood, then groups them.
- **3-D sphere + 2-D grid** — toggle between an orbiting sphere and a flat scatter layout.
- **Inspector** — click any image for dimensions, dominant colour, saturation/brightness, mood, and nearest visual neighbours.

## Quick start

```bash
npm start      # → http://localhost:8080
```

No build step, no dependencies. `npm start` runs a small zero-dependency Node
static server (`server.js`).

> **Why a server?** Only to serve the files over `http://`. The mood model
> (`js/llm-moods.js`) is an ES module that won't load from `file://`. Are.na's API
> and images both send open CORS headers, so the import itself is pure front-end —
> any static host (GitHub Pages, Netlify, `npx serve`) works just as well.

## How it works

1. **Ingest** — images come from a folder upload, a drag-and-drop, or an Are.na channel.
2. **Analyse** — each image is drawn to an offscreen canvas; `analyzer.js` extracts colour, brightness, saturation, and density.
3. **Layout** — `layout.js` maps each image's traits to a position for the active sort mode.
4. **Render** — `main.js` projects the 2-D layout onto a 3-D sphere and animates transitions with `anime.js`.
5. **Mood** — `llm-moods.js` lazy-loads a CLIP model and tags each image; mood clusters become a sort mode.

## Are.na import

Paste a public **Are.na channel** (`are.na/user/channel`, or just the slug). The
browser fetches the channel's contents directly from `api.are.na/v2`, paging through
image blocks (capped at 200). Images load with `crossOrigin="anonymous"` straight
from `images.are.na`, which keeps the analysis canvas untainted — no proxy needed.

## Notes

- First mood analysis downloads the CLIP model (~50 MB) and caches it; later runs are fast. Works best in Chrome/Edge (WebGPU); falls back to CPU.
- Opening `index.html` via `file://` disables mood clustering (the ES-module model needs `http://`). Are.na import works either way, but serve over `http://` for the full experience.

## Project structure

```
living-archive/
├── index.html        # Markup + module/script load order
├── server.js         # Zero-dependency Node static file server
├── css/
│   └── style.css     # All styles (dark, editorial, monospace accents)
└── js/
    ├── analyzer.js   # Canvas pixel analysis → colour, brightness, saturation, density
    ├── layout.js     # Positioning math for each sort mode
    ├── inspector.js  # Side-panel detail view + nearest-neighbour search
    ├── arena.js      # Front-end fetch of an Are.na channel's image blocks (api.are.na)
    ├── llm-moods.js  # CLIP mood classification (Transformers.js, WebGPU/CPU)
    └── main.js       # Entry point: upload, Are.na import, rendering, pan/zoom/rotate, mode switching
```

## Tech

- Vanilla JS (no framework, no build), ES-module CLIP via Transformers.js
- D3 (color/scale helpers) + anime.js (transitions), both via CDN
- Zero-dependency Node static server

## License

Prototype / educational use.
