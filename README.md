# Living Archive

An experimental, spatial visual-discovery interface for image collections. Not a
standard gallery — instead of opening one file at a time in a folder tree, Living
Archive arranges a whole folder of images into an interactive **atlas**: swarms,
clusters, and gradients that surface the relationships *between* images so you can
browse, compare, and notice patterns.

Drop a folder of images and the tool analyses every image in the browser, then lays
them out spatially according to the sort mode you pick. Switching modes triggers a
"POP" animation — all thumbnails re-formate smoothly into the new arrangement.

## Features

- **Drag-and-drop / folder upload** — analysis runs entirely client-side; nothing is uploaded to a server.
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

Pure client-side: vanilla JavaScript (no build step, no bundler, no ES module
graph for app code), HTML, and CSS. External libraries are loaded from CDN:

- [D3](https://d3js.org/) — utility helpers
- [anime.js](https://animejs.com/) — the "POP" layout transitions
- [Transformers.js](https://github.com/huggingface/transformers.js) — in-browser CLIP model (`Xenova/clip-vit-base-patch32`) for mood classification, running on WebGPU when available and falling back to WASM/CPU.

The CLIP model downloads once on first use and is cached by the browser thereafter.

## Running locally

The mood-analysis model is loaded as an ES module and uses browser APIs that
require an `http://` origin — opening `index.html` directly via `file://` will
disable mood clustering. Serve the folder over HTTP instead:

```bash
npm start            # runs `npx serve .`
# or
python3 -m http.server 8080
```

Then open the printed URL (e.g. http://localhost:8080) in a modern browser
(Chrome/Edge recommended for WebGPU acceleration).

## Project structure

```
living archive/
├── index.html        # Markup, CDN script tags, app shell
├── package.json      # `npm start` → npx serve .
├── css/
│   └── style.css     # All styling (editorial minimal theme, CSS variables)
└── js/
    ├── analyzer.js   # Per-image pixel analysis: color, hue, brightness, density, rule-based mood
    ├── layout.js     # Five layout engines → {id, x, y} field coordinates
    ├── inspector.js  # Slide-in inspector panel rendering
    ├── llm-moods.js  # CLIP zero-shot mood classification (ES module)
    └── main.js       # Entry point: upload, rendering, pan/zoom/rotate, mode switching
```

See [AGENTS.md](AGENTS.md) for a deeper architecture reference aimed at contributors
and AI coding agents.

## Limitations

- Runs only in the browser; no persistence between sessions.
- Mood clustering needs an HTTP origin and downloads the CLIP model on first run.
- Designed for editorial-scale collections, not tens of thousands of images.
