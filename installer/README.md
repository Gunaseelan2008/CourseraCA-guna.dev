# One-Click Setup Installer (`installer/`)

Native Windows setup utility compiled with the built-in .NET Framework 4.x C# compiler (`csc.exe`) — **zero external runtime downloads required** on Windows 10/11.

## How It Works

The compiled executable (`CourseraCA-guna.dev-Setup.exe`) embeds the clean Manifest V3 extension (`manifest.json`, `assets/`, `src/`) inside the binary as a resource and extracts it permanently to:

```text
%LOCALAPPDATA%\CourseraCA-guna.dev\extension
```

### Browser Modes

1. **1-Click Install & Launch in Microsoft Edge (Instant):**
   - Edge supports `--load-extension` on a dedicated browser profile (`%LOCALAPPDATA%\CourseraCA-guna.dev\edge-profile`).
   - Creates Desktop & Start Menu shortcuts and launches Coursera immediately with the extension pre-loaded.
2. **Setup in Chrome / Brave / Main Edge (Guided 3-Second Load):**
   - Chrome 137+ removed `--load-extension` in branded stable builds for security.
   - The installer extracts the extension permanently, **copies the path to your clipboard**, opens `chrome://extensions` (or `brave://extensions` / `edge://extensions`), and displays a 3-step guide (`Developer mode ON` -> `Load unpacked` -> `Ctrl+V` + `Enter`).

### Android Support (Mises / Kiwi Browser)

Chrome on Android does **not** support Chrome extensions, and Coursera's Google Sign-In blocks embedded Android WebView `.apk` wrappers (`disallowed_useragent`).

To use **CourseraCA-guna.dev** on Android:
1. Install **Mises Browser** or **Kiwi Browser** from the Play Store.
2. Download `CourseraCA-guna.dev-Android-Mises.zip` (generated alongside the `.exe` by `build-installer.ps1`).
3. Open **Extensions** -> enable **Developer mode** -> tap **`+ (from .zip/.crx/.user.js)`** -> select the downloaded `.zip`.

## Building from Source

```powershell
powershell -ExecutionPolicy Bypass -File installer/build-installer.ps1
```

Outputs:
- `release/CourseraCA-guna.dev-Setup.exe`
- `release/CourseraCA-guna.dev-Android-Mises.zip`

## CLI Flags (QA / Automation)

- `CourseraCA-guna.dev-Setup.exe --self-test` — extracts into a temp directory and verifies every required MV3 file and manifest version.
- `CourseraCA-guna.dev-Setup.exe --extract-to <path>` — extracts the embedded extension directly to `<path>`.
