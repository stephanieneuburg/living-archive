/* ─────────────────────────────────────────────────────────────────────────────
   llm-moods.js — Gemini 2.0 Flash vision analysis for poetic mood labelling.
   Exports (global): runLLMMoodAnalysis, getGeminiKey, setGeminiKey, clearGeminiKey
   ───────────────────────────────────────────────────────────────────────────── */

'use strict';

const GEMINI_KEY_STORAGE = 'living-archive-gemini-key';
const GEMINI_ENDPOINT    = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
const LLM_SAMPLE_RES     = 512; // max edge for image sent to Gemini
const CONCURRENCY        = 5;   // max parallel requests (stays within free tier 15 req/min)

// ─── KEY HELPERS ──────────────────────────────────────────────────────────────

function getGeminiKey() {
  return localStorage.getItem(GEMINI_KEY_STORAGE) || '';
}

function setGeminiKey(key) {
  localStorage.setItem(GEMINI_KEY_STORAGE, key.trim());
}

function clearGeminiKey() {
  localStorage.removeItem(GEMINI_KEY_STORAGE);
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

  // Returns { mimeType, data } — data is the raw base64 string without prefix
  const dataURL = canvas.toDataURL('image/jpeg', 0.82);
  return {
    mimeType: 'image/jpeg',
    data: dataURL.split(',')[1]
  };
}

// ─── SINGLE GEMINI CALL ───────────────────────────────────────────────────────

async function callGemini(apiKey, parts, retried) {
  const url = `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`;
  const res  = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts }] })
  });

  if (res.status === 429 && !retried) {
    await new Promise(r => setTimeout(r, 4000));
    return callGemini(apiKey, parts, true);
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `HTTP ${res.status}`);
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
    { text: 'In 2–3 poetic words, name the emotional atmosphere of this image. Be specific and evocative — not "dark" but "hollow midnight", not "bright" but "linen morning haze". Return only the mood phrase, nothing else.' }
  ]);

  return phrase.replace(/^["']|["']$/g, '').trim() || 'quiet stillness';
}

// ─── PHASE 2: CLUSTER THE PHRASES ────────────────────────────────────────────

async function clusterPhrases(phrases, apiKey) {
  const unique = [...new Set(phrases)];
  if (unique.length <= 2) {
    // Too few to meaningfully cluster — each phrase is its own cluster
    const map = {};
    phrases.forEach(p => { map[p] = p; });
    return map;
  }

  const raw = await callGemini(apiKey, [{
    text: `You are given poetic mood phrases from a photo collection:\n${unique.map((p, i) => `${i + 1}. ${p}`).join('\n')}\n\nGroup them into 4–7 thematic mood clusters. Each cluster should have a short poetic name (2–4 words). Return ONLY valid JSON in this exact shape, no markdown:\n{"clusters":[{"name":"...","phrases":["..."]}]}`
  }]);

  // Strip markdown code fences if Gemini wraps the JSON
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (_) {
    // Fallback: treat every unique phrase as its own cluster
    const map = {};
    phrases.forEach(p => { map[p] = p; });
    return map;
  }

  // Build phrase → clusterName map
  const map = {};
  for (const cluster of (parsed.clusters || [])) {
    for (const phrase of (cluster.phrases || [])) {
      map[phrase] = cluster.name;
    }
  }
  // Any phrase not matched by the LLM gets its own label
  phrases.forEach(p => { if (!map[p]) map[p] = p; });
  return map;
}

// ─── MAIN EXPORT ──────────────────────────────────────────────────────────────

async function runLLMMoodAnalysis(images, apiKey, onProgress) {
  const total   = images.length;
  let   done    = 0;

  // Phase 1 — concurrent batches of CONCURRENCY
  for (let i = 0; i < images.length; i += CONCURRENCY) {
    const batch = images.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(async img => {
      try {
        const phrase = await analyzeOneMood(img, apiKey);
        img.analysis.aiMood = { phrase, cluster: null };
      } catch (e) {
        img.analysis.aiMood = { phrase: 'unresolved', cluster: null };
      }
      done++;
      if (onProgress) onProgress(done, total);
    }));
  }

  // Phase 2 — cluster all phrases in one call
  const phrases = images.map(img => img.analysis.aiMood?.phrase || 'unresolved');
  try {
    const clusterMap = await clusterPhrases(phrases, apiKey);
    images.forEach(img => {
      if (img.analysis.aiMood) {
        img.analysis.aiMood.cluster = clusterMap[img.analysis.aiMood.phrase] || img.analysis.aiMood.phrase;
      }
    });
  } catch (_) {
    // If clustering fails, each phrase is its own cluster
    images.forEach(img => {
      if (img.analysis.aiMood) img.analysis.aiMood.cluster = img.analysis.aiMood.phrase;
    });
  }
}
