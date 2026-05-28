/* ─────────────────────────────────────────────────────────────────────────────
   llm-moods.js — Transformers.js CLIP zero-shot mood classification.
   Model: Xenova/clip-vit-base-patch32
   ───────────────────────────────────────────────────────────────────────────── */

import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

const MOODS = [
  { label: 'a serene peaceful landscape with soft light',  cluster: 'Serene',    phrase: 'Serene & peaceful'  },
  { label: 'calm still water or misty nature scene',       cluster: 'Serene',    phrase: 'Still & misty'      },
  { label: 'golden hour sunset with warm colours',         cluster: 'Serene',    phrase: 'Golden hour'        },
  { label: 'wild animals in their natural habitat',        cluster: 'Wild',      phrase: 'Wildlife'           },
  { label: 'dramatic mountain or forest wilderness',       cluster: 'Wild',      phrase: 'Wilderness'         },
  { label: 'powerful ocean waves or stormy weather',       cluster: 'Wild',      phrase: 'Raw nature'         },
  { label: 'joyful people laughing and celebrating',       cluster: 'Joyful',    phrase: 'Celebration'        },
  { label: 'happy smiling faces in bright daylight',       cluster: 'Joyful',    phrase: 'Happiness'          },
  { label: 'colorful festive scene full of energy',        cluster: 'Joyful',    phrase: 'Colorful & festive' },
  { label: 'close-up portrait of a person or face',        cluster: 'Intimate',  phrase: 'Portrait'           },
  { label: 'tender family or couple moment',               cluster: 'Intimate',  phrase: 'Tender moment'      },
  { label: 'solitary person in quiet reflection',          cluster: 'Intimate',  phrase: 'Solitude'           },
  { label: 'urban city street with buildings and cars',    cluster: 'Urban',     phrase: 'City street'        },
  { label: 'modern architecture glass and steel',          cluster: 'Urban',     phrase: 'Architecture'       },
  { label: 'busy market or crowd in urban setting',        cluster: 'Urban',     phrase: 'Urban life'         },
  { label: 'vintage old objects with worn textures',       cluster: 'Nostalgic', phrase: 'Vintage'            },
  { label: 'rustic traditional wooden rural setting',      cluster: 'Nostalgic', phrase: 'Rustic'             },
  { label: 'abandoned decaying historic place',            cluster: 'Nostalgic', phrase: 'Forgotten'          },
  { label: 'dark moody scene with strong shadows',         cluster: 'Dramatic',  phrase: 'Dark & moody'       },
  { label: 'intense silhouette with stark contrast',       cluster: 'Dramatic',  phrase: 'High contrast'      },
  { label: 'stormy sky lightning or dramatic weather',     cluster: 'Dramatic',  phrase: 'Stormy'             },
  { label: 'children playing games or outdoor sport',      cluster: 'Playful',   phrase: 'Play & sport'       },
  { label: 'colourful toys flowers or cheerful patterns',  cluster: 'Playful',   phrase: 'Bright & playful'   },
  { label: 'people dancing or having fun at a party',      cluster: 'Playful',   phrase: 'Fun & dance'        },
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
