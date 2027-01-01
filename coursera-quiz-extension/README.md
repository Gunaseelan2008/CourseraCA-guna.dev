# CourseraCA-guna.dev (v2.1.0)

Manifest V3 Chrome / Brave extension package for **CourseraCA-guna.dev** by **Gunaseelan B** (`< guna.dev />`).

See the root [`README.md`](../README.md) and [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) for full setup, Windows 1-click installer, Android Mises/Kiwi Browser instructions, and architecture diagrams.

## Quick Setup (Unpacked Source Load)

1. Open `chrome://extensions` (or `brave://extensions`) and enable **Developer mode**.
2. Click **Load unpacked** and select this `coursera-quiz-extension` directory.
3. Open **Settings** -> click **Get Free API Key** ([Google AI Studio](https://aistudio.google.com/api-keys)) -> paste your key -> **Test & Save Key**. *(Skip Entire Course works immediately even without a Gemini key.)*

## Scripts

```bash
npm run lint          # Syntax, JSON, secret scan & README Markdown checks
npm test              # Unit & manifest tests (node --test)
npm run check         # Run lint + test
npm run build         # Clean dist/ build + checksums.sha256.json
npm run build:sealed  # Optional hardened SHA-256 tamper-sealed build
```

## Shortcuts

- `Alt + Q` (`Ctrl + Shift + Q`): Solve quiz (local cache & past feedback first)
- `Shift + Alt + Q`: Force fresh Gemini solve
- `Alt + S` (`Ctrl + Shift + S`): Skip entire course videos & readings
- `Alt + W` (`Cmd + B` on Mac): Open toolbar popup
