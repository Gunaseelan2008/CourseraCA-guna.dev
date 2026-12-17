/**
 * Background service worker for CourseraCA-guna.dev Quiz Assistant.
 * - Low-token Gemini API quiz solver (direct access — no login required)
 * - Video skip broadcast across Coursera frames
 */

const DEFAULT_SETTINGS = {
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash',
  lowTokenMode: true,
  skipAnsweredQuestions: false,
  delayMs: 5000,
  autoAttemptOnLoad: false,
  useAttemptFeedback: true,
  autoSubmitQuiz: false,
  showFloatingPanel: true,
};

const ALLOWED_MODELS = new Set([
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.8-flash',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
]);

const MODEL_FALLBACK_ORDER = [
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
  'gemini-2.5-flash',
];

const THINKING_BUDGET_MODELS = new Set([
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.8-flash',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-pro',
]);

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get('settings');
  if (!existing.settings) {
    await chrome.storage.local.set({
      settings: DEFAULT_SETTINGS,
      quizFeedbackHistory: {},
      quizAnswerCache: {},
      tokenStats: { lastRunTokens: 0, totalTokens: 0, cachedHits: 0 },
    });
  }
});

function sanitizeModel(model) {
  return ALLOWED_MODELS.has(model) ? model : DEFAULT_SETTINGS.geminiModel;
}

async function callGeminiSingle({ apiKey, modelId, contents, responseSchema, lowTokenMode, maxOutputTokens, thinkingBudget }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;

  const buildBody = (includeThinkingConfig) => {
    const generationConfig = { temperature: 0.1 };
    if (maxOutputTokens) generationConfig.maxOutputTokens = maxOutputTokens;
    if (responseSchema) {
      generationConfig.responseMimeType = 'application/json';
      generationConfig.responseSchema = responseSchema;
    }
    if (includeThinkingConfig && THINKING_BUDGET_MODELS.has(modelId) && Number.isFinite(thinkingBudget)) {
      generationConfig.thinkingConfig = { thinkingBudget };
    }
    return { contents, generationConfig };
  };

  const sendRequest = async (body) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        detail = errJson?.error?.message || detail;
      } catch {
        // ignore parse failure
      }
      const error = new Error(detail);
      error.status = res.status;
      throw error;
    }
    return res.json();
  };

  const supportsThinkingCfg = THINKING_BUDGET_MODELS.has(modelId) && Number.isFinite(thinkingBudget);
  let data;
  try {
    data = await sendRequest(buildBody(supportsThinkingCfg));
  } catch (err) {
    if (supportsThinkingCfg && err.status === 400) {
      data = await sendRequest(buildBody(false));
    } else {
      throw err;
    }
  }

  const candidate = data?.candidates?.[0];
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const text =
    parts
      .filter((p) => !p?.thought && typeof p?.text === 'string')
      .map((p) => p.text)
      .join('')
      .trim() ||
    parts
      .filter((p) => typeof p?.text === 'string')
      .map((p) => p.text)
      .join('')
      .trim();

  if (!text) {
    const reason = candidate?.finishReason || data?.promptFeedback?.blockReason || 'no content';
    throw new Error(`Empty response from Gemini API (${reason}).`);
  }

  const usage = data?.usageMetadata || {};
  return {
    model: modelId,
    text,
    usage: {
      promptTokens: usage.promptTokenCount || 0,
      outputTokens: usage.candidatesTokenCount || 0,
      totalTokens: usage.totalTokenCount || 0,
    },
  };
}

async function callGemini({ apiKey, model, contents, responseSchema, lowTokenMode, maxOutputTokens, thinkingBudget }) {
  const preferred = sanitizeModel(model);
  const candidates = [preferred, ...MODEL_FALLBACK_ORDER.filter((m) => m !== preferred)];
  let lastError = null;

  for (const candidate of candidates) {
    try {
      return await callGeminiSingle({
        apiKey,
        modelId: candidate,
        contents,
        responseSchema,
        lowTokenMode,
        maxOutputTokens,
        thinkingBudget,
      });
    } catch (err) {
      lastError = err;
      const shouldFallback = err.status === 404 || err.status === 429 || err.status >= 500 || err.status === 400;
      if (!shouldFallback) {
        throw err;
      }
    }
  }

  throw lastError || new Error('No compatible Gemini model succeeded for this API key.');
}

