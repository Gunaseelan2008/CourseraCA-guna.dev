/**
 * Content script for CourseraCA-guna.dev Quiz & Video Assistant.
 * - Low-token Gemini quiz solver (local cache + feedback short-circuit)
 * - Manual "Skip This Video Now" helper (Coursera videoEvents API + DOM player + Alt+S / Shift+S)
 * - Draggable, collapsible Shadow DOM floating Assistant button & compact panel
 */
(() => {
  if (window.__cqaInitialized) {
    if (typeof window.__cqaEnsurePanel === 'function') {
      window.__cqaEnsurePanel();
    }
    return;
  }
  window.__cqaInitialized = true;

  const IS_TOP_FRAME = window === window.top;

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

  let isSolving = false;
  let isSkippingVideo = false;
  let isSkippingCourse = false;
  let cachedUserId = null;
  let lastSeenUrl = location.href;
  let toastTimer = null;

  let panelRefs = null;
  let mountPanelPromise = null;
  let panelUiState = { collapsed: true, right: 20, bottom: 76, v: 2 };

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 4000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function normalizeText(str) {
    return (str || '').replace(/\s+/g, ' ').trim();
  }

  function questionKey(text) {
    return normalizeText(text).toLowerCase().slice(0, 300);
  }

  function cacheKeyForQuestion(q) {
    const opts = (q.options || []).map((o) => normalizeText(o).toLowerCase()).join('||');
    return `${q.type}::${questionKey(q.question)}::${opts.slice(0, 300)}`;
  }

  function showToast(message, isError = false, durationMs = 4500) {
    updatePanelStatus(message, isError ? 'error' : 'ok');
    let el = document.getElementById('cqa-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'cqa-toast';
      (document.documentElement || document.body).appendChild(el);
    }
    el.className = `cqa-toast${isError ? ' cqa-toast-error' : ''}`;
    el.textContent = message;

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add('cqa-toast-hide');
    }, durationMs);
  }

  async function getSettings() {
    const { settings } = await chrome.storage.local.get({ settings: DEFAULT_SETTINGS });
    return { ...DEFAULT_SETTINGS, ...settings };
  }

  async function updateSettings(patch) {
    const current = await getSettings();
    const next = { ...current, ...patch };
    await chrome.storage.local.set({ settings: next });
    return next;
  }

  // ==================== Coursera Route & Manual Video Skip ====================

  function parseCourseraRoute() {
    const lesson = location.pathname.match(/\/learn\/([^/]+)\/(lecture|supplement|quiz|programming|discussionprompt|dialogue|gradedquiz)\/([^/?#]+)/i);
    if (lesson) {
      return {
        courseSlug: decodeURIComponent(lesson[1]),
        itemType: lesson[2].toLowerCase(),
        itemId: decodeURIComponent(lesson[3]),
      };
    }
    const graded = location.pathname.match(/\/learn\/([^/]+)\/assignment-submission\/([^/?#]+)/i);
    if (graded) {
      return {
        courseSlug: decodeURIComponent(graded[1]),
        itemType: 'gradedquiz',
        itemId: decodeURIComponent(graded[2]),
      };
    }
    const anyLearn = location.pathname.match(/\/learn\/([^/?#]+)/i);
    if (anyLearn) {
      const slug = decodeURIComponent(anyLearn[1]);
      if (!['my-learning', 'home', 'search', 'browse', 'programs', 'certificates', 'degrees'].includes(slug.toLowerCase())) {
        return { courseSlug: slug, itemType: 'course', itemId: null };
      }
    }
    return null;
  }

  function isVideoLecturePage() {
    const route = parseCourseraRoute();
    if (route && route.itemType === 'lecture') return true;
    const videos = findVideos(document);
    return videos.some((v) => v.offsetParent !== null || (Number.isFinite(v.duration) && v.duration > 0));
  }

  function isSupplementPage() {
    const route = parseCourseraRoute();
    return Boolean(route && route.itemType === 'supplement' && route.itemId);
  }

  function getCsrfToken() {
    const m = document.cookie.match(/(?:^|;\s*)csrf3-token=([^;]+)/i);
    return m ? decodeURIComponent(m[1]) : '';
  }

  async function courseraFetch(url, options = {}, timeoutMs = 8000) {
    const method = (options.method || 'GET').toUpperCase();
    const headers = {
      'X-Requested-With': 'XMLHttpRequest',
      'X-Coursera-Application': 'nautilus',
      'X-Coursera-Version': 'ondemand',
      ...options.headers,
    };
    if (method === 'GET') {
      delete headers['Content-Type'];
    } else if (!headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const csrf = getCsrfToken();
    if (csrf) {
      headers['X-CSRF3-Token'] = csrf;
      headers['X-CSRFToken'] = csrf;
    }
    return fetchWithTimeout(url, { ...options, method, credentials: 'include', headers }, timeoutMs);
  }

  async function getCourseId(courseSlug) {
    try {
      const res = await courseraFetch(
        `https://www.coursera.org/api/onDemandCourses.v1?q=slug&slug=${encodeURIComponent(courseSlug)}&fields=id`
      );
      if (!res.ok) return null;
      const data = await res.json();
      return data?.elements?.[0]?.id ? String(data.elements[0].id) : null;
    } catch {
      return null;
    }
  }

  async function getCourseraUserId() {
    if (cachedUserId) return cachedUserId;

    // 1. Check inline Apollo/user script payloads (matches coursera-skip-tool)
    try {
      const scripts = document.getElementsByTagName('script');
      for (const s of scripts) {
        const txt = s.textContent;
        if (!txt) continue;
        if (txt.includes('"email_address"') && txt.includes('"id"')) {
          const m = txt.match(/"id"\s*:\s*(\d+)/);
          if (m && m[1]) {
            cachedUserId = m[1];
            return cachedUserId;
          }
        }
        if (txt.includes('ROOT_QUERY') && txt.includes('userId')) {
          const m2 = txt.match(/"userId"\s*:\s*(\d+)/);
          if (m2 && m2[1]) {
            cachedUserId = m2[1];
            return cachedUserId;
          }
        }
      }
    } catch {
      // ignore
    }

    try {
      const entries = performance.getEntriesByType('resource');
      for (const entry of entries) {
        const match = entry.name.match(/\/api\/(?:opencourse|onDemand[^/]*)\.v\d+\/user\/(\d+)\//i);
        if (match && match[1]) {
          cachedUserId = match[1];
          return cachedUserId;
        }
      }
    } catch {
      // ignore
    }

    const tryEndpoint = async (url, extractor) => {
      const res = await courseraFetch(url, { method: 'GET' }, 3000);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const id = extractor(data);
      if (!id) throw new Error('No userId');
      return String(id);
    };

    try {
      const id = await Promise.any([
        tryEndpoint('https://www.coursera.org/api/users.v1?q=me&fields=id', (d) => d?.elements?.[0]?.id),
        tryEndpoint('https://www.coursera.org/api/memberships.v1?q=me', (d) => d?.elements?.[0]?.userId),
        tryEndpoint('https://www.coursera.org/api/adminUserPermissions.v1?q=my', (d) => d?.elements?.[0]?.id || d?.elements?.[0]?.userId),
      ]);
      cachedUserId = id;
      return cachedUserId;
    } catch {
      return null;
    }
  }

  async function sendCourseraVideoEvent(userId, courseSlug, itemId, eventType) {
    const url = `https://www.coursera.org/api/opencourse.v1/user/${encodeURIComponent(userId)}/course/${encodeURIComponent(courseSlug)}/item/${encodeURIComponent(itemId)}/lecture/videoEvents/${eventType}?autoEnroll=false`;
    const res = await courseraFetch(url, {
      method: 'POST',
      body: JSON.stringify({ contentRequestBody: {} }),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data: json };
  }

  async function getVideoMeta(courseId, itemId, allowDomFallback = false) {
    if (courseId && itemId) {
      const fields = [
        'onDemandVideos.v1(id%2Cduration%2Cname%2Csources%2Csubtitles%2CsubtitlesVtt%2CsubtitlesTxt)',
        'disableSkippingForward',
        'startMs',
        'endMs',
      ].join('%2C');
      const url = `https://www.coursera.org/api/onDemandLectureVideos.v1/${encodeURIComponent(courseId)}~${encodeURIComponent(itemId)}/?includes=video&fields=${fields}`;
      try {
        const res = await courseraFetch(url);
        if (res.ok) {
          const data = await res.json();
          const video = data?.linked?.['onDemandVideos.v1']?.[0] || data?.elements?.[0]?.video;
          if (video && video.id) {
            let durationMs = video.duration;
            if (!durationMs && allowDomFallback) {
              const vEl = getActiveVideo();
              if (vEl && Number.isFinite(vEl.duration)) durationMs = Math.round(vEl.duration * 1000);
            }
            return { videoId: video.id, duration: durationMs || 0 };
          }
        }
      } catch {
        // ignore
      }
    }
    if (allowDomFallback) {
      const vEl = getActiveVideo();
      if (vEl && Number.isFinite(vEl.duration) && vEl.duration > 0) {
        return { videoId: itemId, duration: Math.round(vEl.duration * 1000) };
      }
    }
    return null;
  }

  async function reportVideoProgress(userId, courseId, videoId, durationMs) {
    const progressId = `${userId}~${courseId}~${videoId}`;
    const validDuration = typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 9999999;
    const viewedUpTo = Math.max(0, validDuration - 1000);
    for (const method of ['POST', 'PUT']) {
      try {
        const res = await courseraFetch(
          `https://www.coursera.org/api/onDemandVideoProgresses.v1/${encodeURIComponent(progressId)}`,
          { method, body: JSON.stringify({ viewedUpTo, videoProgressId: progressId }) }
        );
        if (res.ok || res.status === 204) return true;
      } catch {
        // try next method
      }
    }
    return false;
  }

  async function markLectureCompletedApi(userId, courseId, courseSlug, itemId, isBulk = false) {
    // Step 1: Fast videoEvents/ended path
    try {
      const res1 = await sendCourseraVideoEvent(userId, courseSlug, itemId, 'ended');
      const st1 = res1.data?.videoProgress?.progressState;
      if (res1.ok && (!st1 || st1 === 'Completed')) return { success: true };
      if (res1.status === 401 || res1.status === 403) {
        return { success: false, authError: true, error: `HTTP ${res1.status}: Enroll in course first.` };
      }
    } catch {
      // continue to metadata path
    }

    // Step 2: Fetch video metadata -> report viewedUpTo -> fallback PUT or videoEvents/ended retry
    const meta = await getVideoMeta(courseId, itemId, !isBulk);
    if (!meta) {
      const putUrls = [
        courseId ? `https://www.coursera.org/api/opencourse.v1/user/${encodeURIComponent(userId)}/course/${encodeURIComponent(courseId)}/item/${encodeURIComponent(itemId)}/progressState` : null,
        `https://www.coursera.org/api/opencourse.v1/user/${encodeURIComponent(userId)}/course/${encodeURIComponent(courseSlug)}/item/${encodeURIComponent(itemId)}/progressState`,
      ].filter(Boolean);
      for (const url of putUrls) {
        try {
          const fb = await courseraFetch(url, {
            method: 'PUT',
            body: JSON.stringify({ progressState: 'COMPLETED' }),
          });
          if (fb.ok) return { success: true };
          if (fb.status === 401 || fb.status === 403) return { success: false, authError: true };
        } catch {
          // continue
        }
      }
      return { success: false };
    }

    const progressOk = await reportVideoProgress(userId, courseId || courseSlug, meta.videoId, meta.duration);
    const maxAttempts = isBulk ? 3 : 4;
    const waitMs = isBulk ? 2000 : 2500;
    for (let i = 0; i < maxAttempts; i++) {
      await sleep(waitMs);
      try {
        const retry = await sendCourseraVideoEvent(userId, courseSlug, itemId, 'ended');
        if (retry.ok) return { success: true };
        if (retry.status === 401 || retry.status === 403) return { success: false, authError: true };
      } catch {
        // keep retrying
      }
    }
    return { success: progressOk };
  }

  async function markSupplementCompletedApi(userId, courseId, itemId) {
    if (!courseId || !itemId || !userId) return { success: false };
    try {
      const res = await courseraFetch('https://www.coursera.org/api/onDemandSupplementCompletions.v1', {
        method: 'POST',
        body: JSON.stringify({ courseId, itemId, userId: Number(userId) }),
      });
      if (res.ok || res.status === 204) return { success: true };
      if (res.status === 401 || res.status === 403) return { success: false, authError: true };
    } catch {
      // ignore
    }
    return { success: false };
  }

  async function markVideoCompleteViaApi(route) {
    if (!route || !route.itemId) return false;
    const userId = await getCourseraUserId();
    if (!userId) return false;
    const courseId = await getCourseId(route.courseSlug);
    if (route.itemType === 'supplement') {
      const supRes = await markSupplementCompletedApi(userId, courseId, route.itemId);
      return Boolean(supRes.success);
    }
    if (route.itemType !== 'lecture') return false;
    const lecRes = await markLectureCompletedApi(userId, courseId, route.courseSlug, route.itemId, false);
    return Boolean(lecRes.success);
  }

  function findVideos(root = document) {
    let videos = Array.from(root.querySelectorAll('video'));
    const allElements = root.querySelectorAll('*');
    for (const el of allElements) {
      if (el.shadowRoot) {
        videos = videos.concat(findVideos(el.shadowRoot));
      }
    }
    return videos;
  }

  function isValidMainVideo(v) {
    const rect = v.getBoundingClientRect();
    const isLarge = rect.width >= 300 && rect.height >= 180;
    const isBackgroundLike = v.muted && (v.autoplay || v.loop) && !v.controls;
    return isLarge && !isBackgroundLike;
  }

  function getActiveVideo() {
    const all = findVideos(document).filter((v) => Number.isFinite(v.duration) && v.duration > 0);
    if (all.length === 0) return null;

    const valid = all.filter(isValidMainVideo);
    const pool = valid.length > 0 ? valid : all;

    const playing = pool.find((v) => !v.paused && !v.ended && v.readyState >= 1);
    if (playing) return playing;

    return pool.reduce((largest, cur) => {
      const la = largest.getBoundingClientRect().width * largest.getBoundingClientRect().height;
      const ca = cur.getBoundingClientRect().width * cur.getBoundingClientRect().height;
      return ca > la ? cur : largest;
    }, pool[0]);
  }

  async function waitForPlayableVideo(timeoutMs = 2000) {
    const existing = getActiveVideo();
    if (existing) return existing;

    const rawVideos = findVideos(document);
    if (rawVideos.length === 0) return null;
    const vid = rawVideos[0];

    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        vid.removeEventListener('loadedmetadata', onMeta);
        resolve(getActiveVideo() || null);
      };
      const onMeta = () => done();
      const timer = setTimeout(done, timeoutMs);
      vid.addEventListener('loadedmetadata', onMeta, { once: true });
    });
  }

  async function performFrameVideoSkip(mode = 'end', seconds = 85) {
    const video = await waitForPlayableVideo(2000);
    if (!video) return false;

    if (mode === 'forward') {
      video.currentTime = Math.min(video.currentTime + seconds, video.duration);
      return true;
    }

    const prevRate = video.playbackRate || 1;
    video.muted = true;
    try {
      video.playbackRate = 16;
    } catch {
      try {
        video.playbackRate = 4;
      } catch {
        // ignore unsupported playbackRate
      }
    }

    video.currentTime = Math.max(0, video.duration - 0.5);

    const waitEnded = new Promise((resolve) => {
      if (video.ended) {
        resolve(true);
        return;
      }
      const finish = () => {
        clearTimeout(timer);
        video.removeEventListener('ended', onEnd);
        resolve(true);
      };
      const onEnd = () => finish();
      const timer = setTimeout(() => {
        video.removeEventListener('ended', onEnd);
        resolve(false);
      }, 2200);
      video.addEventListener('ended', onEnd, { once: true });
    });

    video.play().catch(() => { });
    const endedNaturally = await waitEnded;

    if (!endedNaturally && !video.ended) {
      video.currentTime = video.duration;
      video.dispatchEvent(new Event('timeupdate', { bubbles: true }));
      video.dispatchEvent(new Event('ended', { bubbles: true }));
    }

    try {
      video.playbackRate = prevRate;
    } catch {
      // ignore
    }
    return true;
  }

  async function syncDomVideoToEnd() {
    return performFrameVideoSkip('end', 85);
  }

  function findNextItemButton() {
    const selectors = [
      'button[data-testid="next-item-button"]',
      'a[data-testid="next-item-button"]',
      'button[data-testid="next-button"]',
      'a[aria-label*="Next Item" i]',
      'button[aria-label*="Next Item" i]',
      'button[aria-label*="Go to next item" i]',
      'a[aria-label*="Go to next item" i]',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && !el.disabled && el.getAttribute('aria-disabled') !== 'true') return el;
    }

    const candidates = Array.from(document.querySelectorAll('button, a[role="button"], a[href*="/learn/"]'));
    return candidates.find((el) => {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
      const txt = normalizeText(el.innerText || el.getAttribute('aria-label') || '');
      return /^(go to next item|next item|next)$/i.test(txt);
    });
  }

  async function skipCurrentVideo(options = {}) {
    if (isSkippingVideo || isSkippingCourse) {
      return { ok: false, error: 'Skip operation already in progress.' };
    }

    isSkippingVideo = true;
    try {
      const route = parseCourseraRoute();
      const onVideo = isVideoLecturePage();
      const onSupplement = isSupplementPage();

      if (!onVideo && !onSupplement) {
        const msg = 'Open a video lecture or reading item (or use Skip Entire Course).';
        if (!options.silent) showToast(msg, true);
        return { ok: false, error: msg };
      }

      const autoNext = options.autoNext !== false;

      updatePanelStatus(onSupplement ? 'Marking reading as read...' : 'Completing current video...', 'info');

      if (onSupplement) {
        const supDone = await markVideoCompleteViaApi(route).catch(() => false);
        if (!supDone) {
          const msg = 'Could not mark reading complete. Ensure you are enrolled.';
          updatePanelStatus(msg, 'warn');
          if (!options.silent) showToast(msg, true);
          return { ok: false, error: msg };
        }
        let msg = 'Reading marked as completed!';
        if (autoNext) {
          await sleep(900);
          const nextBtn = findNextItemButton();
          if (nextBtn) {
            nextBtn.click();
            msg = 'Reading marked read! Moving next...';
          }
        }
        updatePanelStatus(msg, 'ok');
        showToast(msg);
        return { ok: true, message: msg };
      }

      const [apiDone, domDone, broadcastRes] = await Promise.all([
        markVideoCompleteViaApi(route).catch(() => false),
        syncDomVideoToEnd(),
        chrome.runtime.sendMessage({ action: 'BROADCAST_SKIP_VIDEO', mode: 'end', skipTopFrame: true }).catch(() => ({ ok: false })),
      ]);

      if (!apiDone && !domDone && !(broadcastRes && broadcastRes.ok)) {
        const msg = 'Waiting: video metadata or Coursera session unavailable.';
        updatePanelStatus(msg, 'warn');
        if (!options.silent) showToast(msg, true);
        return { ok: false, error: msg };
      }

      let msg = apiDone ? 'Video marked completed!' : 'Video player skipped to end!';

      if (autoNext) {
        updatePanelStatus('Video skipped — moving to next...', 'ok');
        await sleep(1300);
        const nextBtn = findNextItemButton();
        if (nextBtn) {
          nextBtn.click();
          msg = 'Video skipped! Moving to next item...';
        } else {
          msg = 'Video completed (Next button not found).';
        }
      }

      showToast(msg);
      return { ok: true, message: msg };
    } catch (err) {
      const msg = err?.message || 'Failed to skip lesson.';
      updatePanelStatus(msg, 'error');
      if (!options.silent) showToast(msg, true);
      return { ok: false, error: msg };
    } finally {
      isSkippingVideo = false;
    }
  }

  function renderCourseProgressHud(state) {
    if (!IS_TOP_FRAME) return;
    if (!state) return;

    const total = Number(state.total) || 0;
    const processed = Number(state.processed) || 0;
    const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
    const countLabel = total > 0 ? `${processed} / ${total}` : '...';
    const pctLabel = total > 0 ? `${pct}%` : 'Starting';

    // Update Floating Panel compact progress bar if mounted
    if (panelRefs) {
      if (panelRefs.courseProgressBox) {
        panelRefs.courseProgressBox.style.display = state.visible !== false ? 'flex' : 'none';
      }
      if (panelRefs.courseProgressCount) {
        panelRefs.courseProgressCount.textContent = total > 0 ? `${countLabel} (${pct}%)` : '...';
        panelRefs.courseProgressCount.style.color =
          state.tone === 'ok' ? '#00ff88' : state.tone === 'error' ? '#f87171' : '#38bdf8';
      }
      if (panelRefs.courseProgressLabel) {
        panelRefs.courseProgressLabel.textContent = state.shortLabel || state.message || 'Skipping...';
      }
      if (panelRefs.courseProgressFill) {
        panelRefs.courseProgressFill.style.width = `${pct}%`;
      }
      if (panelRefs.skipCourseBtn) {
        panelRefs.skipCourseBtn.disabled = Boolean(state.active);
        panelRefs.skipCourseBtn.textContent = state.active
          ? (total > 0 ? `Skipping ${countLabel} (${pct}%)` : 'Fetching Course...')
          : 'Skip Entire Course (Alt+S)';
      }
    }

    // Also render prominent top-center on-page HUD so progress is unmistakably visible
    let hud = document.getElementById('cqa-course-hud');
    if (state.visible === false) {
      if (hud) hud.remove();
      return;
    }

    if (!hud) {
      hud = document.createElement('div');
      hud.id = 'cqa-course-hud';
      hud.style.cssText =
        'all:initial;position:fixed !important;top:16px !important;left:50% !important;transform:translateX(-50%) !important;z-index:2147483647 !important;min-width:340px !important;max-width:460px !important;width:calc(100vw - 32px) !important;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif !important;pointer-events:auto !important;';
      const sr = hud.attachShadow({ mode: 'open' });
      let logoUrl = '';
      try {
        logoUrl = chrome.runtime.getURL('assets/guna-logo.png');
      } catch {
        logoUrl = '';
      }
      sr.innerHTML = `
        <style>
          * { box-sizing: border-box; }
          .hud-card {
            background: radial-gradient(circle at 10% 10%, rgba(0, 212, 255, 0.16), transparent 50%), rgba(8, 12, 24, 0.97);
            border: 1px solid rgba(0, 212, 255, 0.52);
            border-radius: 12px;
            padding: 11px 14px;
            color: #f8fafc;
            box-shadow: 0 14px 36px rgba(0,0,0,0.6), 0 0 24px rgba(168,85,247,0.22);
            display: flex;
            flex-direction: column;
            gap: 7px;
            backdrop-filter: blur(8px);
          }
          .hud-top { display:flex; align-items:center; justify-content:space-between; gap:10px; }
          .hud-brand { display:flex; align-items:center; gap:8px; min-width:0; }
          .hud-brand img { width:20px; height:20px; border-radius:50%; object-fit:cover; border:1px solid #00d4ff; }
          .hud-title { font-size:12px; font-weight:800; letter-spacing:0.2px; color:#f8fafc; white-space:nowrap; }
          .hud-metrics { display:flex; align-items:center; gap:7px; flex-shrink:0; }
          .hud-frac { font-size:15px; font-weight:900; color:#00d4ff; font-variant-numeric:tabular-nums; }
          .hud-pct { font-size:11px; font-weight:800; padding:2px 8px; border-radius:999px; background:rgba(0,212,255,0.16); border:1px solid rgba(0,212,255,0.45); color:#38bdf8; }
          .hud-track { width:100%; height:9px; border-radius:999px; background:rgba(255,255,255,0.1); overflow:hidden; }
          .hud-fill { width:0%; height:100%; border-radius:999px; background:linear-gradient(90deg, #00d4ff, #a855f7 55%, #00ff88); box-shadow:0 0 12px rgba(0,212,255,0.6); transition:width 0.28s ease; }
          .hud-msg { font-size:11.5px; font-weight:600; color:#cbd5e1; }
          .hud-msg.ok { color:#00ff88; }
          .hud-msg.error { color:#f87171; }
        </style>
        <div class="hud-card">
          <div class="hud-top">
            <div class="hud-brand">
              ${logoUrl ? `<img src="${logoUrl}" alt="logo" />` : ''}
              <span class="hud-title">CourseraCA · Course Skip Progress</span>
            </div>
            <div class="hud-metrics">
              <span id="hudFrac" class="hud-frac">0 / 0</span>
              <span id="hudPct" class="hud-pct">0%</span>
            </div>
          </div>
          <div class="hud-track"><div id="hudFill" class="hud-fill"></div></div>
          <div id="hudMsg" class="hud-msg">Preparing...</div>
        </div>
      `;
      (document.documentElement || document.body).appendChild(hud);
    }

    const sr = hud.shadowRoot;
    if (!sr) return;
    const fracEl = sr.getElementById('hudFrac');
    const pctEl = sr.getElementById('hudPct');
    const fillEl = sr.getElementById('hudFill');
    const msgEl = sr.getElementById('hudMsg');
    if (fracEl) {
      fracEl.textContent = countLabel;
      fracEl.style.color = state.tone === 'ok' ? '#00ff88' : state.tone === 'error' ? '#f87171' : '#00d4ff';
    }
    if (pctEl) pctEl.textContent = pctLabel;
    if (fillEl) fillEl.style.width = `${pct}%`;
    if (msgEl) {
      msgEl.textContent = state.message || '';
      msgEl.className = `hud-msg${state.tone === 'ok' ? ' ok' : state.tone === 'error' ? ' error' : ''}`;
    }
  }

  function emitCourseProgress({ active = true, processed = 0, total = 0, successCount = 0, failedCount = 0, message = '', shortLabel = '', tone = 'neutral', visible = true }) {
    const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
    const payload = {
      active,
      processed,
      total,
      successCount,
      failedCount,
      pct,
      message,
      shortLabel: shortLabel || (total > 0 ? `Completed ${successCount}/${total}` : 'Starting...'),
      tone,
      visible,
      updatedAt: Date.now(),
    };
    updatePanelStatus(message, tone === 'error' ? 'error' : tone === 'ok' ? 'ok' : 'info');
    renderCourseProgressHud(payload);
    chrome.storage.local.set({ courseSkipProgress: payload }).catch(() => { });
    chrome.runtime.sendMessage({ action: 'COURSE_SKIP_PROGRESS', ...payload }).catch(() => { });
  }

  async function skipEntireCourse() {
    if (isSkippingCourse || isSkippingVideo) {
      return { ok: false, error: 'Course skip already in progress.' };
    }

    isSkippingCourse = true;
    try {
      const route = parseCourseraRoute();
      if (!route || !route.courseSlug) {
        const msg = 'Open any Coursera course page (/learn/...) first.';
        emitCourseProgress({ active: false, message: msg, shortLabel: 'No course page', tone: 'error', visible: true });
        showToast(msg, true);
        setTimeout(() => renderCourseProgressHud({ visible: false, active: false }), 3500);
        return { ok: false, error: msg };
      }

      emitCourseProgress({
        active: true,
        processed: 0,
        total: 0,
        message: `Loading course curriculum for "${route.courseSlug}"...`,
        shortLabel: 'Loading curriculum...',
        tone: 'neutral',
      });

      const includes = 'modules,lessons,passableItemGroups,passableItemGroupChoices,passableLessonElements,items,tracks,gradePolicy,gradingParameters,embeddedContentMapping';
      const fields = 'moduleIds,onDemandCourseMaterialModules.v1(name,slug,description,timeCommitment,lessonIds,optional,learningObjectives),onDemandCourseMaterialLessons.v1(name,slug,timeCommitment,elementIds,optional,trackId),onDemandCourseMaterialPassableItemGroups.v1(requiredPassedCount,passableItemGroupChoiceIds,trackId),onDemandCourseMaterialPassableItemGroupChoices.v1(name,description,itemIds),onDemandCourseMaterialPassableLessonElements.v1(gradingWeight,isRequiredForPassing),onDemandCourseMaterialItems.v2(name,originalName,slug,timeCommitment,contentSummary,isLocked,lockableByItem,itemLockedReasonCode,trackId,lockedStatus,itemLockSummary),onDemandCourseMaterialTracks.v1(passablesCount),onDemandGradingParameters.v1(gradedAssignmentGroups),contentAtomRelations.v1(embeddedContentSourceCourseId,subContainerId)';
      const matUrl = `https://www.coursera.org/api/onDemandCourseMaterials.v2/?q=slug&slug=${encodeURIComponent(route.courseSlug)}&includes=${includes}&fields=${fields}&showLockedItems=true`;

      const matRes = await courseraFetch(matUrl, { method: 'GET' }, 15000);
      if (!matRes.ok) {
        const msg = `Could not fetch course curriculum (HTTP ${matRes.status}).`;
        emitCourseProgress({ active: false, message: msg, shortLabel: 'Fetch error', tone: 'error', visible: true });
        showToast(msg, true);
        setTimeout(() => renderCourseProgressHud({ visible: false, active: false }), 4000);
        return { ok: false, error: msg };
      }

      const material = await matRes.json();
      const allItems = material?.linked?.['onDemandCourseMaterialItems.v2'] || [];
      const items = allItems.filter(
        (item) => item?.contentSummary?.typeName && (item.contentSummary.typeName.includes('lecture') || item.contentSummary.typeName.includes('supplement'))
      );

      const total = items.length;
      if (total === 0) {
        const msg = 'No video or reading items found in this course.';
        emitCourseProgress({ active: false, message: msg, shortLabel: '0 items found', tone: 'error', visible: true });
        showToast(msg, true);
        setTimeout(() => renderCourseProgressHud({ visible: false, active: false }), 4000);
        return { ok: false, error: msg };
      }

      const courseId = material?.elements?.[0]?.id || (await getCourseId(route.courseSlug));
      const userId = await getCourseraUserId();
      if (!courseId || !userId) {
        const msg = 'Could not resolve Coursera user/course ID. Sign into Coursera and refresh.';
        emitCourseProgress({ active: false, processed: 0, total, message: msg, shortLabel: 'Auth missing', tone: 'error', visible: true });
        showToast(msg, true);
        setTimeout(() => renderCourseProgressHud({ visible: false, active: false }), 4000);
        return { ok: false, error: msg };
      }

      emitCourseProgress({
        active: true,
        processed: 0,
        total,
        successCount: 0,
        failedCount: 0,
        message: `Skipping 0 / ${total} course videos & readings...`,
        shortLabel: `Starting 0 / ${total}...`,
        tone: 'neutral',
      });

      const batchSize = 5;
      let processed = 0;
      let successCount = 0;
      let failedCount = 0;

      for (let i = 0; i < total; i += batchSize) {
        const batch = items.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (item) => {
            try {
              const typeName = item.contentSummary.typeName;
              const res = typeName.includes('lecture')
                ? await markLectureCompletedApi(userId, courseId, route.courseSlug, item.id, true)
                : await markSupplementCompletedApi(userId, courseId, item.id);
              if (res && res.success) successCount++;
              else failedCount++;
            } catch {
              failedCount++;
            }
          })
        );
        processed = Math.min(total, processed + batch.length);
        const failTxt = failedCount > 0 ? ` · ${failedCount} locked/failed` : '';
        emitCourseProgress({
          active: true,
          processed,
          total,
          successCount,
          failedCount,
          message: `Completed ${successCount} of ${total} videos & readings${failTxt}`,
          shortLabel: `${processed}/${total} processed`,
          tone: 'neutral',
        });
        if (processed < total) {
          await sleep(1500);
        }
      }

      const willReload = successCount > 0;
      const msg = willReload
        ? (failedCount === 0
          ? `Done! All ${successCount}/${total} completed — Refreshing page...`
          : `Done! ${successCount}/${total} completed (${failedCount} locked) — Refreshing page...`)
        : `No items completed (${failedCount}/${total} failed or locked).`;

      emitCourseProgress({
        active: false,
        processed: total,
        total,
        successCount,
        failedCount,
        message: msg,
        shortLabel: willReload ? 'Refreshing page...' : 'Complete (0 updated)',
        tone: willReload ? 'ok' : 'error',
        visible: true,
      });
      showToast(msg, !willReload);

      if (willReload) {
        await sleep(1300);
        window.location.reload();
      } else {
        setTimeout(() => renderCourseProgressHud({ visible: false, active: false }), 4500);
      }

      return { ok: willReload, message: msg, successCount, failedCount, total };
    } catch (err) {
      const msg = err?.message || 'Entire course skip failed.';
      emitCourseProgress({ active: false, message: msg, shortLabel: 'Error', tone: 'error', visible: true });
      showToast(msg, true);
      setTimeout(() => renderCourseProgressHud({ visible: false, active: false }), 4500);
      return { ok: false, error: msg };
    } finally {
      isSkippingCourse = false;
    }
  }

  // Watch Coursera SPA route changes reliably & keep Floating Panel alive (top frame only)
  if (IS_TOP_FRAME) {
    const keepAliveTimer = setInterval(() => {
      if (!chrome.runtime?.id) {
        clearInterval(keepAliveTimer);
        return;
      }
      const existingHost = document.getElementById('cqa-floating-host');
      const targetParent = document.documentElement || document.body;
      if (!existingHost || !panelRefs || !panelRefs.host?.isConnected) {
        mountFloatingPanel().catch(() => { });
      } else if (targetParent && existingHost.parentElement !== targetParent) {
        targetParent.appendChild(existingHost);
      }
      if (location.href !== lastSeenUrl) {
        lastSeenUrl = location.href;
        refreshFloatingPanel();
      }
    }, 800);

    window.addEventListener('resize', () => {
      if (chrome.runtime?.id) applyPanelLayout();
    });

    window.addEventListener('popstate', () => {
      if (!chrome.runtime?.id) return;
      lastSeenUrl = location.href;
      refreshFloatingPanel();
    });
  }

  // ==================== Quiz Extraction, Feedback & Low-Token Solving ====================

  function getQuizDocuments() {
    const docs = [document];
    document.querySelectorAll('iframe').forEach((frame) => {
      try {
        if (frame.contentDocument && !docs.includes(frame.contentDocument)) {
          docs.push(frame.contentDocument);
        }
      } catch {
        // Cross-origin frame
      }
    });
    return docs;
  }

  function isIgnoredQuizInput(el) {
    if (!el || typeof el.closest !== 'function') return true;
    if (el.closest('#cqa-floating-host, header, nav, [role="navigation"], [role="banner"]')) {
      return true;
    }
    const id = (el.id || '').toLowerCase();
    const name = (el.name || '').toLowerCase();
    const cls = typeof el.className === 'string' ? el.className.toLowerCase() : '';
    const type = (el.getAttribute('type') || '').toLowerCase();

    if (
      cls.includes('agreement-checkbox') ||
      id.includes('agreement') ||
      name.includes('agreement') ||
      id.includes('honor-code') ||
      name.includes('honor-code') ||
      Boolean(el.closest('.agreement-checkbox-base, [data-testid*="agreement"], [class*="honor-code"]'))
    ) {
      return true;
    }

    if (el.closest('.monaco-editor, .view-lines, [class*="CodeMirror"]')) {
      return true;
    }

    const row = el.closest('label, [role="checkbox"], div');
    const rowText = row ? normalizeText(row.innerText || row.textContent) : '';
    if (/(honou?r)\s*code|i agree to|accept\s+the\s+terms|understand\s+that\s+submitting/i.test(rowText)) {
      return true;
    }

    if (type === 'search' || type === 'hidden' || el.getAttribute('role') === 'searchbox') {
      return true;
    }
    if (el.tagName === 'INPUT' && (type === 'text' || type === '' || type === 'number')) {
      const hint = `${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''}`.toLowerCase();
      if (hint.includes('search')) return true;
    }
    if (el.tagName === 'TEXTAREA') {
      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      if (cls.includes('inputarea') || aria.includes('editor')) return true;
    }

    return false;
  }

  function isQuizMetadataNoise(text) {
    if (!text) return true;
    return /^(question\s*\d+(\s*of\s*\d+)?|\d+(\.\d+)?\s*\/\s*\d+(\.\d+)?\s*points?|\d+(\.\d+)?\s*points?|multiple[\s-]*choice|single[\s-]*choice|checkboxes|short\s*answer|required|\*)$/i.test(
      text.trim()
    );
  }

  function stripQuizNoise(text) {
    return String(text || '')
      .replace(/^\d+\.\s+(?=[A-Za-z("'])/, '')
      .replace(/(?:^|\n)\s*\d+(?:\.\d+)?\s*(?:\/\s*\d+(?:\.\d+)?\s*)?points?\s*(?=\n|$)/gi, '\n')
      .replace(/(?:^|\n)\s*Question\s+\d+\s*(?:\n|$)/gi, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function extractStructuredText(node) {
    if (!node) return '';
    const monacoLines = node.querySelectorAll?.('.view-lines .view-line');
    if (monacoLines && monacoLines.length > 0) {
      const code = Array.from(monacoLines)
        .map((line) => (line.innerText || line.textContent || '').replace(/\u00a0/g, ' '))
        .join('\n')
        .trim();
      if (code) return code;
    }

    const clone = node.cloneNode(true);
    clone
      .querySelectorAll?.(
        'input, [data-testid*="Feedback"], [data-testid*="feedback" i], [class*="Feedback"], script, style'
      )
      .forEach((n) => n.remove());

    // Preserve <pre> code blocks & explicit line breaks cleanly
    clone.querySelectorAll?.('br').forEach((br) => br.replaceWith('\n'));
    clone.querySelectorAll?.('pre, p, li').forEach((blk) => {
      if (!blk.textContent.endsWith('\n')) blk.append('\n');
    });

    const raw = (clone.textContent || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[ \t]+$/g, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return raw;
  }

  function canvasToScaledJpegBase64(srcCanvas, maxDim = 768) {
    const w = srcCanvas.width || 0;
    const h = srcCanvas.height || 0;
    if (w < 32 || h < 32) return null;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const out = document.createElement('canvas');
    out.width = tw;
    out.height = th;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, tw, th);
    ctx.drawImage(srcCanvas, 0, 0, tw, th);
    const dataUrl = out.toDataURL('image/jpeg', 0.84);
    const idx = dataUrl.indexOf(',');
    return idx >= 0 ? { mimeType: 'image/jpeg', data: dataUrl.slice(idx + 1) } : null;
  }

  async function captureVisualElAsBase64(el) {
    if (!el) return null;
    try {
      if (el.tagName === 'CANVAS') {
        return canvasToScaledJpegBase64(el);
      }

      if (el.tagName === 'SVG') {
        const rect = el.getBoundingClientRect();
        if (rect.width < 48 || rect.height < 48) return null;
        const xml = new XMLSerializer().serializeToString(el);
        const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
        const blobUrl = URL.createObjectURL(blob);
        try {
          const loaded = await new Promise((resolve) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => resolve(null);
            img.src = blobUrl;
          });
          if (!loaded) return null;
          const tmp = document.createElement('canvas');
          tmp.width = Math.max(1, Math.round(rect.width));
          tmp.height = Math.max(1, Math.round(rect.height));
          tmp.getContext('2d').drawImage(loaded, 0, 0, tmp.width, tmp.height);
          return canvasToScaledJpegBase64(tmp);
        } finally {
          URL.revokeObjectURL(blobUrl);
        }
      }

      if (el.tagName === 'IMG') {
        const src = el.currentSrc || el.getAttribute('src') || '';
        if (!src || src.startsWith('chrome-extension://') || src.includes('guna-logo')) return null;
        const w = el.naturalWidth || el.width || 0;
        const h = el.naturalHeight || el.height || 0;
        if ((w > 0 && w < 40) || (h > 0 && h < 40)) return null;

        // Try direct canvas first (works for data: URLs & same-origin or already CORS-enabled imgs)
        if (el.complete && w >= 40) {
          try {
            const tmp = document.createElement('canvas');
            tmp.width = w;
            tmp.height = h;
            tmp.getContext('2d').drawImage(el, 0, 0);
            const direct = canvasToScaledJpegBase64(tmp);
            if (direct) return direct;
          } catch {
            // Canvas tainted; retry via CORS anonymous request below
          }
        }

        // Retry with crossOrigin = 'anonymous' + cache-buster so CloudFront/S3 serves CORS headers
        const corsUrl = src.startsWith('data:')
          ? src
          : `${src}${src.includes('?') ? '&' : '?'}_cqa=1`;
        const corsImg = await new Promise((resolve) => {
          const im = new Image();
          im.crossOrigin = 'anonymous';
          im.onload = () => resolve(im);
          im.onerror = () => resolve(null);
          im.src = corsUrl;
        });
        if (!corsImg) return null;
        const cw = corsImg.naturalWidth || corsImg.width || 0;
        const ch = corsImg.naturalHeight || corsImg.height || 0;
        if (cw < 40 || ch < 40) return null;
        const tmp = document.createElement('canvas');
        tmp.width = cw;
        tmp.height = ch;
        tmp.getContext('2d').drawImage(corsImg, 0, 0);
        return canvasToScaledJpegBase64(tmp);
      }
    } catch {
      return null;
    }
    return null;
  }

  function isOptionSubtree(el, stopAt) {
    let cur = el;
    while (cur && cur !== stopAt) {
      if (
        cur.matches?.(
          'label, [role="radio"], [role="checkbox"], [role="radiogroup"], .rc-Option, [data-testid*="option"]'
        )
      ) {
        return true;
      }
      if (cur !== stopAt && cur.querySelector?.('input[type="radio"], input[type="checkbox"]')) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function getOptionLabel(input, doc = document) {
    const cleanMarker = (s) => stripQuizNoise(s).replace(/^[○◉□■✓✗]\s*/, '').trim();

    const labelledBy = input.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts = labelledBy
        .split(/\s+/)
        .map((id) => doc.getElementById(id))
        .filter(Boolean)
        .map((node) => cleanMarker(extractStructuredText(node)))
        .filter(Boolean);
      if (parts.length > 0) return parts.join(' ');
    }

    const labelEl =
      input.closest('label') ||
      (input.id ? doc.querySelector(`label[for="${CSS.escape(input.id)}"]`) : null);
    if (labelEl) {
      const cml = labelEl.querySelector('[data-testid="cml-viewer"], .rc-CML');
      const txt = cleanMarker(extractStructuredText(cml || labelEl));
      if (txt) return txt;
    }

    const optRow = input.closest('.rc-Option, [data-testid*="option"], [role="radio"], [role="checkbox"]');
    if (optRow) {
      const txt = cleanMarker(extractStructuredText(optRow));
      if (txt) return txt;
    }

    const aria = cleanMarker(input.getAttribute('aria-label') || '');
    if (aria) return aria;

    const parent = input.parentElement;
    return parent ? cleanMarker(extractStructuredText(parent)) : normalizeText(input.value || '');
  }

  async function extractOptionImages(inputs) {
    const images = [];
    for (let i = 0; i < inputs.length; i++) {
      const inp = inputs[i];
      const holder = inp.closest('label, .rc-Option, [data-testid*="option"], [role="radio"], [role="checkbox"]') || inp.parentElement;
      if (!holder) continue;
      const visual = holder.querySelector('img, canvas, svg');
      if (!visual) continue;
      const encoded = await captureVisualElAsBase64(visual);
      if (encoded) {
        images.push({ optIdx: i, ...encoded });
      }
    }
    return images;
  }

  async function findStemImages(container) {
    const candidates = [];
    const seenSrc = new Set();
    const pushCand = (el) => {
      if (!el) return;
      const key = el.tagName === 'IMG' ? el.currentSrc || el.getAttribute('src') || el : el;
      if (seenSrc.has(key)) return;
      seenSrc.add(key);
      candidates.push(el);
    };

    if (container) {
      container.querySelectorAll('img, canvas, svg').forEach((el) => {
        if (!isOptionSubtree(el, container)) pushCand(el);
      });
      // Preceding sibling figures/images above question stem
      let prev = container.previousElementSibling;
      for (let i = 0; i < 3 && prev; i++) {
        if (prev.querySelector?.('input[type="radio"], input[type="checkbox"]')) break;
        if (prev.matches?.('img, canvas, svg')) pushCand(prev);
        prev.querySelectorAll?.('img, canvas, svg').forEach(pushCand);
        prev = prev.previousElementSibling;
      }
    }

    const out = [];
    for (const el of candidates) {
      if (out.length >= 2) break;
      const encoded = await captureVisualElAsBase64(el);
      if (encoded) out.push(encoded);
    }
    return out;
  }

  function getQuestionPrompt(container, doc = document, optionLabels = [], groupInputs = []) {
    const optionSet = new Set((optionLabels || []).map((o) => normalizeText(o).toLowerCase()).filter(Boolean));
    const isNotOptionText = (txt) => {
      const norm = normalizeText(txt);
      return Boolean(norm) && !optionSet.has(norm.toLowerCase()) && !isQuizMetadataNoise(norm);
    };

    // 1. Collect ALL non-overlapping CML / prompt / pre blocks inside container (prevents losing multi-paragraph / code stems!)
    if (container) {
      const blockSelectors = '[data-testid="legend"], [data-testid="cml-viewer"], .rc-CML, [data-testid*="question-prompt"], [data-testid="prompt"], pre';
      const rawEls = Array.from(container.querySelectorAll(blockSelectors)).filter(
        (el) =>
          !isOptionSubtree(el, container) &&
          !el.closest('[data-testid*="Feedback"], [data-testid*="feedback" i], [class*="Feedback"]')
      );
      // Keep only outermost prompt blocks (ignore child <p>/<code>/<pre> inside an already selected .rc-CML)
      const topEls = rawEls.filter((el) => !rawEls.some((other) => other !== el && other.contains(el)));
      const joinedParts = [];
      const seenParts = new Set();
      for (const el of topEls) {
        const txt = stripQuizNoise(extractStructuredText(el));
        const norm = normalizeText(txt);
        if (isNotOptionText(txt) && !seenParts.has(norm)) {
          seenParts.add(norm);
          joinedParts.push(txt);
        }
      }
      if (joinedParts.length > 0) {
        return joinedParts.join('\n');
      }
    }

    // 2. aria-labelledby on group/radiogroup
    const groupNodes = [];
    if (container?.matches?.('[role="radiogroup"], [role="group"]')) groupNodes.push(container);
    container?.querySelectorAll?.('[role="radiogroup"], [role="group"]').forEach((g) => groupNodes.push(g));
    if (groupInputs[0]) {
      const g = groupInputs[0].closest('[role="radiogroup"], [role="group"]');
      if (g && !groupNodes.includes(g)) groupNodes.push(g);
    }

    for (const grp of groupNodes) {
      const ids = (grp.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
      const labelTexts = ids
        .map((id) => doc.getElementById(id))
        .filter(Boolean)
        .map((el) => stripQuizNoise(extractStructuredText(el)))
        .filter(isNotOptionText);
      if (labelTexts.length > 0) {
        return labelTexts.join('\n');
      }
    }

    // 3. Headings / paragraphs inside container outside options
    if (container) {
      const headingEls = Array.from(container.querySelectorAll('legend, [role="heading"], h2, h3, h4, p')).filter(
        (el) => !isOptionSubtree(el, container) && !el.closest('[data-testid*="Feedback"], [data-testid*="feedback" i]')
      );
      const nonNested = headingEls.filter((el) => !headingEls.some((other) => other !== el && other.contains(el)));
      const parts = nonNested.map((el) => stripQuizNoise(extractStructuredText(el))).filter(isNotOptionText);
      if (parts.length > 0) return parts.join('\n');

      // 4. Clone container minus options/feedback
      const clone = container.cloneNode(true);
      clone
        .querySelectorAll(
          'label, input, textarea, [data-slate-editor="true"], [role="radiogroup"], [role="radio"], [role="checkbox"], button, [data-testid*="Feedback"], [data-testid*="feedback" i], [class*="Feedback"]'
        )
        .forEach((n) => n.remove());
      const cleaned = stripQuizNoise(extractStructuredText(clone));
      if (isNotOptionText(cleaned) && cleaned.length > 2) return cleaned;
    }

    // 5. Preceding sibling stem fallback
    const anchors = [container, groupInputs[0]?.closest('[role="radiogroup"], [role="group"]')].filter(Boolean);
    for (const anchor of anchors) {
      let sib = anchor.previousElementSibling;
      let steps = 0;
      const sibTexts = [];
      while (sib && steps < 4) {
        if (!sib.querySelector('input[type="radio"], input[type="checkbox"], textarea, [data-slate-editor="true"]')) {
          const txt = stripQuizNoise(extractStructuredText(sib));
          if (isNotOptionText(txt)) sibTexts.unshift(txt);
        } else {
          break;
        }
        sib = sib.previousElementSibling;
        steps++;
      }
      if (sibTexts.length > 0) return sibTexts.join('\n');
    }

    return '';
  }

  function collectQuestionEntries() {
    const entries = [];
    const seenInputSets = new Set();

    for (const doc of getQuizDocuments()) {
      const assignedInputs = new Set();

      const getNonIgnoredInputs = (root) =>
        Array.from(
          root.querySelectorAll(
            'input[type="radio"], input[type="checkbox"], div[data-slate-editor="true"], textarea, input[type="text"], input[type="number"], input:not([type])'
          )
        ).filter((el) => !isIgnoredQuizInput(el));

      const registerGroup = (container, type, inputs) => {
        if (!inputs || inputs.length === 0) return;
        const fresh = inputs.filter((inp) => !assignedInputs.has(inp));
        if (fresh.length === 0) return;
        fresh.forEach((inp) => assignedInputs.add(inp));
        const signature = fresh.map((_, i) => i).join(',');
        if (container && seenInputSets.has(container) && fresh.length === 0) return;
        entries.push({ doc, container, type, inputs: fresh, sig: signature });
      };

      // Pass 1: Specific Coursera graded submission parts first
      const explicitCandidates = Array.from(
        doc.querySelectorAll(
          '[data-testid="part-Submission_MultipleChoiceQuestion"], [data-testid="part-Submission_CheckboxQuestion"], [data-testid="part-Submission_TextInputQuestion"], [data-testid="part-Submission_NumericQuestion"], [data-testid^="part-Submission_"], .rc-FormPartsQuestion, [data-testid="question-container"], div.css-1tfphom, [data-testid^="part-"]'
        )
      ).filter((el) => {
        if (el.matches('[data-testid*="Feedback"], [data-testid*="feedback" i], [data-testid*="title"]')) return false;
        const inputs = getNonIgnoredInputs(el);
        return inputs.length > 0;
      });

      const explicitContainers = explicitCandidates.filter(
        (el) => !explicitCandidates.some((other) => other !== el && el.contains(other))
      );

      for (const box of explicitContainers) {
        const inputs = getNonIgnoredInputs(box);
        const radios = inputs.filter((el) => el.type === 'radio');
        const checkboxes = inputs.filter((el) => el.type === 'checkbox');
        const textFields = inputs.filter((el) => el.type !== 'radio' && el.type !== 'checkbox');

        if (radios.length > 0) {
          const byName = new Map();
          radios.forEach((r, i) => {
            const k = r.name || `radio_${i}`;
            if (!byName.has(k)) byName.set(k, []);
            byName.get(k).push(r);
          });
          if (byName.size <= 1) {
            registerGroup(box, 'single', radios);
          } else {
            for (const grp of byName.values()) {
              registerGroup(grp[0].closest('[role="radiogroup"], fieldset') || box, 'single', grp);
            }
          }
        }
        if (checkboxes.length > 0) {
          registerGroup(box, 'multiple', checkboxes);
        }
        for (const tf of textFields) {
          registerGroup(box, 'text', [tf]);
        }
      }

      // Pass 2: Fallback ungrouped inputs
      const remaining = getNonIgnoredInputs(doc).filter((el) => !assignedInputs.has(el));
      const remRadios = remaining.filter((el) => el.type === 'radio');
      const remCheckboxes = remaining.filter((el) => el.type === 'checkbox');
      const remText = remaining.filter((el) => el.type !== 'radio' && el.type !== 'checkbox');

      const findTightQuestionBox = (groupEls) => {
        const anchor =
          groupEls[0].closest('[role="radiogroup"], [role="group"], fieldset') || groupEls[0].parentElement;
        if (!anchor) return doc.body;
        let cur = anchor;
        let best = anchor;
        for (let depth = 0; depth < 6; depth++) {
          const p = cur.parentElement;
          if (!p || p.tagName === 'FORM' || p.tagName === 'MAIN' || p.tagName === 'BODY') break;
          const allInP = getNonIgnoredInputs(p);
          const groupSet = new Set(groupEls);
          if (allInP.some((inp) => !groupSet.has(inp))) break;
          best = p;
          if (p.querySelector('[data-testid="cml-viewer"], .rc-CML, h3, h4, legend')) break;
          cur = p;
        }
        return best;
      };

      const radioBuckets = new Map();
      remRadios.forEach((r, idx) => {
        const rg = r.closest('[role="radiogroup"], fieldset');
        const key = r.name ? `name:${r.name}` : rg ? rg : `solo:${idx}`;
        if (!radioBuckets.has(key)) radioBuckets.set(key, []);
        radioBuckets.get(key).push(r);
      });
      for (const grp of radioBuckets.values()) {
        registerGroup(findTightQuestionBox(grp), 'single', grp);
      }

      const checkboxBuckets = new Map();
      let cbAnonCount = 0;
      remCheckboxes.forEach((cb) => {
        const grpEl = cb.closest('[role="group"], fieldset');
        let bucketKey = grpEl || cb.name;
        if (!bucketKey) {
          let cur = cb.parentElement;
          let candidate = cur;
          for (let d = 0; d < 4 && cur; d++) {
            const allIn = getNonIgnoredInputs(cur);
            if (allIn.some((x) => x.type !== 'checkbox')) break;
            candidate = cur;
            cur = cur.parentElement;
          }
          bucketKey = candidate || `cb_${cbAnonCount++}`;
        }
        if (!checkboxBuckets.has(bucketKey)) checkboxBuckets.set(bucketKey, []);
        checkboxBuckets.get(bucketKey).push(cb);
      });
      for (const grp of checkboxBuckets.values()) {
        registerGroup(findTightQuestionBox(grp), 'multiple', grp);
      }

      for (const tf of remText) {
        const box = findTightQuestionBox([tf]);
        const isAssessmentPage = /\/(exam|quiz|assignment-submission|practice|attempt)\b/i.test(location.pathname);
        if (
          tf.hasAttribute('data-slate-editor') ||
          tf.tagName === 'TEXTAREA' ||
          isAssessmentPage ||
          Boolean(box?.querySelector('[data-testid="cml-viewer"], .rc-CML'))
        ) {
          registerGroup(box, 'text', [tf]);
        }
      }
    }

    // Sort in true vertical visual order on page
    entries.sort((a, b) => {
      try {
        const ra = (a.container || a.inputs[0])?.getBoundingClientRect();
        const rb = (b.container || b.inputs[0])?.getBoundingClientRect();
        if (!ra || !rb) return 0;
        return ra.top - rb.top;
      } catch {
        return 0;
      }
    });

    return entries;
  }

  function findQuestionContainers() {
    const seen = new Set();
    const out = [];
    for (const entry of collectQuestionEntries()) {
      if (entry.container && !seen.has(entry.container)) {
        seen.add(entry.container);
        out.push(entry.container);
      }
    }
    return out;
  }

  async function extractQuestions() {
    const entries = collectQuestionEntries();
    const items = [];

    for (const entry of entries) {
      const options = entry.type === 'text' ? [] : entry.inputs.map((inp) => getOptionLabel(inp, entry.doc));
      const prompt = getQuestionPrompt(entry.container, entry.doc, options, entry.inputs);
      const [stemImages, optionImages] = await Promise.all([
        findStemImages(entry.container),
        entry.type === 'text' ? Promise.resolve([]) : extractOptionImages(entry.inputs),
      ]);
      const finalOptions =
        entry.type === 'text'
          ? []
          : options.map((opt, idx) => opt || (optionImages.some((im) => im.optIdx === idx) ? `Option ${idx + 1}` : ''));

      if (!prompt && stemImages.length === 0) continue;

      items.push({
        container: entry.container,
        doc: entry.doc,
        type: entry.type,
        question: prompt || 'Refer to the attached question diagram/image.',
        inputs: entry.inputs,
        options: finalOptions,
        stemImages,
        optionImages,
      });
    }

    return items;
  }

  function hasPageIncorrectFeedback(container) {
    if (!container) return false;
    const feedbackEl = container.querySelector(
      '[data-testid="part-Feedback"], .rc-Feedback, [data-testid*="feedback" i], [data-testid*="Feedback"], [class*="Feedback"]'
    );
    const txt = feedbackEl ? normalizeText(feedbackEl.innerText || '') : '';
    if (/\bincorrect\b/i.test(txt)) return true;
    return Boolean(container.querySelector('[aria-label*="Incorrect" i]'));
  }

  function isQuestionAlreadyAnswered(q) {
    if (q.type === 'text') {
      const el = q.inputs[0];
      if (!el) return false;
      if (el.hasAttribute('data-slate-editor') || el.isContentEditable) {
        return normalizeText(el.innerText || el.textContent).length > 0;
      }
      return Boolean(el.value && el.value.trim().length > 0);
    }
    return q.inputs.some((inp) => inp.checked);
  }

  async function captureFeedbackFromPage() {
    const entries = collectQuestionEntries();
    if (entries.length === 0) return 0;

    const { quizFeedbackHistory = {} } = await chrome.storage.local.get({ quizFeedbackHistory: {} });
    let updatedCount = 0;

    for (const entryItem of entries) {
      const container = entryItem.container;
      const options = entryItem.type === 'text' ? [] : entryItem.inputs.map((inp) => getOptionLabel(inp, entryItem.doc));
      const prompt = getQuestionPrompt(container, entryItem.doc, options, entryItem.inputs);
      if (!prompt) continue;

      const feedbackEl = container.querySelector(
        '[data-testid="part-Feedback"], .rc-Feedback, [data-testid*="feedback" i], [data-testid*="Feedback"], [class*="Feedback"]'
      );
      const feedbackText = feedbackEl ? normalizeText(feedbackEl.innerText || '') : '';

      const isCorrectBanner =
        /\bcorrect\b/i.test(feedbackText) && !/\bincorrect\b/i.test(feedbackText)
          ? true
          : /\bincorrect\b/i.test(feedbackText)
            ? false
            : null;

      if (isCorrectBanner === null && !container.querySelector('[aria-label*="Correct" i], [aria-label*="Incorrect" i]')) {
        continue;
      }

      const key = questionKey(prompt);
      const prev = quizFeedbackHistory[key] || {};
      const entry = {
        question: prompt,
        correctOptions: Array.isArray(prev.correctOptions) ? prev.correctOptions : [],
        wrongOptions: Array.isArray(prev.wrongOptions) ? prev.wrongOptions : [],
        wrongCombos: Array.isArray(prev.wrongCombos) ? prev.wrongCombos : [],
        hint: prev.hint || '',
      };

      const checkedMultiTexts = [];
      let hadPerOptionLabel = false;

      for (const inp of entryItem.inputs) {
        if (inp.type !== 'radio' && inp.type !== 'checkbox') continue;
        const optText = getOptionLabel(inp, entryItem.doc);
        if (!optText) continue;
        const wrapper = inp.closest('label') || inp.parentElement;
        const wrapperLabel = wrapper ? wrapper.getAttribute('aria-label') || '' : '';
        const explicitlyIncorrect = /\bincorrect\b/i.test(wrapperLabel);
        const explicitlyCorrect = /\bcorrect\b/i.test(wrapperLabel) && !explicitlyIncorrect;

        if (explicitlyIncorrect) hadPerOptionLabel = true;
        if (explicitlyCorrect) hadPerOptionLabel = true;

        if (entryItem.type === 'multiple') {
          if (explicitlyIncorrect) {
            if (!entry.wrongOptions.includes(optText)) entry.wrongOptions.push(optText);
          } else if (explicitlyCorrect || (inp.checked && isCorrectBanner === true)) {
            if (!entry.correctOptions.includes(optText)) entry.correctOptions.push(optText);
          }
          if (inp.checked) checkedMultiTexts.push(optText);
        } else {
          // Single-choice radio
          if (explicitlyIncorrect || (inp.checked && isCorrectBanner === false)) {
            if (!entry.wrongOptions.includes(optText)) entry.wrongOptions.push(optText);
          } else if (explicitlyCorrect || (inp.checked && isCorrectBanner === true)) {
            if (!entry.correctOptions.includes(optText)) entry.correctOptions.push(optText);
          }
        }
      }

      // For multi-select without per-option incorrect tags, store failed selection combo rather than banning valid checked items
      if (entryItem.type === 'multiple' && isCorrectBanner === false && checkedMultiTexts.length > 0 && !hadPerOptionLabel) {
        const comboKey = checkedMultiTexts.map((t) => normalizeText(t).toLowerCase()).sort().join('||');
        const alreadyStored = entry.wrongCombos.some(
          (c) => Array.isArray(c) && c.map((t) => normalizeText(t).toLowerCase()).sort().join('||') === comboKey
        );
        if (!alreadyStored) {
          entry.wrongCombos.push(checkedMultiTexts);
        }
      }

      if (feedbackText && feedbackText.length < 400 && !/^(correct|incorrect)\.?$/i.test(feedbackText)) {
        entry.hint = feedbackText;
      }

      if (
        entry.correctOptions.length > 0 ||
        entry.wrongOptions.length > 0 ||
        entry.wrongCombos.length > 0 ||
        entry.hint
      ) {
        quizFeedbackHistory[key] = entry;
        updatedCount++;
      }
    }

    if (updatedCount > 0) {
      await chrome.storage.local.set({ quizFeedbackHistory });
    }
    return updatedCount;
  }

  function setNativeInputValue(el, value) {
    if (el.hasAttribute('data-slate-editor') || el.isContentEditable) {
      const ownerDoc = el.ownerDocument || document;
      const win = ownerDoc.defaultView || window;
      el.focus();
      try {
        const sel = win.getSelection();
        const range = ownerDoc.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        ownerDoc.execCommand('delete', false);
      } catch {
        // ignore selection issues
      }
      const bi = new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: value,
      });
      el.dispatchEvent(bi);
      if (!normalizeText(el.innerText || el.textContent)) {
        try {
          ownerDoc.execCommand('insertText', false, value);
        } catch {
          el.textContent = value;
        }
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }

    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function markOptionInput(input, shouldSelect) {
    const ownerDoc = input.ownerDocument || document;
    const label =
      input.closest('label') ||
      (input.id ? ownerDoc.querySelector(`label[for="${CSS.escape(input.id)}"]`) : null) ||
      input.parentElement;

    if (input.type === 'radio') {
      if (shouldSelect && !input.checked) {
        input.click();
        if (!input.checked && label && label !== input) label.click();
        if (!input.checked) input.checked = true;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else if (input.type === 'checkbox') {
      if (Boolean(input.checked) !== Boolean(shouldSelect)) {
        input.click();
        if (Boolean(input.checked) !== Boolean(shouldSelect) && label && label !== input) label.click();
        if (Boolean(input.checked) !== Boolean(shouldSelect)) input.checked = Boolean(shouldSelect);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    if (shouldSelect && label) {
      label.classList.add('cqa-marked-option');
    }
  }

  function applyAnswers(questions, answersByIdx) {
    document.querySelectorAll('.cqa-marked-option').forEach((el) => el.classList.remove('cqa-marked-option'));

    let markedCount = 0;

    questions.forEach((q, idx) => {
      const ans = answersByIdx.get(idx);
      if (!ans) return;

      if (q.type === 'text') {
        const textVal = (ans.textAnswer || '').trim();
        if (textVal && q.inputs[0]) {
          setNativeInputValue(q.inputs[0], textVal);
          markedCount++;
        }
        return;
      }

      const selectedSet = new Set(Array.isArray(ans.selectedIndices) ? ans.selectedIndices : []);
      let appliedAny = false;

      q.inputs.forEach((inp, optIdx) => {
        const want = selectedSet.has(optIdx);
        if (q.type === 'multiple') {
          markOptionInput(inp, want);
          if (want) appliedAny = true;
        } else if (want) {
          markOptionInput(inp, true);
          appliedAny = true;
        }
      });

      if (appliedAny) markedCount++;
    });

    return markedCount;
  }

  function tryAutoSubmit() {
    const submitBtn = document.querySelector('button[data-testid="submit-button"]');
    if (!submitBtn) return false;
    if (submitBtn.disabled || submitBtn.getAttribute('aria-disabled') === 'true') return false;
    submitBtn.click();
    return true;
  }

  function matchIndicesByText(options, targetTexts) {
    const targets = new Set((targetTexts || []).map((t) => normalizeText(t).toLowerCase()));
    const indices = [];
    options.forEach((opt, idx) => {
      if (targets.has(normalizeText(opt).toLowerCase())) {
        indices.push(idx);
      }
    });
    return indices;
  }

  async function solveCurrentQuiz(triggerSource = 'manual', options = {}) {
    if (isSolving) {
      showToast('Already solving quiz...');
      return { ok: false, error: 'Solve already in progress.' };
    }

    const forceRefresh = Boolean(options.forceRefresh);
    isSolving = true;

    try {
      // Capture visible feedback automatically if user runs Solve after a failed attempt
      await captureFeedbackFromPage().catch(() => { });

      const questions = await extractQuestions();
      if (questions.length === 0) {
        if (triggerSource !== 'autoload') {
          showToast('No quiz questions detected on this page.', true);
        }
        return { ok: false, error: 'No quiz questions detected on this page.' };
      }

      const stored = await chrome.storage.local.get({
        settings: DEFAULT_SETTINGS,
        quizFeedbackHistory: {},
        quizAnswerCache: {},
        tokenStats: { lastRunTokens: 0, totalTokens: 0, cachedHits: 0 },
      });
      const settings = { ...DEFAULT_SETTINGS, ...stored.settings };
      const history = stored.quizFeedbackHistory || {};
      const answerCache = { ...(stored.quizAnswerCache || {}) };

      const answersByIdx = new Map();
      const pendingForApi = [];
      let localHits = 0;
      let skippedAnswered = 0;

      questions.forEach((q, idx) => {
        if (!forceRefresh && settings.skipAnsweredQuestions && isQuestionAlreadyAnswered(q)) {
          skippedAnswered++;
          return;
        }

        const fb = settings.useAttemptFeedback ? history[questionKey(q.question)] || null : null;
        const pageIncorrect = hasPageIncorrectFeedback(q.container);

        if (fb && Array.isArray(fb.correctOptions) && fb.correctOptions.length > 0 && q.type !== 'text') {
          const knownIndices = matchIndicesByText(q.options, fb.correctOptions);
          if (knownIndices.length > 0 && !pageIncorrect) {
            answersByIdx.set(idx, { questionIndex: idx, selectedIndices: knownIndices, textAnswer: '' });
            localHits++;
            return;
          }
        }

        const wrongIndices = fb && q.options.length > 0 ? matchIndicesByText(q.options, fb.wrongOptions) : [];
        const wrongCombos =
          fb && Array.isArray(fb.wrongCombos) && q.options.length > 0
            ? fb.wrongCombos
                .map((comboTexts) => matchIndicesByText(q.options, comboTexts))
                .filter((arr) => arr.length > 0)
            : [];

        const cKey = cacheKeyForQuestion(q);
        const cached = !forceRefresh && !pageIncorrect ? answerCache[cKey] : null;
        if (cached) {
          const wrongSet = new Set(wrongIndices);
          const cachedIndices = Array.isArray(cached.selectedIndices) ? cached.selectedIndices : [];
          const cachedComboKey = [...cachedIndices].sort((a, b) => a - b).join(',');
          const hitsWrongSingle = cachedIndices.some((i) => wrongSet.has(i));
          const hitsWrongCombo = wrongCombos.some((c) => [...c].sort((a, b) => a - b).join(',') === cachedComboKey);
          const inRange = cachedIndices.every((i) => i >= 0 && i < q.options.length);
          if (!hitsWrongSingle && !hitsWrongCombo && (q.type === 'text' ? Boolean(cached.textAnswer) : cachedIndices.length > 0 && inRange)) {
            answersByIdx.set(idx, {
              questionIndex: idx,
              selectedIndices: cachedIndices,
              textAnswer: cached.textAnswer || '',
            });
            localHits++;
            return;
          }
          delete answerCache[cKey];
        }

        pendingForApi.push({
          idx,
          type: q.type,
          question: q.question,
          options: q.options,
          stemImages: q.stemImages || [],
          optionImages: q.optionImages || [],
          wrongIndices,
          wrongCombos,
          hint: fb?.hint || '',
        });
      });

      const route = parseCourseraRoute();
      let usedTokens = 0;
      if (pendingForApi.length > 0) {
        showToast(`Solving ${pendingForApi.length} question(s)${localHits ? ` (${localHits} cached)` : ''}...`);
        const res = await chrome.runtime.sendMessage({
          action: 'SOLVE_QUESTIONS',
          questions: pendingForApi,
          cachedHits: localHits,
          courseSlug: route?.courseSlug || '',
          itemId: route?.itemId || '',
        });

        if (!res || !res.ok) {
          const errMsg = (res && res.error) || 'Failed to get solutions.';
          showToast(errMsg, true);
          return { ok: false, error: errMsg };
        }

        usedTokens = res.usage?.totalTokens || 0;

        for (const ans of res.answers || []) {
          answersByIdx.set(ans.questionIndex, ans);
          const qObj = questions[ans.questionIndex];
          if (qObj) {
            answerCache[cacheKeyForQuestion(qObj)] = {
              selectedIndices: ans.selectedIndices || [],
              textAnswer: ans.textAnswer || '',
              ts: Date.now(),
            };
          }
        }

        const keys = Object.keys(answerCache);
        if (keys.length > 300) {
          keys
            .sort((a, b) => (answerCache[a].ts || 0) - (answerCache[b].ts || 0))
            .slice(0, keys.length - 300)
            .forEach((k) => delete answerCache[k]);
        }
        await chrome.storage.local.set({ quizAnswerCache: answerCache });
      } else {
        const prevStats = stored.tokenStats || { lastRunTokens: 0, totalTokens: 0, cachedHits: 0 };
        await chrome.storage.local.set({
          tokenStats: {
            lastRunTokens: 0,
            totalTokens: prevStats.totalTokens || 0,
            cachedHits: (prevStats.cachedHits || 0) + localHits,
          },
        });
      }

      const marked = applyAnswers(questions, answersByIdx);
      const tokenNote =
        pendingForApi.length === 0
          ? '0 tokens (cached)'
          : `${usedTokens} tokens${localHits ? ` • ${localHits} cached` : ''}`;

      let msg = `Marked ${marked}/${questions.length} (${tokenNote})`;
      if (skippedAnswered > 0) msg += ` • ${skippedAnswered} skipped`;

      if (settings.autoSubmitQuiz && marked > 0) {
        setTimeout(() => {
          if (tryAutoSubmit()) showToast('Quiz auto-submitted!');
        }, 1200);
        msg += ' — auto-submitting...';
      }

      showToast(msg);
      refreshFloatingPanel();
      return { ok: true, message: msg, usedTokens, localHits };
    } catch (err) {
      const msg = err.message || 'Unexpected error solving quiz.';
      showToast(msg, true);
      return { ok: false, error: msg };
    } finally {
      isSolving = false;
    }
  }

  // ==================== Floating Alternative Panel (Shadow DOM) ====================

  function updatePanelStatus(msg, tone = 'info') {
    if (!panelRefs) return;
    panelRefs.status.textContent = msg;
    panelRefs.status.className = `status-line ${tone}`;
  }

  async function refreshFloatingPanel() {
    if (!panelRefs || !chrome.runtime?.id) return;

    const data = await chrome.storage.local.get({
      settings: DEFAULT_SETTINGS,
      tokenStats: { lastRunTokens: 0, totalTokens: 0, cachedHits: 0 },
    });

    if (!panelRefs || !chrome.runtime?.id) return;

    const settings = { ...DEFAULT_SETTINGS, ...data.settings };
    const stats = data.tokenStats || { lastRunTokens: 0, totalTokens: 0, cachedHits: 0 };

    panelRefs.host.style.setProperty(
      'display',
      settings.showFloatingPanel !== false ? 'block' : 'none',
      'important'
    );

    panelRefs.appBox.style.display = 'flex';

    const onVideo = isVideoLecturePage();
    const onSupplement = isSupplementPage();
    const qCount = collectQuestionEntries().length;
    if (qCount > 0) {
      panelRefs.contextBadge.textContent = `Quiz (${qCount} Qs)`;
      panelRefs.contextBadge.className = 'ctx-badge quiz';
      panelRefs.pillDot.className = 'pill-dot active';
    } else if (onVideo) {
      panelRefs.contextBadge.textContent = 'Video Lecture';
      panelRefs.contextBadge.className = 'ctx-badge video';
      panelRefs.pillDot.className = 'pill-dot video';
    } else if (onSupplement) {
      panelRefs.contextBadge.textContent = 'Reading Lesson';
      panelRefs.contextBadge.className = 'ctx-badge video';
      panelRefs.pillDot.className = 'pill-dot video';
    } else {
      panelRefs.contextBadge.textContent = 'Coursera Page';
      panelRefs.contextBadge.className = 'ctx-badge';
      panelRefs.pillDot.className = 'pill-dot ready';
    }

    panelRefs.skipAnsweredToggle.checked = Boolean(settings.skipAnsweredQuestions);
    panelRefs.tokenSummary.textContent = `${stats.lastRunTokens || 0} tok · ${stats.cachedHits || 0} cached`;

    applyPanelLayout();
  }

  function playPanelOpenFlow() {
    if (!panelRefs) return;
    const { card } = panelRefs;
    card.classList.remove('card-flow-in');
    void card.offsetWidth;
    card.classList.add('card-flow-in');
  }

  function applyPanelLayout() {
    if (!panelRefs) return;
    panelRefs.card.style.display = panelUiState.collapsed ? 'none' : 'flex';
    panelRefs.pill.style.display = panelUiState.collapsed ? 'inline-flex' : 'none';

    const activeEl = panelUiState.collapsed ? panelRefs.pill : panelRefs.card;
    const rect = activeEl.getBoundingClientRect();
    const rawW = Math.max(activeEl.offsetWidth || 0, rect.width || 0);
    const rawH = Math.max(activeEl.offsetHeight || 0, rect.height || 0);
    const boxW = rawW > 10 ? rawW : (panelUiState.collapsed ? 120 : 220);
    const boxH = rawH > 10 ? rawH : (panelUiState.collapsed ? 34 : 230);

    const maxR = Math.max(12, window.innerWidth - boxW - 12);
    const maxB = Math.max(12, window.innerHeight - boxH - 12);
    const r = Number.isFinite(panelUiState.right) ? panelUiState.right : 20;
    const b = Number.isFinite(panelUiState.bottom) ? panelUiState.bottom : 76;
    panelUiState.right = Math.max(12, Math.min(maxR, r));
    panelUiState.bottom = Math.max(12, Math.min(maxB, b));

    panelRefs.host.style.setProperty('right', `${panelUiState.right}px`, 'important');
    panelRefs.host.style.setProperty('bottom', `${panelUiState.bottom}px`, 'important');
  }

  function makeDraggable(handleEl, hostEl) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let startRight = 20;
    let startBottom = 20;

    handleEl.addEventListener('mousedown', (e) => {
      if (e.target.closest('button, input, label, a')) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      startRight = panelUiState.right;
      startBottom = panelUiState.bottom;
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
      const hostRect = hostEl.getBoundingClientRect();
      const rawW = Math.max(hostEl.offsetWidth || 0, hostRect.width || 0);
      const rawH = Math.max(hostEl.offsetHeight || 0, hostRect.height || 0);
      const boxW = rawW > 10 ? rawW : 220;
      const boxH = rawH > 10 ? rawH : 34;
      const maxR = Math.max(12, window.innerWidth - boxW - 12);
      const maxB = Math.max(12, window.innerHeight - boxH - 12);
      panelUiState.right = Math.max(12, Math.min(maxR, startRight - dx));
      panelUiState.bottom = Math.max(12, Math.min(maxB, startBottom - dy));
      hostEl.style.setProperty('right', `${panelUiState.right}px`, 'important');
      hostEl.style.setProperty('bottom', `${panelUiState.bottom}px`, 'important');
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      if (moved) {
        chrome.storage.local.set({ panelUiState: { ...panelUiState, v: 2 } });
      }
    });

    return () => moved;
  }

  async function mountFloatingPanel(forceOpen = false) {
    if (!chrome.runtime?.id) return;
    if (mountPanelPromise) {
      await mountPanelPromise;
      if (forceOpen && panelRefs && chrome.runtime?.id) {
        panelUiState.collapsed = false;
        panelUiState.v = 2;
        applyPanelLayout();
        playPanelOpenFlow();
        await refreshFloatingPanel();
      }
      return;
    }

    mountPanelPromise = (async () => {
      const existing = document.getElementById('cqa-floating-host');
      if (existing && panelRefs && panelRefs.host === existing && existing.isConnected) {
        const targetParent = document.documentElement || document.body;
        if (targetParent && existing.parentElement !== targetParent) {
          targetParent.appendChild(existing);
        }
        if (forceOpen) {
          panelUiState.collapsed = false;
          panelUiState.v = 2;
          applyPanelLayout();
          playPanelOpenFlow();
          await refreshFloatingPanel();
        }
        return;
      }

      const storedUi = await chrome.storage.local.get('panelUiState');
      if (!chrome.runtime?.id) return;

      if (storedUi.panelUiState && storedUi.panelUiState.v === 2) {
        panelUiState = { ...panelUiState, ...storedUi.panelUiState };
      } else {
        panelUiState = {
          collapsed: true,
          right: Number.isFinite(storedUi.panelUiState?.right) ? storedUi.panelUiState.right : 20,
          bottom: Number.isFinite(storedUi.panelUiState?.bottom) ? storedUi.panelUiState.bottom : 76,
          v: 2,
        };
        await chrome.storage.local.set({ panelUiState });
      }
      if (!chrome.runtime?.id) return;

      if (forceOpen) {
        panelUiState.collapsed = false;
        panelUiState.v = 2;
      }

      const host = document.createElement('cqa-assistant-root');
      host.id = 'cqa-floating-host';
      host.style.cssText =
        'all:initial;position:fixed !important;right:20px !important;bottom:76px !important;z-index:2147483647 !important;display:none !important;visibility:visible !important;opacity:1 !important;pointer-events:auto !important;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif !important;';

      const logoUrl = (() => {
        try {
          return chrome.runtime.getURL('assets/guna-logo.png');
        } catch {
          return '';
        }
      })();

      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        @keyframes cardFlowIn {
          0% { opacity: 0.92; transform: translateY(4px) scale(0.99); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        .pill {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          padding: 7px 13px 7px 9px;
          border-radius: 999px;
          background: rgba(8, 11, 20, 0.95);
          color: #f8fafc;
          border: 1px solid rgba(0, 212, 255, 0.5);
          box-shadow: 0 6px 20px rgba(0,0,0,0.48), 0 0 14px rgba(168, 85, 247, 0.25);
          cursor: pointer;
          font-size: 11.5px;
          font-weight: 800;
          user-select: none;
          transition: transform 0.15s ease, border-color 0.15s ease;
        }
        .pill:hover {
          transform: translateY(-1px);
          border-color: #ec4899;
        }
        .pill-logo {
          width: 16px;
          height: 16px;
          border-radius: 50%;
          object-fit: cover;
        }
        .pill-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #64748b;
        }
        .pill-dot.ready {
          background: #a855f7;
          box-shadow: 0 0 6px #a855f7;
        }
        .pill-dot.video {
          background: #00d4ff;
          box-shadow: 0 0 7px #00d4ff;
        }
        .pill-dot.active {
          background: #00ff88;
          box-shadow: 0 0 8px #00ff88;
        }
        .card {
          position: relative;
          width: 230px;
          max-height: 75vh;
          overflow-y: auto;
          background:
            radial-gradient(circle at 10% 8%, rgba(0, 212, 255, 0.12), transparent 48%),
            radial-gradient(circle at 90% 92%, rgba(236, 72, 153, 0.12), transparent 52%),
            rgba(8, 11, 20, 0.96);
          color: #f8fafc;
          border: 1px solid rgba(0, 212, 255, 0.3);
          border-radius: 11px;
          padding: 9px;
          display: flex;
          flex-direction: column;
          gap: 6px;
          box-shadow: 0 12px 32px rgba(0,0,0,0.55), 0 0 18px rgba(168, 85, 247, 0.16);
          backdrop-filter: blur(8px);
        }
        .card.card-flow-in {
          animation: cardFlowIn 0.22s cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          cursor: move;
          user-select: none;
        }
        .title-wrap {
          display: flex;
          align-items: center;
          gap: 5px;
          min-width: 0;
        }
        .mini-ring {
          width: 18px;
          height: 18px;
          border-radius: 50%;
          padding: 1px;
          background: linear-gradient(135deg, #00d4ff, #a855f7, #ec4899);
          flex-shrink: 0;
        }
        .mini-ring img {
          width: 100%;
          height: 100%;
          border-radius: 50%;
          object-fit: cover;
          display: block;
        }
        .title {
          font-size: 11.5px;
          font-weight: 800;
          letter-spacing: -0.01em;
          background: linear-gradient(90deg, #f8fafc 20%, #00d4ff 70%, #e879f9 100%);
          -webkit-background-clip: text;
          background-clip: text;
          color: transparent;
          white-space: nowrap;
        }
        .head-btns {
          display: flex;
          gap: 3px;
          flex-shrink: 0;
        }
        .icon-btn {
          width: 20px;
          height: 20px;
          border-radius: 5px;
          border: 1px solid rgba(0, 212, 255, 0.24);
          background: rgba(255,255,255,0.05);
          color: #cbd5e1;
          cursor: pointer;
          font-size: 11px;
          line-height: 1;
          padding: 0;
        }
        .icon-btn:hover { border-color: #a855f7; color: #00d4ff; }
        .ctx-badge {
          font-size: 10px;
          font-weight: 700;
          padding: 3px 6px;
          border-radius: 6px;
          background: rgba(255,255,255,0.05);
          color: #cbd5e1;
          text-align: center;
          border: 1px solid rgba(255,255,255,0.08);
        }
        .ctx-badge.video {
          background: rgba(0, 212, 255, 0.14);
          color: #38bdf8;
          border-color: rgba(0, 212, 255, 0.38);
        }
        .ctx-badge.quiz {
          background: rgba(168, 85, 247, 0.16);
          color: #e9d5ff;
          border-color: rgba(168, 85, 247, 0.45);
        }
        .ctx-badge.warn {
          background: rgba(251, 191, 36, 0.14);
          color: #fbbf24;
          border-color: rgba(251, 191, 36, 0.35);
        }
        .box {
          display: flex;
          flex-direction: column;
          gap: 5px;
        }
        .btn-primary {
          width: 100%;
          padding: 7px 8px;
          border: none;
          border-radius: 7px;
          background: linear-gradient(135deg, #00d4ff, #6366f1 55%, #ec4899);
          color: #ffffff;
          font-size: 11.5px;
          font-weight: 800;
          cursor: pointer;
          box-shadow: 0 3px 10px rgba(0, 212, 255, 0.22);
        }
        .btn-primary:hover { filter: brightness(1.07); }
        .btn-video {
          width: 100%;
          padding: 7px 8px;
          border: none;
          border-radius: 7px;
          background: linear-gradient(135deg, #0ea5e9, #3b82f6 60%, #6366f1);
          color: #ffffff;
          font-size: 11px;
          font-weight: 800;
          cursor: pointer;
          box-shadow: 0 3px 10px rgba(14, 165, 233, 0.25);
        }
        .btn-video:hover:not(:disabled) { filter: brightness(1.08); }
        .btn-video:disabled { opacity: 0.65; cursor: wait; }
        .course-prog-box {
          display: none;
          flex-direction: column;
          gap: 4px;
          padding: 6px 7px;
          border-radius: 7px;
          background: rgba(6, 10, 22, 0.9);
          border: 1px solid rgba(0, 212, 255, 0.35);
        }
        .course-prog-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 4px;
          font-size: 10px;
          font-weight: 600;
          color: #cbd5e1;
        }
        .course-prog-count {
          font-size: 10.5px;
          font-weight: 800;
          color: #38bdf8;
          white-space: nowrap;
        }
        .course-prog-track {
          width: 100%;
          height: 6px;
          border-radius: 999px;
          background: rgba(255,255,255,0.1);
          overflow: hidden;
        }
        .course-prog-fill {
          width: 0%;
          height: 100%;
          border-radius: 999px;
          background: linear-gradient(90deg, #00d4ff, #a855f7, #00ff88);
          transition: width 0.25s ease;
        }
        .btn-row {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 5px;
        }
        .btn-sec {
          padding: 5px 6px;
          border-radius: 6px;
          border: 1px solid rgba(255,255,255,0.14);
          background: rgba(255,255,255,0.06);
          color: #f8fafc;
          font-size: 10.5px;
          font-weight: 600;
          cursor: pointer;
        }
        .btn-sec:hover { border-color: #a855f7; background: rgba(168, 85, 247, 0.14); }
        .opt-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 4px;
          padding-top: 1px;
        }
        .mini-check {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          font-size: 10px;
          color: #94a3b8;
          cursor: pointer;
        }
        .mini-check input { width: 12px; height: 12px; accent-color: #00d4ff; margin: 0; }
        .link-btn {
          background: none;
          border: none;
          padding: 0;
          color: #f87171;
          font-size: 10px;
          font-weight: 700;
          cursor: pointer;
        }
        .link-btn.accent { color: #38bdf8; }
        .tok-line {
          font-size: 9.5px;
          color: #64748b;
          text-align: center;
        }
        .status-line {
          font-size: 10px;
          padding: 4px 6px;
          border-radius: 6px;
          background: rgba(255,255,255,0.04);
          color: #94a3b8;
          text-align: center;
          word-break: break-word;
        }
        .status-line.ok { color: #00ff88; }
        .status-line.warn { color: #fbbf24; }
        .status-line.error { color: #f87171; }
        .text-input {
          width: 100%;
          height: 27px;
          padding: 0 7px;
          border-radius: 6px;
          border: 1px solid rgba(255,255,255,0.14);
          background: rgba(0,0,0,0.42);
          color: #f8fafc;
          font-size: 11px;
        }
      </style>

      <div id="pill" class="pill" title="Click to open CourseraCA Assistant">
        <span id="pillDot" class="pill-dot"></span>
        ${logoUrl ? `<img src="${logoUrl}" class="pill-logo" alt="guna.dev" />` : ''}
        <span>Assistant</span>
      </div>

      <div id="card" class="card">
        <div id="dragHead" class="head">
          <div class="title-wrap">
            ${logoUrl ? `<div class="mini-ring"><img src="${logoUrl}" alt="logo" /></div>` : ''}
            <span class="title">CourseraCA</span>
          </div>
          <div class="head-btns">
            <button id="settingsBtn" class="icon-btn" title="Settings">⚙</button>
            <button id="minBtn" class="icon-btn" title="Minimize">−</button>
          </div>
        </div>

        <div id="contextBadge" class="ctx-badge">Coursera Page</div>

        <div id="appBox" class="box" style="display:flex;">
          <button id="skipCourseBtn" class="btn-video" title="Skip ALL videos & mark ALL readings as read across this course (Alt+S)">
            Skip Entire Course (Alt+S)
          </button>
          <div id="courseProgBox" class="course-prog-box">
            <div class="course-prog-head">
              <span id="courseProgLabel">Preparing...</span>
              <span id="courseProgCount" class="course-prog-count">0 / 0</span>
            </div>
            <div class="course-prog-track"><div id="courseProgFill" class="course-prog-fill"></div></div>
          </div>
          <button id="solveBtn" class="btn-primary">Solve Quiz (Alt+Q)</button>
          <div class="btn-row">
            <button id="freshBtn" class="btn-sec" title="Re-solve Fresh (Shift+Alt+Q)">Fresh</button>
            <button id="feedbackBtn" class="btn-sec" title="Save graded feedback">Feedback</button>
          </div>
          <div class="opt-row">
            <label class="mini-check">
              <input type="checkbox" id="skipAnsweredToggle" />
              <span>Skip answered</span>
            </label>
            <button id="panelSetupBtn" class="link-btn accent">API Setup</button>
          </div>
          <div id="tokenSummary" class="tok-line">0 tok · 0 cached</div>
        </div>

        <div id="statusLine" class="status-line">Ready</div>
      </div>
    `;

      const staleHost = document.getElementById('cqa-floating-host');
      if (staleHost) {
        staleHost.remove();
        panelRefs = null;
      }
      (document.documentElement || document.body).appendChild(host);

      panelRefs = {
        host,
        pill: shadow.getElementById('pill'),
        pillDot: shadow.getElementById('pillDot'),
        card: shadow.getElementById('card'),
        dragHead: shadow.getElementById('dragHead'),
        contextBadge: shadow.getElementById('contextBadge'),
        appBox: shadow.getElementById('appBox'),
        skipAnsweredToggle: shadow.getElementById('skipAnsweredToggle'),
        skipCourseBtn: shadow.getElementById('skipCourseBtn'),
        courseProgressBox: shadow.getElementById('courseProgBox'),
        courseProgressLabel: shadow.getElementById('courseProgLabel'),
        courseProgressCount: shadow.getElementById('courseProgCount'),
        courseProgressFill: shadow.getElementById('courseProgFill'),
        tokenSummary: shadow.getElementById('tokenSummary'),
        status: shadow.getElementById('statusLine'),
      };

      shadow.getElementById('panelSetupBtn').addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'OPEN_SETTINGS' });
      });

      const wasPillDragged = makeDraggable(panelRefs.pill, host);
      makeDraggable(panelRefs.dragHead, host);

      panelRefs.pill.addEventListener('click', () => {
        if (wasPillDragged()) return;
        panelUiState.collapsed = false;
        panelUiState.v = 2;
        applyPanelLayout();
        playPanelOpenFlow();
        chrome.storage.local.set({ panelUiState });
        refreshFloatingPanel();
      });

      shadow.getElementById('minBtn').addEventListener('click', () => {
        panelUiState.collapsed = true;
        panelUiState.v = 2;
        applyPanelLayout();
        chrome.storage.local.set({ panelUiState });
      });

      shadow.getElementById('settingsBtn').addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'OPEN_SETTINGS' });
      });

      const skipCoursePanelBtn = shadow.getElementById('skipCourseBtn');
      if (skipCoursePanelBtn) {
        skipCoursePanelBtn.addEventListener('click', () => {
          skipEntireCourse();
        });
      }

      shadow.getElementById('solveBtn').addEventListener('click', () => {
        solveCurrentQuiz('panel', { forceRefresh: false });
      });

      shadow.getElementById('freshBtn').addEventListener('click', () => {
        solveCurrentQuiz('panel', { forceRefresh: true });
      });

      shadow.getElementById('feedbackBtn').addEventListener('click', async () => {
        const count = await captureFeedbackFromPage();
        showToast(count > 0 ? `Saved feedback for ${count} Q(s).` : 'No graded feedback found.', count === 0);
      });

      panelRefs.skipAnsweredToggle.addEventListener('change', async (e) => {
        await updateSettings({ skipAnsweredQuestions: e.target.checked });
        updatePanelStatus(e.target.checked ? 'Skipping answered Qs.' : 'Solving all Qs.', 'info');
      });

      applyPanelLayout();
      if (!panelUiState.collapsed) {
        playPanelOpenFlow();
      }
      await refreshFloatingPanel();
    })();

    try {
      await mountPanelPromise;
    } finally {
      mountPanelPromise = null;
    }
  }

  if (IS_TOP_FRAME) {
    window.__cqaEnsurePanel = () => mountFloatingPanel(true).catch(() => { });
  }

  // ==================== Events, Shortcuts & Sync ====================

  if (IS_TOP_FRAME) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.settings || changes.tokenStats) {
        refreshFloatingPanel();
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    const active = document.activeElement;
    const isInput = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);
    if (isInput) return;

    const key = e.key ? e.key.toLowerCase() : '';
    const isQKey = key === 'q' || e.code === 'KeyQ';
    const isSKey = key === 's' || e.code === 'KeyS';

    if (isQKey && IS_TOP_FRAME) {
      const isAltQ = e.altKey && !e.ctrlKey && !e.metaKey;
      const isCtrlShiftQ = e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;
      if (isAltQ || isCtrlShiftQ) {
        e.preventDefault();
        solveCurrentQuiz('shortcut', { forceRefresh: e.shiftKey && e.altKey });
      }
    } else if (isSKey && IS_TOP_FRAME) {
      const isAltS = e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey;
      const isCtrlShiftS = e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;
      if (isAltS || isCtrlShiftS) {
        e.preventDefault();
        skipEntireCourse();
      }
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.action) return false;

    if (message.action === 'DO_FRAME_VIDEO_SKIP') {
      if (IS_TOP_FRAME && message.skipTopFrame) return false;
      performFrameVideoSkip(message.mode || 'end', message.seconds || 85)
        .then((ok) => sendResponse({ ok }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (!IS_TOP_FRAME) return false;

    if (message.action === 'SOLVE_QUIZ') {
      solveCurrentQuiz('popup', { forceRefresh: Boolean(message.forceRefresh) })
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'Quiz solve failed.' }));
      return true;
    }

    if (message.action === 'SKIP_VIDEO') {
      skipCurrentVideo({ autoNext: message.autoNext !== false })
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'Video skip failed.' }));
      return true;
    }

    if (message.action === 'SKIP_COURSE') {
      skipEntireCourse()
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'Course skip failed.' }));
      return true;
    }

    if (message.action === 'CAPTURE_FEEDBACK') {
      captureFeedbackFromPage()
        .then((count) => {
          const msg = count > 0 ? `Saved feedback for ${count} question(s).` : 'No graded feedback found on page.';
          showToast(msg, count === 0);
          sendResponse({ ok: true, message: msg });
        })
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (message.action === 'SHOW_FLOATING_PANEL') {
      (async () => {
        await updateSettings({ showFloatingPanel: true });
        panelUiState.collapsed = false;
        panelUiState.v = 2;
        panelUiState.right = Number.isFinite(panelUiState.right) ? panelUiState.right : 20;
        panelUiState.bottom = Number.isFinite(panelUiState.bottom) ? panelUiState.bottom : 76;
        await chrome.storage.local.set({ panelUiState });
        await mountFloatingPanel(true);
        if (panelRefs) {
          panelRefs.host.style.setProperty('display', 'block', 'important');
        }
        applyPanelLayout();
        playPanelOpenFlow();
        await refreshFloatingPanel();
        return { ok: true, message: 'Floating panel opened.' };
      })()
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'Could not show panel.' }));
      return true;
    }

    return false;
  });

  async function initExtensionOnPage() {
    if (!IS_TOP_FRAME) return;
    try {
      // Clear stale in-progress course skip flag cleanly on fresh page load/reload
      const storedProg = await chrome.storage.local.get('courseSkipProgress');
      if (storedProg?.courseSkipProgress?.active) {
        await chrome.storage.local.set({
          courseSkipProgress: { ...storedProg.courseSkipProgress, active: false },
        });
      }

      await mountFloatingPanel();
      await captureFeedbackFromPage();

      const settings = await getSettings();

      if (settings.autoAttemptOnLoad && settings.geminiApiKey) {
        const delay = Number.isFinite(settings.delayMs) ? settings.delayMs : 5000;
        setTimeout(() => {
          if (collectQuestionEntries().length > 0) {
            solveCurrentQuiz('autoload');
          }
        }, delay);
      }
    } catch {
      // ignore startup errors
    }
  }

  initExtensionOnPage();
})();
