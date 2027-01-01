# Security Policy

## Supported Versions

| Version | Supported | Notes |
| --- | --- | --- |
| `2.1.x` | Yes | Current open-source release (modular core, CI, Windows 1-click installer) |
| `2.0.x` | Security fixes only | Open-source direct-access release |
| `< 2.0.0` | No | Legacy private builds (superseded) |

## Privacy & Trust Model

- **Bring Your Own Key (BYOK):** Users supply their own Google Gemini API key via extension Settings. It is stored exclusively in `chrome.storage.local` and sent only to `https://generativelanguage.googleapis.com` via the `x-goog-api-key` header.
- **No Third-Party Backend:** The extension contains no developer-controlled backend, tracking pixels, analytics SDKs, or remote code loading.
- **Minimal Manifest V3 Permissions:**

| Permission / Host | Justification |
| --- | --- |
| `storage` | Store API key, model preference, local answer cache, feedback history, and token stats locally. |
| `activeTab` | Interact with the active Coursera tab when triggered by the user. |
| `scripting` | Support frame/content messaging within Coursera pages. |
| `*://*.coursera.org/*` | Run the study assistant panel, extract quiz DOM, and mark course items complete. |
| `https://generativelanguage.googleapis.com/*` | Send quiz prompts/images directly from the browser to the user's Gemini API endpoint. |

## Threat Model & Mitigations

| Threat / Risk | Impact | Mitigation |
| --- | --- | --- |
| **API Key Leakage / Exfiltration** | Unauthorized Gemini API usage on user's quota | Bring-Your-Own-Key (BYOK) architecture with zero developer backend. Key is validated by `validateApiKeyFormat`, never logged to console, sent only via `x-goog-api-key` header over HTTPS to `generativelanguage.googleapis.com`, and stored locally in Chrome's profile-isolated `chrome.storage.local`. |
| **DOM-to-LLM Prompt Injection / Malformed Markup** | Corrupted prompts or excessive token consumption | All extracted stems, options, and feedback hints pass through `sanitizePromptText` (strips `<script>`/`<style>` blocks, ASCII control characters, collapses whitespace, and enforces strict length limits) before reaching the Gemini API. |
| **XSS / Page-Extension Cross-Talk** | Host Coursera scripts interfering with extension UI | Floating assistant panel is mounted inside an isolated Shadow DOM root; extension pages use strict MV3 CSP (`no-eval`). |
| **Package Tampering** | Unauthorized redistribution with modified scripts | Default `npm run build` emits `dist/checksums.sha256.json`; optional `npm run build:sealed` applies three-level cross-file SHA-256 runtime integrity verification. |
| **Accidental Secret Commits** | Public exposure of keys or private configs | `scripts/lint.mjs` runs automatically on every CI push/PR and scans source, scripts, and docs for API keys, tokens, private emails, and Firebase project IDs. |

## Reporting a Vulnerability

If you discover a security issue (e.g., accidental secret exposure, XSS/DOM injection risk, or installer safety concern):

1. **Do not** disclose sensitive exploit details publicly before a fix is available.
2. Open a private security advisory on GitHub via the repository's **Security -> Advisories -> Report a vulnerability** page (or reach out directly via LinkedIn: [gunaseelan2008](https://www.linkedin.com/in/gunaseelan2008/)).
3. Include reproduction steps, affected version/file, and expected impact. We aim to acknowledge reports within 72 hours.
