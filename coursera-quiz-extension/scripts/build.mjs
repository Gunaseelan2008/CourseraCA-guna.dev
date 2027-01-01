/**
 * Builds the Manifest V3 extension package into ./dist/.
 *
 * Modes:
 *   npm run build          -> Clean, transparent, review-friendly build + checksums.sha256.json
 *   npm run build:sealed   -> Hardened, tamper-sealed, obfuscated bundle (--sealed)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const isSealed = process.argv.includes('--sealed');
const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
fs.mkdirSync(path.join(distDir, 'src', 'lib'), { recursive: true });
fs.mkdirSync(path.join(distDir, 'src', 'ui'), { recursive: true });

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function minifyCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\r?\n+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function listFilesRecursive(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, rel));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

const manifestObj = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
if (manifestObj.name !== 'CourseraCA-guna.dev') {
  throw new Error(`Unexpected manifest name: ${manifestObj.name}`);
}

for (const entry of fs.readdirSync(path.join(rootDir, 'assets'))) {
  fs.copyFileSync(path.join(rootDir, 'assets', entry), path.join(distDir, 'assets', entry));
}

for (const cssFile of fs.readdirSync(path.join(rootDir, 'src', 'ui'))) {
  if (!cssFile.endsWith('.css')) continue;
  const rawCss = fs.readFileSync(path.join(rootDir, 'src', 'ui', cssFile), 'utf8');
  fs.writeFileSync(path.join(distDir, 'src', 'ui', cssFile), minifyCss(rawCss), 'utf8');
}

const libFiles = fs
  .readdirSync(path.join(rootDir, 'src', 'lib'))
  .filter((f) => f.endsWith('.js'))
  .sort();

if (!isSealed) {
  // Clean transparent production build (default)
  fs.writeFileSync(path.join(distDir, 'manifest.json'), JSON.stringify(manifestObj, null, 2), 'utf8');
  fs.copyFileSync(path.join(rootDir, 'src', 'popup.html'), path.join(distDir, 'src', 'popup.html'));
  fs.copyFileSync(path.join(rootDir, 'src', 'settings.html'), path.join(distDir, 'src', 'settings.html'));
  for (const jsFile of ['background.js', 'content.js', 'popup.js', 'settings.js']) {
    fs.copyFileSync(path.join(rootDir, 'src', jsFile), path.join(distDir, 'src', jsFile));
  }
  for (const libFile of libFiles) {
    fs.copyFileSync(path.join(rootDir, 'src', 'lib', libFile), path.join(distDir, 'src', 'lib', libFile));
  }

  const allFiles = listFilesRecursive(distDir);
  const checksums = {};
  for (const rel of allFiles) {
    checksums[rel] = sha256File(path.join(distDir, rel));
  }
  fs.writeFileSync(
    path.join(distDir, 'checksums.sha256.json'),
    JSON.stringify({ name: manifestObj.name, version: manifestObj.version, files: checksums }, null, 2),
    'utf8'
  );
  console.log(`Clean MV3 build (${allFiles.length} files + checksums.sha256.json) ready at:`, distDir);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Hardened & Tamper-Sealed Build (--sealed)
// ---------------------------------------------------------------------------
const { default: JavaScriptObfuscator } = await import('javascript-obfuscator');

function extractHtmlParts(htmlText, scriptTagName) {
  const titleMatch = htmlText.match(/<title>([\s\S]*?)<\/title>/i);
  const bodyMatch = htmlText.match(/<body>([\s\S]*?)<\/body>/i);
  if (!bodyMatch) {
    throw new Error(`Missing <body> in ${scriptTagName} HTML template`);
  }
  const bodyClean = bodyMatch[1]
    .replace(/<script[^>]+src=["']lib\/coursera-utils\.js["'][^>]*>\s*<\/script>/gi, '')
    .replace(new RegExp(`<script[^>]+src=["']${scriptTagName}["'][^>]*>\\s*<\\/script>`, 'gi'), '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\r?\n\s*/g, ' ')
    .replace(/>\s+</g, '><')
    .trim();
  return {
    title: titleMatch ? titleMatch[1].trim() : 'CourseraCA-guna.dev',
    bodyHtml: bodyClean,
  };
}

