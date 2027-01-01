/**
 * Settings page controller for CourseraCA-guna.dev (Direct local setup - no login gate).
 * Shares DEFAULT_SETTINGS with content/popup scripts via `lib/coursera-utils.js`.
 */
const { DEFAULT_SETTINGS } = globalThis.__CourseraCAUtils;

/**
 * Loads saved settings from `chrome.storage.local` and populates form controls.
 * @returns {Promise<void>}
 */
async function loadSettings() {
  const { settings } = await chrome.storage.local.get({
    settings: DEFAULT_SETTINGS,
  });
  const merged = { ...DEFAULT_SETTINGS, ...settings };

  document.getElementById('geminiApiKey').value = merged.geminiApiKey;
  const modelSelect = document.getElementById('geminiModel');
  modelSelect.value = merged.geminiModel;
  if (!modelSelect.value) {
    modelSelect.value = DEFAULT_SETTINGS.geminiModel;
  }
  document.getElementById('lowTokenMode').checked = merged.lowTokenMode !== false;

  const keyStatusEl = document.getElementById('testKeyStatus');
  if (keyStatusEl && merged.geminiApiKey) {
    keyStatusEl.textContent = 'API key saved';
    keyStatusEl.style.color = '#00ff88';
  }
  document.getElementById('skipAnsweredQuestions').checked = Boolean(merged.skipAnsweredQuestions);
  document.getElementById('delayMs').value = String(merged.delayMs);
  document.getElementById('autoAttemptOnLoad').checked = Boolean(merged.autoAttemptOnLoad);
  document.getElementById('useAttemptFeedback').checked = Boolean(merged.useAttemptFeedback);
  document.getElementById('autoSubmitQuiz').checked = Boolean(merged.autoSubmitQuiz);
  document.getElementById('showFloatingPanel').checked = merged.showFloatingPanel !== false;
}

/**
 * Validates and persists all settings fields into `chrome.storage.local`.
 * @returns {Promise<void>}
 */
async function saveSettings() {
  const delayRaw = parseInt(document.getElementById('delayMs').value, 10);
  const delayMs = Number.isFinite(delayRaw) ? Math.min(30000, Math.max(1000, delayRaw)) : 5000;

  const settings = {
    geminiApiKey: document.getElementById('geminiApiKey').value.trim(),
    geminiModel: document.getElementById('geminiModel').value,
    lowTokenMode: document.getElementById('lowTokenMode').checked,
    skipAnsweredQuestions: document.getElementById('skipAnsweredQuestions').checked,
    delayMs,
    autoAttemptOnLoad: document.getElementById('autoAttemptOnLoad').checked,
    useAttemptFeedback: document.getElementById('useAttemptFeedback').checked,
    autoSubmitQuiz: document.getElementById('autoSubmitQuiz').checked,
    showFloatingPanel: document.getElementById('showFloatingPanel').checked,
  };

  await chrome.storage.local.set({ settings });
  const statusEl = document.getElementById('saveStatus');
  statusEl.textContent = 'Settings saved!';
  setTimeout(() => {
    if (statusEl.textContent === 'Settings saved!') statusEl.textContent = '';
  }, 2500);
}

async function saveKeyConfig(quiet = false) {
  const { settings } = await chrome.storage.local.get({ settings: DEFAULT_SETTINGS });
  const updated = {
    ...DEFAULT_SETTINGS,
    ...settings,
    geminiApiKey: document.getElementById('geminiApiKey').value.trim(),
    geminiModel: document.getElementById('geminiModel').value,
    lowTokenMode: document.getElementById('lowTokenMode').checked,
  };
  await chrome.storage.local.set({ settings: updated });
  if (!quiet) {
    const statusEl = document.getElementById('testKeyStatus');
    if (updated.geminiApiKey) {
      statusEl.textContent = `Key & model saved (${updated.geminiModel})`;
      statusEl.style.color = '#00ff88';
    } else {
      statusEl.textContent = 'Cleared API key.';
      statusEl.style.color = '#fbbf24';
    }
  }
}

/**
 * Validates the entered Gemini API key against the service worker before saving.
 * @returns {Promise<void>}
 */
async function testApiKey() {
  const apiKey = document.getElementById('geminiApiKey').value.trim();
  const model = document.getElementById('geminiModel').value;
  const statusEl = document.getElementById('testKeyStatus');

  if (!apiKey) {
    statusEl.textContent = 'Enter an API key first.';
    statusEl.style.color = '#f87171';
    return;
  }

  statusEl.textContent = 'Testing...';
  statusEl.style.color = '#94a3b8';

  const res = await chrome.runtime.sendMessage({
    action: 'TEST_GEMINI_KEY',
    apiKey,
    model,
  });

  if (res && res.ok) {
    const modelSel = document.getElementById('geminiModel');
    if (res.model && modelSel) {
      modelSel.value = res.model;
    }
    await saveKeyConfig(true);
    const tok = res.usage?.totalTokens ? ` (${res.usage.totalTokens} tokens)` : '';
    const switched = res.requestedModel && res.model && res.requestedModel !== res.model ? ' [auto-upgraded]' : '';
    statusEl.textContent = `Valid & Saved — ${res.model}${tok}${switched}`;
    statusEl.style.color = '#00ff88';
  } else {
    statusEl.textContent = (res && res.error) || 'Validation failed.';
    statusEl.style.color = '#f87171';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  loadSettings();

  document.getElementById('toggleKeyBtn').addEventListener('click', () => {
    const input = document.getElementById('geminiApiKey');
    const btn = document.getElementById('toggleKeyBtn');
    const isPassword = input.type === 'password';
    input.type = isPassword ? 'text' : 'password';
    btn.textContent = isPassword ? 'Hide' : 'Show';
    btn.setAttribute('aria-pressed', String(isPassword));
  });

  document.getElementById('saveBtn').addEventListener('click', saveSettings);
  document.getElementById('saveKeyBtn').addEventListener('click', () => saveKeyConfig(false));
  document.getElementById('testKeyBtn').addEventListener('click', testApiKey);
  document.getElementById('geminiModel').addEventListener('change', () => saveKeyConfig(false));
  document.getElementById('lowTokenMode').addEventListener('change', () => saveKeyConfig(true));
});
