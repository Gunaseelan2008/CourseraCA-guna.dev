/**
 * Lightweight static linter, manifest JSON check, secret scanner,
 * and README Markdown sanity verifier for CourseraCA-guna.dev.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const extRoot = process.cwd();
const repoRoot = path.resolve(extRoot, '..');
const errors = [];

function walkFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, exts));
    } else if (entry.isFile() && exts.some((e) => entry.name.endsWith(e))) {
      out.push(full);
    }
  }
  return out;
}

// 1. JS / MJS syntax check via `node --check`
const jsFiles = [
  ...walkFiles(path.join(extRoot, 'src'), ['.js', '.mjs']),
  ...walkFiles(path.join(extRoot, 'scripts'), ['.js', '.mjs']),
  ...walkFiles(path.join(extRoot, 'tests'), ['.js', '.mjs']),
];

for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    errors.push(`Syntax error in ${path.relative(repoRoot, file)}:\n${err.stderr?.toString() || err.message}`);
  }
}

// 2. JSON validation
for (const jsonRel of ['manifest.json', 'package.json']) {
  const full = path.join(extRoot, jsonRel);
  try {
    JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (err) {
    errors.push(`Invalid JSON in ${jsonRel}: ${err.message}`);
  }
}

// 3. Secret & personal credential leak scan
const secretPatterns = [
  { name: 'Google API key', regex: /AIza[0-9A-Za-z_-]{20,}/ },
  { name: 'Firebase token literal', regex: /FIREBASE_TOKEN\s*[:=]\s*['"][^'"]{10,}['"]/ },
  { name: 'Personal email address', regex: /\b(?:seetha26772|singapore2226772)@gmail\.com\b/i },
  { name: 'Private Firebase project ID', regex: /\bcourseraca-a2140\b/i },
];

const scanTargets = [
  ...walkFiles(path.join(extRoot, 'src'), ['.js', '.html', '.css']),
  ...walkFiles(path.join(extRoot, 'scripts'), ['.js', '.mjs']),
  ...walkFiles(path.join(repoRoot, 'installer'), ['.cs', '.ps1', '.md']),
  path.join(repoRoot, 'README.md'),
];

for (const file of scanTargets) {
  if (!fs.existsSync(file)) continue;
  const content = fs.readFileSync(file, 'utf8');
  for (const pat of secretPatterns) {
    if (pat.regex.test(content)) {
      errors.push(`Potential secret leak (${pat.name}) in ${path.relative(repoRoot, file)}`);
    }
  }
}

// 4. Root README Markdown broken image syntax check
const readmePath = path.join(repoRoot, 'README.md');
if (fs.existsSync(readmePath)) {
  const lines = fs.readFileSync(readmePath, 'utf8').split(/\r?\n/);
  lines.forEach((line, idx) => {
    // Flag standalone ![alt] not followed by '(' or '[' (reference-style or inline link)
    if (/!\[[^\]]+\](?!\(|\[)/.test(line)) {
      errors.push(`Broken Markdown image syntax at README.md:${idx + 1}: ${line.trim()}`);
    }
  });
}

if (errors.length > 0) {
  console.error('Lint failed with errors:\n');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(`Lint passed: ${jsFiles.length} JS/MJS files checked, 2 JSON files valid, ${scanTargets.length} files scanned for secrets & README syntax.`);
