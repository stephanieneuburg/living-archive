/* ─────────────────────────────────────────────────────────────────────────────
   llm-moods.js — Transformers.js CLIP zero-shot mood classification.
   Model: Xenova/clip-vit-base-patch32
   16 short labels (2 per cluster) — concise phrasing works best with CLIP.
   ───────────────────────────────────────────────────────────────────────────── */

import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

// Short, concrete descriptions — CLIP was trained on brief natural captions,
// so concise labels outperform long compound sentences.
const MOODS = [
  { label: 'a serene peaceful landscape with soft light',   cluster: 'Serene',    phrase: 'Serene & peaceful'  },
  { label: 'calm still water or golden sunset',             cluster: 'Serene',    phrase: 'Golden & calm'      },
  { label: 'wild animals in their natural habitat',         cluster: 'Wild',      phrase: 'Wildlife'           },
  { label: 'dramatic mountain or forest wilderness',        cluster: 'Wild',      phrase: 'Wilderness'         },
  { label: 'people laughing and celebrating together',      cluster: 'Joyful',    phrase: 'Celebration'        },
  { label: 'happy smiling faces in bright sunlight',        cluster: 'Joyful',    phrase: 'Happiness'          },
  { label: 'close-up portrait of a person or face',         cluster: 'Intimate',  phrase: 'Portrait'           },
  { label: 'tender family or couple moment',                cluster: 'Intimate',  phrase: 'Tender moment'      },
  { label: 'city street with buildings and cars',           cluster: 'Urban',     phrase: 'City street'        },
  { label: 'modern architecture glass and concrete',        cluster: 'Urban',     phrase: 'Architecture'       },
  { label: 'old vintage objects with worn textures',        cluster: 'Nostalgic', phrase: 'Vintage'            },
  { label: 'rustic wooden rural abandoned place',           cluster: 'Nostalgic', phrase: 'Rustic & forgotten' },
  { label: 'dark moody scene with strong shadows',          cluster: 'Dramatic',  phrase: 'Dark & moody'       },
  { label: 'dramatic silhouette or stormy sky',             cluster: 'Dramatic',  phrase: 'Stormy'             },
  { label: 'children playing outdoor games or sport',       cluster: 'Playful',   phrase: 'Play & sport'       },
  { label: 'colorful flowers patterns or festive scene',    cluster: 'Playful',   phrase: 'Colorful & playful' },
];

const LABEL_TO_MOOD = Object.fromEntries(MOODS.map(m => [m.label, m]));
const LABELS = MOODS.map(m => m.label);

let _classifier = null;
let _loadPromise = null;

async function resolveDevice() {
  if (!navigator.gpu) return 'wasm';
  try {
    const adapter = await navigator.gpu.requestAdapter();
    return adapter ? 'webgpu' : 'wasm';
  } catch {
    return 'wasm';
  }
}

async function loadClassifier(onStatus) {
  const device = await resolveDevice();
  if (onStatus) onStatus(`Loading CLIP on ${device === 'webgpu' ? 'GPU ⚡' : 'CPU'}…`);

  return pipeline(
    'zero-shot-image-classification',
    'Xenova/clip-vit-base-patch32',
    {
      device,
      progress_callback: (p) => {
        if (p.status === 'downloading' && onStatus) {
          const pct = p.progress != null ? ` ${Math.round(p.progress)}%` : '';
          onStatus(`Downloading CLIP model${pct} — cached after first run`);
        }
      }
    }
  );
}

function getClassifier(onStatus) {
  if (_classifier) return Promise.resolve(_classifier);
  if (!_loadPromise) _loadPromise = loadClassifier(onStatus).then(c => { _classifier = c; return c; });
  return _loadPromise;
}

window.preloadMoodModel = () => getClassifier(null).catch(() => {});

async function classifyOne(classifier, img) {
  const imgEl = document.querySelector(`#thumb-${img.id} img`);
  if (!imgEl) return null;
  try {
    const results = await classifier(imgEl.src, LABELS);
    const top = results[0];
    console.log(`[clip] ${img.filename}: "${top?.label}" (${top?.score?.toFixed(3)})`);
    return top || null;
  } catch (e) {
    console.error(`[clip] error for ${img.filename}:`, e);
    return null;
  }
}

async function runMoodAnalysis(images, onProgress, onStatus) {
  const classifier = await getClassifier(onStatus);
  if (onStatus) onStatus(null);

  const total = images.length;
  let done = 0;

  for (const img of images) {
    const top = await classifyOne(classifier, img);
    const mood = top ? LABEL_TO_MOOD[top.label] : null;
    img.analysis.aiMood = mood ? { phrase: mood.phrase, cluster: mood.cluster } : null;
    done++;
    if (onProgress) onProgress(done, total);
  }

  // Merge singleton clusters into 'Other' so layout has meaningful groups
  const counts = {};
  images.forEach(img => { const c = img.analysis.aiMood?.cluster; if (c) counts[c] = (counts[c] || 0) + 1; });
  images.forEach(img => {
    if (img.analysis.aiMood && counts[img.analysis.aiMood.cluster] < 2) img.analysis.aiMood.cluster = 'Other';
  });
}

window.runMoodAnalysis = runMoodAnalysis;
