# Contributing to CourseraCA-guna.dev

Thank you for contributing! We welcome bug fixes, documentation improvements, test coverage, and modular refactoring.

## Local Setup

1. Clone the repository:
   ```bash
   git clone https://github.com/Gunaseelan2008/CourseraCA-guna.dev.git
   cd CourseraCA-guna.dev/coursera-quiz-extension
   ```
2. Install dev dependencies (only used for optional `--sealed` builds):
   ```bash
   npm install
   ```
3. Load `coursera-quiz-extension/` directly into Google Chrome or Brave via `chrome://extensions` (`Developer mode` -> `Load unpacked`).

## Checks Required Before Opening a PR

All pull requests run automatically in GitHub Actions (`.github/workflows/ci.yml`). Run the same checks locally:

```bash
npm run check         # Runs scripts/lint.mjs (syntax, JSON, secret scan, README check) + unit/manifest tests
npm run build         # Verifies clean dist/ build + SHA-256 checksums
npm run build:sealed  # Verifies optional sealed dist/ build
```

## Coding Conventions

- Keep pure, DOM-free business logic inside `src/lib/` so it can be unit tested with Node's built-in `node --test` runner.
- Add or update unit tests in `tests/` whenever modifying `src/lib/` or `manifest.json`.
- Follow `.editorconfig` formatting (UTF-8, 2 spaces for JS/JSON/HTML/CSS, 4 spaces for C#).
- **Never commit secrets:** Do not include API keys, personal emails, tokens, `release/`, `dist/`, or raw `.mp4` captures outside `demo/`.
- Keep `installer/CourseraCASetup.cs` compatible with C# 5 so it compiles with Windows' built-in .NET Framework 4.x `csc.exe` with zero extra SDK installs.

## Pull Request Process

1. Fork the repository and create a descriptive feature branch.
2. Fill out the PR checklist in `.github/PULL_REQUEST_TEMPLATE.md`.
3. Confirm `npm run check`, `npm run build`, and `npm run build:sealed` pass cleanly.
