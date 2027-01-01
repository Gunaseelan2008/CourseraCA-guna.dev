/**
 * Popup controller for CourseraCA-guna.dev (Direct access - no login required).
 * Shares DEFAULT_SETTINGS with content/settings scripts via `lib/coursera-utils.js`.
 */
const { DEFAULT_SETTINGS } = globalThis.__CourseraCAUtils;

/**
 * Updates the accessible status banner message and visual tone.
 * @param {string} msg
 * @param {'neutral' | 'ok' | 'error'} tone
 */
function setStatus(msg, tone = 'neutral') {
  const el = document.getElementById('actionStatus');
  if (!el) return;
  el.textContent = msg;
  el.className = `status-banner${tone === 'error' ? ' error' : tone === 'ok' ? ' ok' : ''}`;
}

function renderCourseProgress(p) {
  const box = document.getElementById('courseProgressBox');
  const label = document.getElementById('courseProgressLabel');
  const count = document.getElementById('courseProgressCount');
  const fill = document.getElementById('courseProgressFill');
  const btn = document.getElementById('skipCourseBtn');
  if (!box || !p) return;

  const isRecent = p.updatedAt && Date.now() - p.updatedAt < 60000;
  if (!p.active && !isRecent) {
    box.classList.add('hidden');
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Skip Entire Course (All Vids + Reads)';
    }
    return;
  }

  box.classList.remove('hidden');
  const total = Number(p.total) || 0;
  const processed = Number(p.processed) || 0;
  const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;

  if (count) {
    count.textContent = total > 0 ? `${processed} / ${total} (${pct}%)` : '...';
    count.style.color = p.tone === 'ok' ? '#00ff88' : p.tone === 'error' ? '#f87171' : '#00d4ff';
  }
  if (label) {
    label.textContent = p.message || 'Processing course items...';
  }
  if (fill) {
    fill.style.width = `${pct}%`;
    fill.setAttribute('aria-valuenow', String(pct));
  }
  if (btn) {
    btn.disabled = Boolean(p.active);
    btn.textContent = p.active
      ? (total > 0 ? `Skipping ${processed} / ${total}...` : 'Fetching Course...')
      : 'Skip Entire Course (All Vids + Reads)';
  }
}

async function getMergedSettings() {
  const { settings } = await chrome.storage.local.get({ settings: DEFAULT_SETTINGS });
  return { ...DEFAULT_SETTINGS, ...settings };
}

async function updateSetting(patch) {
  const current = await getMergedSettings();
  await chrome.storage.local.set({ settings: { ...current, ...patch } });
}

/**
 * Loads extension settings, telemetry, and cache counters from `chrome.storage.local`.
 * @returns {Promise<void>}
 */
async function loadState() {
  const statusDot = document.getElementById('statusDot');
  const apiSubtitle = document.getElementById('apiSubtitle');
  const apiSetupBanner = document.getElementById('apiSetupBanner');

  const data = await chrome.storage.local.get({
    settings: DEFAULT_SETTINGS,
    quizFeedbackHistory: {},
    quizAnswerCache: {},
    tokenStats: { lastRunTokens: 0, totalTokens: 0, cachedHits: 0 },
    courseSkipProgress: null,
  });

  if (data.courseSkipProgress) {
    renderCourseProgress(data.courseSkipProgress);
  }

  const settings = { ...DEFAULT_SETTINGS, ...data.settings };
  const stats = data.tokenStats || { lastRunTokens: 0, totalTokens: 0, cachedHits: 0 };
  const feedbackCount = Object.keys(data.quizFeedbackHistory || {}).length;
  const cacheCount = Object.keys(data.quizAnswerCache || {}).length;

  const hasKey = Boolean(settings.geminiApiKey && settings.geminiApiKey.trim().length > 10);
  statusDot.className = `brand-dot${hasKey ? ' ready' : ''}`;
  apiSubtitle.textContent = hasKey
    ? `${settings.geminiModel} · Ready`
    : 'Set Gemini API key in Settings';

  if (apiSetupBanner) {
    apiSetupBanner.classList.toggle('hidden', hasKey);
  }

  document.getElementById('solveQuizBtn').disabled = !hasKey;
  document.getElementById('freshSolveBtn').disabled = !hasKey;

  document.getElementById('lastTokens').textContent = `${stats.lastRunTokens || 0} tok`;
  document.getElementById('cachedHits').textContent = `${stats.cachedHits || 0} Qs`;
  const lowBadge = document.getElementById('lowTokenBadge');
  lowBadge.textContent = settings.lowTokenMode !== false ? 'ON' : 'OFF';
  lowBadge.style.color = settings.lowTokenMode !== false ? '#00ff88' : '#94a3b8';

  document.getElementById('skipAnsweredToggle').checked = Boolean(settings.skipAnsweredQuestions);
  document.getElementById('floatingPanelToggle').checked = settings.showFloatingPanel !== false;

  const mfVer = chrome.runtime.getManifest().version;
  document.getElementById('storageSummary').textContent = `v${mfVer} · Feedback: ${feedbackCount} · Cache: ${cacheCount}`;
}

async function findCourseraTab() {
  const activeNormal = await chrome.tabs.query({ active: true, windowType: 'normal' });
  const activeCoursera = activeNormal.find((t) => t.id && t.url && t.url.includes('coursera.org'));
  if (activeCoursera) return activeCoursera;

  const allCoursera = await chrome.tabs.query({ url: '*://*.coursera.org/*' });
  return allCoursera.find((t) => t.active) || allCoursera[0] || null;
}

/**
 * Sends a command to the active Coursera tab, dynamically injecting shared utils and content script if needed.
 * @param {object} payload
 * @returns {Promise<void>}
 */
