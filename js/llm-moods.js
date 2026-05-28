/* ─────────────────────────────────────────────────────────────────────────────
   llm-moods.js — Gemini 2.0 Flash vision analysis for poetic mood labelling.
   Exports (global): runLLMMoodAnalysis, getGeminiKey, setGeminiKey, clearGeminiKey
   ───────────────────────────────────────────────────────────────────────────── */

'use strict';

// ── Paste your Gemini key here to skip the manual-entry overlay entirely ──────
const DEFAULT_GEMINI_KEY = '';

const GEMINI_KEY_STORAGE = 'living-archive-gemini-key';
const GEMINI_ENDPOINT    = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
const LLM_SAMPLE_RES     = 512;   // max edge for image sent to Gemini
const FETCH_TIMEOUT_MS   = 20000; // abort fetch if no response in 20 s

// Free tier: 15 requests/minute → one slot every 4.2 s
const REQUEST_SLOT_MS = 4200;
let _nextSlotAt = 0;
let _aborted    = false;

// ─── KEY HELPERS ──────────────────────────────────────────────────────────────

function getGeminiKey() {
  return DEFAULT_GEMINI_KEY || localStorage.getItem(GEMINI_KEY_STORAGE) || '';
}

function setGeminiKey(key) {
  localStorage.setItem(GEMINI_KEY_STORAGE, key.trim());
}

function clearGeminiKey() {
  localStorage.removeItem(GEMINI_KEY_STORAGE);
}

// ─── RATE-LIMIT SLOT ALLOCATOR ────────────────────────────────────────────────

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

// ─── CONNECTIVITY TEST ────────────────────────────────────────────────────────
// Sends a lightweight text-only request before the image analysis loop.
// Returns null on success, or an error object on failure.

async function testConnection(apiKey) {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const url = `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'Reply with: ok' }] }] }),
      signal: controller.signal
    });
    clearTimeout(tid);
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      const e = await res.json().catch(() => ({}));
      const err = new Error(e?.error?.message || `HTTP ${res.status}`);
      err.isAuthError = true;
      return err;
    }
    if (!res.ok) return new Error(`HTTP ${res.status}`);
    return null; // success
  } catch (e) {
    clearTimeout(tid);
    const err = new Error(
      e.name === 'AbortError'
        ? 'Request timed out — the server did not respond within 20 s.'
        : `Network error: ${e.message}`
    );
    err.isNetworkError = true;
    return err;
  }
}

// ─── SINGLE GEMINI CALL ───────────────────────────────────────────────────────

async function callGemini(apiKey, parts) {
  await claimSlot();
  if (_aborted) return '';

  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  let res;
  try {
    const url = `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`;
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts }] }),
      signal: controller.signal
    });
    clearTimeout(tid);
  } catch (e) {
    clearTimeout(tid);
    const err = new Error(
      e.name === 'AbortError'
        ? 'Request timed out'
        : `Network error: ${e.message}`
    );
    err.isNetworkError = true;
    console.error('[llm-moods] Network error:', e.message);
    throw err;
  }

  if (res.status === 429) {
    await new Promise(r => setTimeout(r, 4000));
    return callGemini(apiKey, parts);
  }

  if (res.status === 400 || res.status === 401 || res.status === 403) {
    const body = await res.json().catch(() => ({}));
    const msg  = body?.error?.message || `HTTP ${res.status}`;
    console.error('[llm-moods] Auth error:', msg);
    _aborted = true;
    const err = new Error(msg);
    err.isAuthError = true;
    throw err;
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error?.message || `HTTP ${res.status}`);
  }

  const json = await res.json();
  return json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
}

// ─── PHASE 1: PER-IMAGE MOOD PHRASE ──────────────────────────────────────────

async function analyzeOneMood(img, apiKey) {
  const imgEl = document.querySelector(`#thumb-${img.id} img`);
  if (!imgEl) return null;
  const { mimeType, data } = imageToBase64(imgEl);
  const phrase = await callGemini(apiKey, [
    { inlineData: { mimeType, data } },
    { text: 'In 2–3 poetic words, name the emotional atmosphere of this image. Be specific and evocative — not "dark" but "hollow midnight", not "bright" but "linen morning haze". Return only the mood phrase, nothing else.' }
  ]);
  if (!phrase) return null;
  return phrase.replace(/^["']|["']$/g, '').trim() || null;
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
  try { parsed = JSON.parse(cleaned); }
  catch (_) {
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

async function runLLMMoodAnalysis(images, apiKey, onProgress, onStatus) {
  _nextSlotAt = 0;
  _aborted    = false;

  // Quick connectivity + auth check before queueing 59 images
  if (onStatus) onStatus('Connecting to Gemini…');
  const testErr = await testConnection(apiKey);
  if (testErr) throw testErr;
  if (onStatus) onStatus(null);

  const total = images.length;
  let   done  = 0;
  let   firstNetworkError = null;

  await Promise.all(images.map(async img => {
    try {
      const phrase = await analyzeOneMood(img, apiKey);
      img.analysis.aiMood = phrase ? { phrase, cluster: null } : null;
    } catch (e) {
      if (e.isNetworkError && !firstNetworkError) firstNetworkError = e;
      img.analysis.aiMood = null;
    }
    done++;
    if (onProgress) onProgress(done, total);
  }));

  if (firstNetworkError) throw firstNetworkError;

  // Phase 2 — cluster
  const analysed = images.filter(img => img.analysis.aiMood?.phrase);
  if (!analysed.length) return;
  const phrases = analysed.map(img => img.analysis.aiMood.phrase);
  try {
    const clusterMap = await clusterPhrases(phrases, apiKey);
    analysed.forEach(img => {
      img.analysis.aiMood.cluster = clusterMap[img.analysis.aiMood.phrase] || img.analysis.aiMood.phrase;
    });
  } catch (_) {
    analysed.forEach(img => {
      img.analysis.aiMood.cluster = img.analysis.aiMood.phrase;
    });
  }
}