function compactPreserveLines(str, maxLen) {
  const clean = String(str || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, (match, offset, full) => {
      // Keep leading indentation on lines for code snippets
      const prevNl = full.lastIndexOf('\n', offset - 1);
      return offset === prevNl + 1 ? match : ' ';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

function buildQuizPromptParts(questions, lowTokenMode) {
  const qLimit = lowTokenMode ? 1400 : 2800;
  const oLimit = lowTokenMode ? 500 : 1200;
  const imageParts = [];
  let imgCounter = 0;

  const blocks = [
    'You are an expert Coursera quiz solver. Carefully evaluate EVERY option independently against the question stem, any attached images, negations (NOT / EXCEPT), exact domain definitions, and ordering steps.',
    'Rules:',
    '- [SINGLE-CHOICE]: Return EXACTLY 1 zero-based option index in `s`.',
    '- [MULTI-SELECT]: Evaluate each option independently as True/False. Return ALL true zero-based indices in `s` (may be 1, several, or all indices).',
    '- [SHORT-TEXT]: Return the exact numeric value or concise answer text in `t`, and `[]` in `s`.',
    '- If `W:` (wrong indices) or `WC:` (wrong combinations) are listed, NEVER repeat those wrong choices.',
    '- Write a crisp 1-sentence justification in `r` BEFORE choosing `s` or `t`.',
  ];

  for (const q of questions) {
    const typeLabel =
      q.type === 'multiple' ? '[MULTI-SELECT]' : q.type === 'text' ? '[SHORT-TEXT]' : '[SINGLE-CHOICE]';
    blocks.push(`\nQ${q.idx} ${typeLabel}:\n${compactPreserveLines(q.question, qLimit)}`);

    if (Array.isArray(q.stemImages) && q.stemImages.length > 0) {
      const refs = [];
      for (const img of q.stemImages) {
        if (img && img.data && img.mimeType) {
          imgCounter += 1;
          refs.push(`[IMG_${imgCounter}]`);
          imageParts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
        }
      }
      if (refs.length > 0) {
        blocks.push(`Stem diagram/figure attached as ${refs.join(', ')} — examine carefully.`);
      }
    }

    if (Array.isArray(q.options) && q.options.length > 0) {
      const optImgMap = new Map();
      if (Array.isArray(q.optionImages)) {
        for (const oi of q.optionImages) {
          if (oi && Number.isInteger(oi.optIdx) && oi.data && oi.mimeType) {
            imgCounter += 1;
            if (!optImgMap.has(oi.optIdx)) optImgMap.set(oi.optIdx, []);
            optImgMap.get(oi.optIdx).push(`[IMG_${imgCounter}]`);
            imageParts.push({ inlineData: { mimeType: oi.mimeType, data: oi.data } });
          }
        }
      }
      q.options.forEach((optText, i) => {
        const refTags = optImgMap.get(i);
        const refSuffix = refTags ? ` (see visual ${refTags.join(', ')})` : '';
        blocks.push(`  [${i}] ${compactPreserveLines(optText, oLimit)}${refSuffix}`);
      });
    }

    if (Array.isArray(q.wrongIndices) && q.wrongIndices.length > 0) {
      blocks.push(`  W (avoid single): ${q.wrongIndices.join(',')}`);
    }
    if (Array.isArray(q.wrongCombos) && q.wrongCombos.length > 0) {
      blocks.push(`  WC (wrong combinations to avoid): ${q.wrongCombos.map((c) => `[${c.join(',')}]`).join('; ')}`);
    }
    if (q.hint) {
      blocks.push(`  H (feedback): ${compactPreserveLines(q.hint, 240)}`);
    }
  }

  return [{ text: blocks.join('\n') }, ...imageParts];
}

function chunkQuizQuestions(questions, maxPerChunk = 8, maxImagesPerChunk = 5) {
  const chunks = [];
  let cur = [];
  let curImgs = 0;

  for (const q of questions) {
    const qImgCount = (q.stemImages?.length || 0) + (q.optionImages?.length || 0);
    if (cur.length > 0 && (cur.length >= maxPerChunk || (qImgCount > 0 && curImgs + qImgCount > maxImagesPerChunk))) {
      chunks.push(cur);
      cur = [];
      curImgs = 0;
    }
    cur.push(q);
    curImgs += qImgCount;
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks;
}

const COMPACT_QUIZ_SCHEMA = {
  type: 'OBJECT',
  properties: {
    a: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          i: { type: 'INTEGER' },
          r: { type: 'STRING' },
          s: {
            type: 'ARRAY',
            items: { type: 'INTEGER' },
          },
          t: { type: 'STRING' },
        },
        required: ['i', 'r', 's'],
      },
    },
  },
  required: ['a'],
};

function parseCompactGeminiJson(rawText, chunkQuestions = []) {
  let cleaned = String(rawText || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  const objMatch = cleaned.match(/\{[\s\S]*\}/);
  if (objMatch) cleaned = objMatch[0];
  const parsed = JSON.parse(cleaned);
  if (!parsed || !Array.isArray(parsed.a)) {
    throw new Error('Invalid JSON structure from Gemini.');
  }
  const byIdx = new Map(chunkQuestions.map((q) => [q.idx, q]));

  return parsed.a.map((item) => {
    const questionIndex = parseInt(item.i, 10);
    const meta = byIdx.get(questionIndex);
    const maxOpt = meta && Array.isArray(meta.options) ? meta.options.length : 100;
    let selectedIndices = Array.isArray(item.s)
      ? Array.from(
          new Set(
            item.s
              .map((idx) => parseInt(idx, 10))
              .filter((idx) => Number.isFinite(idx) && idx >= 0 && idx < maxOpt)
          )
        )
      : [];
    if (meta?.type === 'single' && selectedIndices.length > 1) {
      selectedIndices = [selectedIndices[0]];
    }
    return {
      questionIndex,
      selectedIndices,
      textAnswer: String(item.t || '').trim(),
      reasoning: String(item.r || '').trim(),
    };
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.action) return false;

  if (message.action === 'OPEN_SETTINGS') {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (message.action === 'TEST_GEMINI_KEY') {
    (async () => {
      try {
        const model = sanitizeModel(message.model);
        const res = await callGemini({
          apiKey: message.apiKey,
          model,
          contents: [{ parts: [{ text: 'OK' }] }],
          lowTokenMode: true,
          maxOutputTokens: 16,
          thinkingBudget: 0,
        });
        sendResponse({ ok: true, model: res.model || model, requestedModel: model, usage: res.usage });
      } catch (err) {
        sendResponse({ ok: false, error: err.message || 'Key test failed.' });
      }
    })();
    return true;
  }

  if (message.action === 'SOLVE_QUESTIONS') {
    (async () => {
      try {
        const stored = await chrome.storage.local.get({
          settings: DEFAULT_SETTINGS,
          tokenStats: { lastRunTokens: 0, totalTokens: 0, cachedHits: 0 },
        });
        const settings = { ...DEFAULT_SETTINGS, ...stored.settings };
        const apiKey = (settings.geminiApiKey || '').trim();

        if (!apiKey) {
          sendResponse({ ok: false, error: 'Gemini API key is not configured. Open Settings first.' });
          return;
        }

        const questions = Array.isArray(message.questions) ? message.questions : [];
        if (questions.length === 0) {
          sendResponse({ ok: false, error: 'No questions supplied.' });
          return;
        }

        const lowTokenMode = settings.lowTokenMode !== false;
        const thinkingBudget = lowTokenMode ? 512 : 1536;
        const chunks = chunkQuizQuestions(questions, 8, 5);
        const allAnswers = [];
        const totalUsage = { promptTokens: 0, outputTokens: 0, totalTokens: 0 };

        for (const chunk of chunks) {
          const parts = buildQuizPromptParts(chunk, lowTokenMode);
          const maxOutputTokens = Math.min(8192, Math.max(2048, 1024 + chunk.length * 320));
          const result = await callGemini({
            apiKey,
            model: settings.geminiModel,
            contents: [{ parts }],
            responseSchema: COMPACT_QUIZ_SCHEMA,
            lowTokenMode,
            maxOutputTokens,
            thinkingBudget,
          });
          const chunkAnswers = parseCompactGeminiJson(result.text, chunk);
          allAnswers.push(...chunkAnswers);
          totalUsage.promptTokens += result.usage.promptTokens || 0;
          totalUsage.outputTokens += result.usage.outputTokens || 0;
          totalUsage.totalTokens += result.usage.totalTokens || 0;
        }

        const prevStats = stored.tokenStats || { lastRunTokens: 0, totalTokens: 0, cachedHits: 0 };
        const updatedStats = {
          lastRunTokens: totalUsage.totalTokens,
          totalTokens: (prevStats.totalTokens || 0) + totalUsage.totalTokens,
          cachedHits: (prevStats.cachedHits || 0) + (message.cachedHits || 0),
        };
        await chrome.storage.local.set({ tokenStats: updatedStats });

        sendResponse({ ok: true, answers: allAnswers, usage: totalUsage, tokenStats: updatedStats });
      } catch (err) {
        sendResponse({ ok: false, error: err.message || 'Failed to solve questions.' });
      }
    })();
    return true;
  }

  if (message.action === 'BROADCAST_SKIP_VIDEO') {
    (async () => {
      if (!sender.tab || !sender.tab.id) {
        sendResponse({ ok: false });
        return;
      }
      try {
        const res = await chrome.tabs.sendMessage(sender.tab.id, {
          action: 'DO_FRAME_VIDEO_SKIP',
          mode: message.mode || 'end',
          seconds: message.seconds || 85,
          skipTopFrame: Boolean(message.skipTopFrame),
        });
        sendResponse(res || { ok: false });
      } catch {
        sendResponse({ ok: false });
      }
    })();
    return true;
  }

  return false;
});
