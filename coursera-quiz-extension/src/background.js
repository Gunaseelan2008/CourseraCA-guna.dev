/**
 * Background service worker for CourseraCA-guna.dev Quiz Assistant.
 * - Low-token Gemini API quiz solver (direct access - no login required)
 * - Video skip broadcast across Coursera frames
 */

importScripts('lib/gemini-core.js');

const {
  DEFAULT_SETTINGS,
  MODEL_FALLBACK_ORDER,
  THINKING_BUDGET_MODELS,
  COMPACT_QUIZ_SCHEMA,
  sanitizeModel,
  validateApiKeyFormat,
  buildQuizPromptParts,
  chunkQuizQuestions,
  parseCompactGeminiJson,
} = globalThis.__CourseraCAGemini;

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
        const apiKey = String(message.apiKey || '').trim();
        if (!validateApiKeyFormat(apiKey)) {
          sendResponse({ ok: false, error: 'Invalid API key format. Expected 16-256 non-whitespace characters.' });
          return;
        }
        const model = sanitizeModel(message.model);
        const res = await callGemini({
          apiKey,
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
        if (!validateApiKeyFormat(apiKey)) {
          sendResponse({ ok: false, error: 'Configured Gemini API key has an invalid format. Check Settings.' });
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
