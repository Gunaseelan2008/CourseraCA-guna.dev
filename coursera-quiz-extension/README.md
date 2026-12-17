# CourseraCA-guna.dev (v2.0.0)

A Manifest V3 Chrome/Edge extension for Coursera quizzes and video lectures by **Gunaseelan B** (`< guna.dev />`) with **Direct Access (No Login Required)**, **Low-Token Gemini Multimodal Quiz Solver**, **Course Video & Reading Skip (`Alt+S`)**, and a **Compact Draggable `Assistant` Floating On-Page Panel**.

## Setup (Unpacked Source Load)

1. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
2. Click **Load unpacked** and select this `coursera-quiz-extension` directory.
3. Open **Settings** -> click **Get Free API Key** ([Google AI Studio](https://aistudio.google.com/api-keys)) -> paste your key -> click **Test & Save Key**. *(Skip Entire Course works immediately even before setting a Gemini key.)*

## Building Sealed Bundle (`dist/`)

To generate an obfuscated, SHA-256 sealed distribution folder:

```bash
npm install
npm run build
```

Then load the generated `dist/` folder via `chrome://extensions/` → **Load unpacked**.

## Shortcuts

- `Alt + Q` (`Ctrl + Shift + Q`): Solve quiz (local cache & past feedback first)
- `Shift + Alt + Q`: Force fresh Gemini solve
- `Alt + S` (`Ctrl + Shift + S`): Skip entire course videos & readings (shows progress bar and reloads once when complete)
- `Alt + W` (`Cmd + B` on Mac): Open toolbar popup