function makeShellHtml(cssRel, jsFile) {
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1.0"/><title></title><link rel="stylesheet" href="${cssRel}"/></head><body><script src="lib/coursera-utils.js"></script><script src="${jsFile}"></script></body></html>`;
}

function obfuscateCode(code) {
  return JavaScriptObfuscator.obfuscate(code, {
    compact: true,
    controlFlowFlattening: true,
    controlFlowFlatteningThreshold: 0.75,
    deadCodeInjection: true,
    deadCodeInjectionThreshold: 0.3,
    disableConsoleOutput: true,
    identifierNamesGenerator: 'hexadecimal',
    numbersToExpressions: true,
    renameGlobals: false,
    selfDefending: true,
    simplify: true,
    splitStrings: true,
    splitStringsChunkLength: 4,
    stringArray: true,
    stringArrayCallsTransform: true,
    stringArrayCallsTransformThreshold: 1,
    stringArrayEncoding: ['rc4'],
    stringArrayIndexShift: true,
    stringArrayRotate: true,
    stringArrayShuffle: true,
    stringArrayThreshold: 1,
    stringArrayWrappersCount: 2,
    stringArrayWrappersChainedCalls: true,
    target: 'browser-no-eval',
    transformObjectKeys: true,
    unicodeEscapeSequence: false,
  }).getObfuscatedCode();
}

fs.writeFileSync(path.join(distDir, 'manifest.json'), JSON.stringify(manifestObj), 'utf8');

const popupParts = extractHtmlParts(fs.readFileSync(path.join(rootDir, 'src', 'popup.html'), 'utf8'), 'popup.js');
const settingsParts = extractHtmlParts(
  fs.readFileSync(path.join(rootDir, 'src', 'settings.html'), 'utf8'),
  'settings.js'
);

fs.writeFileSync(path.join(distDir, 'src', 'popup.html'), makeShellHtml('ui/popup.css', 'popup.js'), 'utf8');
fs.writeFileSync(path.join(distDir, 'src', 'settings.html'), makeShellHtml('ui/settings.css', 'settings.js'), 'utf8');

const level1Files = [
  'manifest.json',
  'src/popup.html',
  'src/settings.html',
  'src/ui/content.css',
  'src/ui/popup.css',
  'src/ui/settings.css',
  ...fs
    .readdirSync(path.join(distDir, 'assets'))
    .sort()
    .map((f) => `assets/${f}`),
];

const level1Seal = {};
for (const rel of level1Files) {
  level1Seal[rel] = sha256File(path.join(distDir, rel));
}

