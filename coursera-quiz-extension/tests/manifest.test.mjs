import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = process.cwd();
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('manifest uses MV3 and matches package.json version', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, pkg.version);
});

test('all files referenced in manifest.json exist on disk', () => {
  const refs = new Set();

  for (const iconPath of Object.values(manifest.icons || {})) refs.add(iconPath);
  if (manifest.action?.default_popup) refs.add(manifest.action.default_popup);
  if (manifest.options_page) refs.add(manifest.options_page);
  if (manifest.background?.service_worker) refs.add(manifest.background.service_worker);

  for (const cs of manifest.content_scripts || []) {
    for (const js of cs.js || []) refs.add(js);
    for (const css of cs.css || []) refs.add(css);
  }
  for (const war of manifest.web_accessible_resources || []) {
    for (const res of war.resources || []) refs.add(res);
  }

  for (const rel of refs) {
    assert.equal(
      fs.existsSync(path.join(root, rel)),
      true,
      `Referenced manifest file is missing: ${rel}`
    );
  }
});

test('host_permissions are minimal and exclude external developer backends', () => {
  const hosts = manifest.host_permissions || [];
  assert.equal(hosts.length, 2);
  assert.ok(hosts.includes('*://*.coursera.org/*'));
  assert.ok(hosts.includes('https://generativelanguage.googleapis.com/*'));
});

test('coursera-utils.js loads before content.js in content_scripts', () => {
  const scripts = manifest.content_scripts[0].js;
  const utilsIdx = scripts.indexOf('src/lib/coursera-utils.js');
  const contentIdx = scripts.indexOf('src/content.js');
  assert.ok(utilsIdx !== -1, 'src/lib/coursera-utils.js must be listed');
  assert.ok(contentIdx !== -1, 'src/content.js must be listed');
  assert.ok(utilsIdx < contentIdx, 'coursera-utils.js must load before content.js');
});
