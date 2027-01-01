/**
 * Pure Coursera route, text normalization, cache keying, and option-matching helpers.
 * Loaded before `src/content.js` via manifest `content_scripts` and testable in Node.js.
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

  const NON_COURSE_SLUGS = new Set([
    'my-learning',
    'home',
    'search',
    'browse',
    'programs',
    'certificates',
    'degrees',
  ]);

  /**
   * Collapses all whitespace runs and trims edges.
   * @param {string} str
   * @returns {string}
   */
  function normalizeText(str) {
    return String(str || '').replace(/\s+/g, ' ').trim();
  }

  /**
   * Builds a normalized lowercase lookup key for a question stem.
   * @param {string} text
   * @returns {string}
   */
  function questionKey(text) {
    return normalizeText(text).toLowerCase().slice(0, 300);
  }

  /**
   * Builds a deterministic cache key combining type, question stem, and options.
   * @param {{type?: string, question?: string, options?: string[]}} q
   * @returns {string}
   */
  function cacheKeyForQuestion(q) {
    const opts = (q.options || []).map((o) => normalizeText(o).toLowerCase()).join('||');
    return `${q.type}::${questionKey(q.question)}::${opts.slice(0, 300)}`;
  }

  /**
   * Parses a Coursera URL pathname into course slug, item type, and item ID.
   * @param {string} pathname
   * @returns {{courseSlug: string, itemType: string, itemId: string | null} | null}
   */
  function parseCourseraRouteFromPath(pathname) {
    const safePath = String(pathname || '');
    const lesson = safePath.match(
      /\/learn\/([^/]+)\/(lecture|supplement|quiz|programming|discussionprompt|dialogue|gradedquiz)\/([^/?#]+)/i
    );
    if (lesson) {
      return {
        courseSlug: decodeURIComponent(lesson[1]),
        itemType: lesson[2].toLowerCase(),
        itemId: decodeURIComponent(lesson[3]),
      };
    }
    const graded = safePath.match(/\/learn\/([^/]+)\/assignment-submission\/([^/?#]+)/i);
    if (graded) {
      return {
        courseSlug: decodeURIComponent(graded[1]),
        itemType: 'gradedquiz',
        itemId: decodeURIComponent(graded[2]),
      };
    }
    const anyLearn = safePath.match(/\/learn\/([^/?#]+)/i);
    if (anyLearn) {
      const slug = decodeURIComponent(anyLearn[1]);
      if (!NON_COURSE_SLUGS.has(slug.toLowerCase())) {
        return { courseSlug: slug, itemType: 'course', itemId: null };
      }
    }
    return null;
  }

  /**
   * Returns true if a line is Coursera quiz chrome/metadata rather than prompt content.
   * @param {string} text
   * @returns {boolean}
   */
  function isQuizMetadataNoise(text) {
    if (!text) return true;
    return /^(question\s*\d+(\s*of\s*\d+)?|\d+(\.\d+)?\s*\/\s*\d+(\.\d+)?\s*points?|\d+(\.\d+)?\s*points?|multiple[\s-]*choice|single[\s-]*choice|checkboxes|short\s*answer|required|\*)$/i.test(
      text.trim()
    );
  }

  /**
   * Strips leading question numbering and standalone point/header lines from prompt text.
   * @param {string} text
   * @returns {string}
   */
  function stripQuizNoise(text) {
    return String(text || '')
      .replace(/^\d+\.\s+(?=[A-Za-z("'])/, '')
      .replace(/(?:^|\n)\s*\d+(?:\.\d+)?\s*(?:\/\s*\d+(?:\.\d+)?\s*)?points?\s*(?=\n|$)/gi, '\n')
      .replace(/(?:^|\n)\s*Question\s+\d+\s*(?:\n|$)/gi, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /**
   * Matches option indices whose normalized text equals any target string.
   * @param {string[]} options
   * @param {string[]} targetTexts
   * @returns {number[]}
   */
  function matchIndicesByText(options, targetTexts) {
    const targets = new Set((targetTexts || []).map((t) => normalizeText(t).toLowerCase()));
    const indices = [];
    (options || []).forEach((opt, idx) => {
      if (targets.has(normalizeText(opt).toLowerCase())) {
        indices.push(idx);
      }
    });
    return indices;
  }

  globalThis.__CourseraCAUtils = {
    DEFAULT_SETTINGS,
    normalizeText,
    questionKey,
    cacheKeyForQuestion,
    parseCourseraRouteFromPath,
    isQuizMetadataNoise,
    stripQuizNoise,
    matchIndicesByText,
  };
})();