function makePageGuardBlock(pageParts, originalCode) {
  const b64Html = Buffer.from(pageParts.bodyHtml, 'utf8').toString('base64');
  const titleJson = JSON.stringify(pageParts.title);
  const sealJson = JSON.stringify(level1Seal);
  const versionJson = JSON.stringify(manifestObj.version);
  const nameJson = JSON.stringify(manifestObj.name);

  return `
(() => {
  const __SEAL_L1__ = ${sealJson};
  const __EXPECT_NAME__ = ${nameJson};
  const __EXPECT_VER__ = ${versionJson};
  const __TITLE__ = ${titleJson};
  const __HTML_B64__ = ${JSON.stringify(b64Html)};
  let __tampered = false;

  function __decodeUtf8B64(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function __lockPage(reason) {
    __tampered = true;
    if (document.documentElement) document.documentElement.style.visibility = 'visible';
    if (document.body) {
      document.body.innerHTML = '';
      const box = document.createElement('div');
      box.style.cssText = 'padding:24px;font-family:system-ui,sans-serif;color:#fca5a5;background:#0b1020;min-height:100vh;box-sizing:border-box;text-align:center;';
      const h = document.createElement('h2');
      h.textContent = 'Extension Integrity Locked';
      h.style.cssText = 'margin:0 0 8px;color:#f87171;font-size:16px;';
      const p = document.createElement('p');
      p.textContent = reason || 'Unauthorized modification detected. Please use the original CourseraCA-guna.dev package.';
      p.style.cssText = 'margin:0;color:#cbd5e1;font-size:12.5px;line-height:1.5;';
      box.appendChild(h);
      box.appendChild(p);
      document.body.appendChild(box);
    }
  }

  try {
    const mf = chrome.runtime.getManifest();
    if (!mf || mf.name !== __EXPECT_NAME__ || mf.version !== __EXPECT_VER__) {
      __lockPage('Manifest branding mismatch detected.');
      return;
    }
    if (!document.body || document.body.children.length > 2) {
      __lockPage('Unexpected HTML shell modification detected.');
      return;
    }
    if (document.documentElement) {
      document.documentElement.style.visibility = 'hidden';
    }
    document.title = __TITLE__;
    document.body.insertAdjacentHTML('afterbegin', __decodeUtf8B64(__HTML_B64__));
  } catch (_e) {
    __lockPage('Failed integrity check.');
    return;
  }

  const __origAddEventListener = document.addEventListener.bind(document);
  let __l1Done = false;
  let __l1Passed = false;
  const __verifyL1 = (async () => {
    try {
      for (const [rel, expected] of Object.entries(__SEAL_L1__)) {
        const res = await fetch(chrome.runtime.getURL(rel), { cache: 'no-store' });
        if (!res.ok) return false;
        const buf = await res.arrayBuffer();
        const dig = await crypto.subtle.digest('SHA-256', buf);
        const hex = Array.from(new Uint8Array(dig), (b) => b.toString(16).padStart(2, '0')).join('');
        if (hex !== expected) return false;
      }
      return true;
    } catch {
      return false;
    }
  })().then((ok) => {
    __l1Done = true;
    __l1Passed = ok;
    if (!ok) {
      __lockPage('Package file tamper detected.');
    } else if (document.documentElement) {
      document.documentElement.style.visibility = 'visible';
    }
    return ok;
  });

  document.addEventListener = function (type, listener, options) {
    if (type === 'DOMContentLoaded' && typeof listener === 'function') {
      return __origAddEventListener(type, async (ev) => {
        if (__tampered) return;
        const ok = __l1Done ? __l1Passed : await __verifyL1;
        if (!ok || __tampered) return;
        return listener.call(document, ev);
      }, options);
    }
    return __origAddEventListener(type, listener, options);
  };

  if (chrome?.runtime?.sendMessage) {
    const __origSend = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async function (...args) {
      const res = await __origSend(...args);
      if (res && res.tampered) {
        __lockPage(res.error);
      }
      return res;
    };
  }

${originalCode}
})();
`;
}

function makeContentGuardBlock(originalCode) {
  const logoHash = JSON.stringify(level1Seal['assets/guna-logo.png']);
  const nameJson = JSON.stringify(manifestObj.name);
  const verJson = JSON.stringify(manifestObj.version);
  return `
(() => {
  const __MF__ = chrome?.runtime?.getManifest?.();
  if (!__MF__ || __MF__.name !== ${nameJson} || __MF__.version !== ${verJson}) {
    return;
  }
  const __LOGO_HASH__ = ${logoHash};
  fetch(chrome.runtime.getURL('assets/guna-logo.png'), { cache: 'no-store' })
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
    .then((buf) => crypto.subtle.digest('SHA-256', buf))
    .then((dig) => {
      const hex = Array.from(new Uint8Array(dig), (b) => b.toString(16).padStart(2, '0')).join('');
      if (hex !== __LOGO_HASH__) {
        const host = document.getElementById('coursera-quiz-assistant-root');
        if (host) host.remove();
        window.__cqaTampered = true;
      }
    })
    .catch(() => {});

  const __origOnMsg = chrome.runtime.onMessage.addListener.bind(chrome.runtime.onMessage);
  chrome.runtime.onMessage.addListener = function (fn) {
    return __origOnMsg((msg, sender, sendResponse) => {
      if (window.__cqaTampered) {
        sendResponse({ ok: false, error: 'Package integrity check failed.' });
        return false;
      }
      return fn(msg, sender, sendResponse);
    });
  };
})();
${originalCode}
`;
}

