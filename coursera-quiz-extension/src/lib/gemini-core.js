/**
 * Pure configuration and Gemini prompt/response helpers for CourseraCA-guna.dev.
 * Loaded as a classic MV3 service-worker script via `importScripts('lib/gemini-core.js')`
 * and testable directly inside Node.js VM contexts without browser globals.
 */
(() => {
  'use strict';

  /** @type {Readonly<{geminiApiKey: string, geminiModel: string, lowTokenMode: boolean, skipAnsweredQuestions: boolean, delayMs: number, autoAttemptOnLoad: boolean, useAttemptFeedback: boolean, autoSubmitQuiz: boolean, showFloatingPanel: boolean}>} */
  const DEFAULT_SETTINGS = Object.freeze({
    geminiApiKey: '',
    geminiModel: 'gemini-3.5-flash',
    lowTokenMode: true,
    skipAnsweredQuestions: false,
    delayMs: 5000,
    autoAttemptOnLoad: false,
    useAttemptFeedback: true,
    autoSubmitQuiz: false,
    showFloatingPanel: true,
  });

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

  /**
   * Returns a supported Gemini model ID or the default model.
   * @param {string} model
   * @returns {string}
   */
  function sanitizeModel(model) {
    return ALLOWED_MODELS.has(model) ? model : DEFAULT_SETTINGS.geminiModel;
  }

  /**
   * Validates that an API key is a trimmed printable non-whitespace ASCII token (16-256 chars).
   * @param {string} apiKey
   * @returns {boolean}
   */
  function validateApiKeyFormat(apiKey) {
    const clean = String(apiKey || '').trim();
    return /^[\x21-\x7E]{16,256}$/.test(clean);
  }

  /**
   * Normalizes whitespace while preserving leading code indentation on lines.
   * @param {string} str
   * @param {number} maxLen
   * @returns {string}
   */
  function compactPreserveLines(str, maxLen) {
    const clean = String(str || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+/g, (match, offset, full) => {
        const prevNl = full.lastIndexOf('\n', offset - 1);
        return offset === prevNl + 1 ? match : ' ';
      })
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
  }

  /**
   * Sanitizes DOM-extracted text before embedding it inside an outbound LLM prompt.
   * Strips control characters, accidental `<script>` / `<style>` blocks, and caps length.
   * @param {string} str
   * @param {number} maxLen
   * @returns {string}
   */
  function sanitizePromptText(str, maxLen = 4000) {
    const stripped = String(str || '')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    return compactPreserveLines(stripped, maxLen);
  }

  /**
   * Builds Gemini multimodal content parts for a batch of quiz questions.
   * @param {Array<object>} questions
   * @param {boolean} lowTokenMode
   * @returns {Array<object>}
   */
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
      blocks.push(`\nQ${q.idx} ${typeLabel}:\n${sanitizePromptText(q.question, qLimit)}`);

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
          blocks.push(`  [${i}] ${sanitizePromptText(optText, oLimit)}${refSuffix}`);
        });
      }

      if (Array.isArray(q.wrongIndices) && q.wrongIndices.length > 0) {
        blocks.push(`  W (avoid single): ${q.wrongIndices.join(',')}`);
      }
      if (Array.isArray(q.wrongCombos) && q.wrongCombos.length > 0) {
        blocks.push(`  WC (wrong combinations to avoid): ${q.wrongCombos.map((c) => `[${c.join(',')}]`).join('; ')}`);
      }
      if (q.hint) {
        blocks.push(`  H (feedback): ${sanitizePromptText(q.hint, 240)}`);
      }
    }

    return [{ text: blocks.join('\n') }, ...imageParts];
  }

  /**
   * Splits questions into bounded batches respecting max question and image counts.
   * @param {Array<object>} questions
   * @param {number} maxPerChunk
   * @param {number} maxImagesPerChunk
   * @returns {Array<Array<object>>}
   */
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

  /**
   * Parses and validates compact JSON returned by Gemini.
   * @param {string} rawText
   * @param {Array<object>} chunkQuestions
   * @returns {Array<{questionIndex: number, selectedIndices: number[], textAnswer: string, reasoning: string}>}
   */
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

  globalThis.__CourseraCAGemini = {
    DEFAULT_SETTINGS,
    ALLOWED_MODELS,
    MODEL_FALLBACK_ORDER,
    THINKING_BUDGET_MODELS,
    COMPACT_QUIZ_SCHEMA,
    sanitizeModel,
    validateApiKeyFormat,
    compactPreserveLines,
    sanitizePromptText,
    buildQuizPromptParts,
    chunkQuizQuestions,
    parseCompactGeminiJson,
  };
})();
