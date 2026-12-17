# CourseraCA-guna.dev

> Open-source Manifest V3 Chrome & Microsoft Edge extension to skip Coursera course videos/readings and solve Coursera quizzes with Google Gemini AI (including diagrams, formulas & screenshots) — **ready to use right away with zero login required**.

![Version](https://img.shields.io/badge/version-2.0.0-cyan)
![License](https://img.shields.io/badge/license-MIT-green)
![Manifest](https://img.shields.io/badge/Manifest-V3-purple)

---

## Features

- **Direct Access (No Login Gate):** Install, add your own free Google Gemini API key (only needed for quiz solving), and start using immediately.
- **Skip Entire Course (`Alt + S`):** Automatically marks all video lectures and reading supplements complete across your enrolled course with a live progress bar.
- **AI Quiz Solver (`Alt + Q`):**
  - Low-token Gemini prompt engine with local **answer caching** and **previous-attempt feedback learning** (reuses confirmed answers and avoids past wrong selections on retakes).
  - **Multimodal vision support:** Captures quiz figures, plots, `<canvas>` diagrams, code blocks, and image-based options automatically.
  - Ignores Honor Code signature boxes and Monaco code editors so non-quiz inputs are untouched.
- **Compact Floating Assistant Panel:** Draggable, collapsible on-page control widget right inside Coursera, plus a detachable pop-out popup window.
- **100% Local Storage:** Your Gemini API key and quiz cache stay inside your browser's `chrome.storage.local` — nothing is sent to any external developer backend.

---

## Demo

![CourseraCA-guna.dev Demo Preview]

> **[Watch Full 1080p Setup & Walkthrough Video with Audio (`CourseraCA-guna.dev-Demo.mp4`)](demo/CourseraCA-guna.dev-Demo.mp4

https://github.com/user-attachments/assets/d28d0b13-8db4-40eb-8adb-75570d103e21

)**
>
> Shows **Download & Load Unpacked (Zero Login)** -> **Free Gemini API Key Setup** -> **1-Click Course Skip (`23/23` videos & readings completed)** -> **AI Quiz Solver (`Your grade: 100%` on Practice & Graded Module Challenges)**.

---

## Quick Start (30 Seconds)

### Option A: Load Source Directly (Chrome / Edge / Brave)

1. **Clone or Download** this repository:
   ```bash
   git clone https://github.com/Gunaseelan2008/CourseraCA-guna.dev.git
   ```
2. Open your browser's Extensions page:
   - Chrome / Brave: `chrome://extensions`
   - Edge: `edge://extensions`
3. Turn **ON** **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the **`coursera-quiz-extension`** folder *(the folder directly containing `manifest.json`, `assets/`, and `src/`)*.
5. Pin **CourseraCA-guna.dev** from the toolbar puzzle icon for quick access.
6. *(Optional for Quiz Solving)* Click the **⚙ Settings** button -> click **Get Free API Key** ([Google AI Studio](https://aistudio.google.com/api-keys)) -> paste your key -> **Test & Save Key**. *(Video/reading skipping works immediately even without an API key!)*

### Option B: Build Protected / Obfuscated Distribution (`dist/`)

If you want to distribute a sealed, tamper-checked obfuscated bundle:

```bash
cd coursera-quiz-extension
npm install
npm run build
```

Then load the generated `coursera-quiz-extension/dist/` folder via **Load unpacked**.

---

## Keyboard Shortcuts

| Shortcut (Windows / Linux) | Shortcut (Mac) | Action |
| --- | --- | --- |
| `Alt + Q` | `Ctrl + Shift + Q` | Solve current quiz (cache + feedback first) |
| `Shift + Alt + Q` | `Shift + Alt + Q` | Force fresh Gemini solve (bypass local cache) |
| `Alt + S` | `Ctrl + Shift + S` | Skip entire course videos & readings |
| `Alt + W` | `Command + B` | Open extension popup |

---

## Project Structure

```text
coursera-quiz-extension/
├── manifest.json         # Extension MV3 manifest (v2.0.0)
├── package.json          # Build scripts (javascript-obfuscator)
├── assets/               # Icons & brand logo
├── scripts/
│   └── build.mjs         # Hardened SHA-256 sealed dist/ builder
└── src/
    ├── background.js     # Service worker & Gemini AI quiz solver
    ├── content.js        # Coursera DOM extractor, auto-marker, video skip & floating panel
    ├── popup.html / .js  # Toolbar popup & pop-out dashboard
    ├── settings.html/.js # Gemini API key, model selector & automation options
    └── ui/               # Stylesheets
```

---

## Important Notes

- AI-generated quiz answers are meant as an assistive study tool and may occasionally contain mistakes — keep **Auto-submit** turned off if you prefer to review marked options first.
- Certain Coursera items (such as peer-graded assignments, interactive coding labs, honors/agreement inputs, and discussion prompts) require manual completion.

---

## Author & Contact

- **Developer:** Gunaseelan B (`< guna.dev />`)
- **Instagram:** [@it.x._.mee._.guna.dev](https://www.instagram.com/it.x._.mee._.guna.dev/)
- **LinkedIn:** [gunaseelan2008](https://www.linkedin.com/in/gunaseelan2008/)

## License

Released under the [MIT License](LICENSE).