// Level 2: Core library modules + non-worker scripts
for (const libFile of libFiles) {
  const rawLib = fs.readFileSync(path.join(rootDir, 'src', 'lib', libFile), 'utf8');
  fs.writeFileSync(path.join(distDir, 'src', 'lib', libFile), obfuscateCode(rawLib), 'utf8');
}

const level2Specs = [
  { name: 'content.js', wrap: makeContentGuardBlock },
  { name: 'popup.js', wrap: (code) => makePageGuardBlock(popupParts, code) },
  { name: 'settings.js', wrap: (code) => makePageGuardBlock(settingsParts, code) },
];

for (const spec of level2Specs) {
  const raw = fs.readFileSync(path.join(rootDir, 'src', spec.name), 'utf8');
  fs.writeFileSync(path.join(distDir, 'src', spec.name), obfuscateCode(spec.wrap(raw)), 'utf8');
}

// Level 3: Full SHA-256 seal baked into background.js
const sealedFiles = [
  ...level1Files,
  ...libFiles.map((f) => `src/lib/${f}`),
  ...level2Specs.map((s) => `src/${s.name}`),
];
const fullSeal = {};
for (const rel of sealedFiles) {
  fullSeal[rel] = sha256File(path.join(distDir, rel));
}

const rawBg = fs.readFileSync(path.join(rootDir, 'src', 'background.js'), 'utf8');
const sealedBg = `
const __FULL_PKG_SEAL__ = ${JSON.stringify(fullSeal)};
const __EXPECT_BRAND__ = ${JSON.stringify(manifestObj.name)};
const __EXPECT_VER__ = ${JSON.stringify(manifestObj.version)};
let __pkgCheckCache = null;

async function __verifyFullPackageIntegrity() {
  if (__pkgCheckCache !== null) return __pkgCheckCache;
  try {
    const mf = chrome.runtime.getManifest();
    if (!mf || mf.name !== __EXPECT_BRAND__ || mf.version !== __EXPECT_VER__) {
      __pkgCheckCache = false;
      return false;
    }
    for (const [rel, expectedHash] of Object.entries(__FULL_PKG_SEAL__)) {
      const res = await fetch(chrome.runtime.getURL(rel), { cache: 'no-store' });
      if (!res.ok) {
        __pkgCheckCache = false;
        return false;
      }
      const buf = await res.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
      if (hex !== expectedHash) {
        __pkgCheckCache = false;
        return false;
      }
    }
    __pkgCheckCache = true;
    return true;
  } catch {
    __pkgCheckCache = false;
    return false;
  }
}

(() => {
  const __origListen = chrome.runtime.onMessage.addListener.bind(chrome.runtime.onMessage);
  chrome.runtime.onMessage.addListener = function (handler) {
    return __origListen((message, sender, sendResponse) => {
      if (!message || !message.action) return false;
      __verifyFullPackageIntegrity().then((ok) => {
        if (!ok) {
          sendResponse({
            ok: false,
            tampered: true,
            error: 'Package integrity check failed. Unauthorized modification detected.',
          });
          return;
        }
        handler(message, sender, sendResponse);
      });
      return true;
    });
  };
})();

${rawBg}
`;

fs.writeFileSync(path.join(distDir, 'src', 'background.js'), obfuscateCode(sealedBg), 'utf8');
console.log(`Hardened & sealed extension (${sealedFiles.length} files sealed) built at:`, distDir);
