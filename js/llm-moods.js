/* ─────────────────────────────────────────────────────────────────────────────
   llm-moods.js — Gemini 2.0 Flash vision analysis for poetic mood labelling.
   Exports (global): runLLMMoodAnalysis, getGeminiKey, setGeminiKey, clearGeminiKey
   ───────────────────────────────────────────────────────────────────────────── */

'use strict';

// ── Paste your Gemini key here to skip the manual-entry overlay entirely ──────
const DEFAULT_GEMINI_KEY = '';

const GEMINI_KEY_STORAGE = 'living-archive-gemini-key';
const GEMINI_ENDPOINT    = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
const LLM_SAMPLE_RES     = 512;  // max edge for image sent to Gemini

// Free tier: 15 requests/minute → one slot every 4.2 s
// (The slot allocator below serialises requests without blocking concurrency.)
const REQUEST_SLOT_MS = 4200;
let _nextSlotAt = 0;

// ─── KEY HELPERS ──────────────────────────────────────────────────────────────

function getGeminiKey() {
  // Priority: hardcoded constant > localStorage
  return DEFAULT_GEMINI_KEY || localStorage.getItem(GEMINI_KEY_STORAGE) || '';
}

function setGeminiKey(key) {
  localStorage.setItem(GEMINI_KEY_STORAGE, key.trim());
}

function clearGeminiKey() {
  localStorage.removeItem(GEMINI_KEY_STORAGE);
}

// ─── RATE-LIMIT SLOT ALLOCATOR ────────────────────────────────────────────────
// Each call claims the next free time slot, then waits until that moment.
// Guarantees ≤15 requests/min even with many concurrent callers.

async function claimSlot() {
  const now  = Date.now();
  const slot = Math.max(now, _nextSlotAt);
  _nextSlotAt = slot + REQUEST_SLOT_MS;
  if (slot > now) await new Promise(r => setTimeout(r, slot - now));
}

// ─── IMAGE → BASE64 ───────────────────────────────────────────────────────────

function imageToBase64(imgEl) {
  const scale = Math.min(1, LLM_SAMPLE_RES / Math.max(imgEl.naturalWidth, imgEl.naturalHeight, 1));
  const w = Math.max(1, Math.round(imgEl.naturalWidth  * scale));
  const h = Math.max(1, Math.round(imgEl.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width  = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(imgEl, 0, 0, w, h);

  const dataURL = canvas.toDataURL('image/jpeg', 0.82);
  return { mimeType: 'image/jpeg', data: dataURL.split(',')[1] };
}

// ─── SINGLE GEMINI CALL ───────────────────────────────────────────────────────

async function callGemini(apiKey, parts) {
  await claimSlot();

  const url = `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`;
  const res  = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts }] })
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const msg = err?.error?.message || `HTTP ${res.status}`;
    console.error('[llm-moods] Gemini error:', msg);
    throw new Error(msg);
  }

  const json = await res.json();
  return json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
}

// ─── PHASE 1: PER-IMAGE MOOD PHRASE ──────────────────────────────────────────

async function analyzeOneMood(img, apiKey) {
  const imgEl = document.querySelector(`#thumb-${img.id} img`);
  if (!imgEl) return 'quiet stillness';

  const { mimeType, data } = imageToBase64(imgEl);

  const phrase = await callGemini(apiKey, [
    { inlineData: { mimeType, data } },
    { text: 'In 2–3 poetic words, name the emotional atmosphere of this image. Be specific and evocative — not “dark” but “hollow midnight”, not “bright” but “linen morning haze”. Return only the mood phrase, nothing else.' }
  ]);

  return phrase.replace(/^["']|["']$/g, '').trim() || 'quiet stillness';
}

// ─── PHASE 2: CLUSTER THE PHRASES ────────────────────────────────────────────

async function clusterPhrases(phrases, apiKey) {
  const unique = [...new Set(phrases)];
  if (unique.length <= 2) {
    const map = {};
    phrases.forEach(p => { map[p] = p; });
    return map;
  }

  const raw = await callGemini(apiKey, [{
    text: `You are given poetic mood phrases from a photo collection:\n${unique.map((p, i) => `${i + 1}. ${p}`).join('\n')}\n\nGroup them into 4–7 thematic mood clusters. Each cluster should have a short poetic name (2–4 words). Return ONLY valid JSON in this exact shape, no markdown:\n{"clusters":[{"name":"...","phrases":["..."]}]}`
  }]);

  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (_) {
    const map = {};
    phrases.forEach(p => { map[p] = p; });
    return map;
  }

  const map = {};
  for (const cluster of (parsed.clusters || [])) {
    for (const phrase of (cluster.phrases || [])) {
      map[phrase] = cluster.name;
    }
  }
  phrases.forEach(p => { if (!map[p]) map[p] = p; });
  return map;
}

// ─── MAIN EXPORT ──────────────────────────────────────────────────────────────

async function runLLMMoodAnalysis(images, apiKey, onProgress) {
  const total = images.length;
  let   done  = 0;

  // Reset the slot timer for this run so the first request fires immediately
  _nextSlotAt = 0;

  // Phase 1 — all image requests are fired at once; claimSlot() staggers them
  await Promise.all(images.map(async img => {
    try {
      const phrase = await analyzeOneMood(img, apiKey);
      img.analysis.aiMood = { phrase, cluster: null };
    } catch (e) {
      img.analysis.aiMood = { phrase: img.analysis.mood.label, cluster: null };
    }
    done++;
    if (onProgress) onProgress(done, total);
  }));

  // Phase 2 — single clustering call
  const phrases = images.map(img => img.analysis.aiMood?.phrase || img.analysis.mood.label);
  try {
    const clusterMap = await clusterPhrases(phrases, apiKey);
    images.forEach(img => {
      if (img.analysis.aiMood) {
        img.analysis.aiMood.cluster = clusterMap[img.analysis.aiMood.phrase] || img.analysis.aiMood.phrase;
      }
    });
  } catch (_) {
    images.forEach(img => {
      if (img.analysis.aiMood) img.analysis.aiMood.cluster = img.analysis.aiMood.phrase;
    });
  }
}
