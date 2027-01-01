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

## Reporting a Vulnerability

If you discover a security issue (e.g., accidental secret exposure, XSS/DOM injection risk, or installer safety concern):

1. **Do not** disclose sensitive exploit details publicly before a fix is available.
2. Open a private security advisory on GitHub via the repository's **Security -> Advisories -> Report a vulnerability** page (or reach out directly via LinkedIn: [gunaseelan2008](https://www.linkedin.com/in/gunaseelan2008/)).
3. Include reproduction steps, affected version/file, and expected impact. We aim to acknowledge reports within 72 hours.