async function sendToActiveCourseraTab(payload) {
  const tab = await findCourseraTab();
  if (!tab || !tab.id) {
    setStatus('Open a Coursera course page first.', 'error');
    return;
  }

  const sendToTopFrame = () => chrome.tabs.sendMessage(tab.id, payload, { frameId: 0 });

  let response;
  try {
    response = await sendToTopFrame();
  } catch {
    try {
      await chrome.scripting
        .insertCSS({
          target: { tabId: tab.id, frameIds: [0] },
          files: ['src/ui/content.css'],
        })
        .catch(() => {});
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        files: ['src/lib/coursera-utils.js', 'src/content.js'],
      });
      if (payload.action === 'SKIP_VIDEO') {
        chrome.scripting
          .executeScript({
            target: { tabId: tab.id, allFrames: true },
            files: ['src/lib/coursera-utils.js', 'src/content.js'],
          })
          .catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 300));
      response = await sendToTopFrame();
    } catch (err) {
      setStatus(`Inject failed: ${err?.message || 'Refresh the Coursera tab.'}`, 'error');
      return;
    }
  }

  if (response && response.ok) {
    setStatus(response.message || 'Done.', 'ok');
    await loadState();
  } else {
    setStatus((response && response.error) || 'No response from page — refresh tab & retry.', 'error');
  }
}

function playIntroSplash() {
  const splash = document.getElementById('introSplash');
  if (!splash) return;
  setTimeout(() => {
    splash.classList.add('done');
    setTimeout(() => splash.remove(), 420);
  }, 850);
}

document.addEventListener('DOMContentLoaded', () => {
  playIntroSplash();
  loadState();

  document.getElementById('openSettingsBtn').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  const setupApiBtn = document.getElementById('setupApiBtn');
  if (setupApiBtn) {
    setupApiBtn.addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
  }

  const popoutBtn = document.getElementById('popoutBtn');
  if (popoutBtn) {
    popoutBtn.addEventListener('click', async () => {
      await chrome.windows.create({
        url: chrome.runtime.getURL('src/popup.html'),
        type: 'popup',
        width: 378,
        height: 625,
      });
      window.close();
    });
  }

  const skipCourseBtn = document.getElementById('skipCourseBtn');
  if (skipCourseBtn) {
    skipCourseBtn.addEventListener('click', async () => {
      skipCourseBtn.disabled = true;
      skipCourseBtn.textContent = 'Fetching Course...';
      renderCourseProgress({
        active: true,
        processed: 0,
        total: 0,
        message: 'Fetching course curriculum...',
        tone: 'neutral',
        updatedAt: Date.now(),
      });
      setStatus('Skipping entire course videos & readings...');
      await sendToActiveCourseraTab({ action: 'SKIP_COURSE' });
      skipCourseBtn.disabled = false;
      skipCourseBtn.textContent = 'Skip Entire Course (All Vids + Reads)';
    });
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.action === 'COURSE_SKIP_PROGRESS') {
      renderCourseProgress(msg);
      if (msg.message) {
        setStatus(msg.message, msg.tone || 'neutral');
      }
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.courseSkipProgress) {
      renderCourseProgress(changes.courseSkipProgress.newValue);
    }
    if (changes.settings || changes.tokenStats || changes.quizAnswerCache || changes.quizFeedbackHistory) {
      loadState();
    }
  });

  document.getElementById('solveQuizBtn').addEventListener('click', () => {
    setStatus('Solving quiz (using cache first)...');
    sendToActiveCourseraTab({ action: 'SOLVE_QUIZ', forceRefresh: false });
  });

  document.getElementById('freshSolveBtn').addEventListener('click', () => {
    setStatus('Re-solving quiz via Gemini...');
    sendToActiveCourseraTab({ action: 'SOLVE_QUIZ', forceRefresh: true });
  });

  document.getElementById('captureFeedbackBtn').addEventListener('click', () => {
    setStatus('Scanning graded feedback...');
    sendToActiveCourseraTab({ action: 'CAPTURE_FEEDBACK' });
  });

  document.getElementById('skipAnsweredToggle').addEventListener('change', async (e) => {
    await updateSetting({ skipAnsweredQuestions: e.target.checked });
    setStatus(e.target.checked ? 'Will skip answered questions.' : 'Will solve all questions.');
  });

  document.getElementById('floatingPanelToggle').addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    await updateSetting({ showFloatingPanel: enabled });
    if (enabled) {
      await chrome.storage.local.set({ panelUiState: { collapsed: false, right: 20, bottom: 76, v: 2 } });
      await sendToActiveCourseraTab({ action: 'SHOW_FLOATING_PANEL' });
    } else {
      setStatus('Floating panel hidden.');
    }
  });

  document.getElementById('showFloatingBtn').addEventListener('click', async () => {
    await updateSetting({ showFloatingPanel: true });
    await chrome.storage.local.set({ panelUiState: { collapsed: false, right: 20, bottom: 76, v: 2 } });
    const toggle = document.getElementById('floatingPanelToggle');
    if (toggle) toggle.checked = true;
    await sendToActiveCourseraTab({ action: 'SHOW_FLOATING_PANEL' });
  });

  document.getElementById('clearHistoryBtn').addEventListener('click', async () => {
    await chrome.storage.local.set({
      quizFeedbackHistory: {},
      quizAnswerCache: {},
      tokenStats: { lastRunTokens: 0, totalTokens: 0, cachedHits: 0 },
    });
    setStatus('Cleared feedback, cache, and stats.', 'ok');
    await loadState();
  });
});
