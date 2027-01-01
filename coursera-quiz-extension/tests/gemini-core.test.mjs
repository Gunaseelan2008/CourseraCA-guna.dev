import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

function loadGeminiCore() {
  const code = fs.readFileSync(path.join(process.cwd(), 'src', 'lib', 'gemini-core.js'), 'utf8');
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'gemini-core.js' });
  return sandbox.__CourseraCAGemini;
}

const core = loadGeminiCore();
const plain = (value) => JSON.parse(JSON.stringify(value));

test('sanitizeModel accepts allowed models and falls back on unknown values', () => {
  assert.equal(core.sanitizeModel('gemini-2.5-flash'), 'gemini-2.5-flash');
  assert.equal(core.sanitizeModel('gemini-3.5-flash'), 'gemini-3.5-flash');
  assert.equal(core.sanitizeModel('unknown-model-xyz'), core.DEFAULT_SETTINGS.geminiModel);
  assert.equal(core.sanitizeModel(''), core.DEFAULT_SETTINGS.geminiModel);
});

test('compactPreserveLines preserves code indentation and truncates cleanly', () => {
  const sample = 'def f(x):\n    return   x + 1\n\n\n\nprint(f(2))';
  assert.equal(core.compactPreserveLines(sample, 200), 'def f(x):\n    return x + 1\n\nprint(f(2))');
  assert.equal(core.compactPreserveLines('abcdefghij', 5), 'abcde…');
});

test('buildQuizPromptParts handles types, inline images, and feedback constraints', () => {
  const parts = core.buildQuizPromptParts(
    [
      {
        idx: 0,
        type: 'single',
        question: 'Identify the gate shown.',
        options: ['AND', 'OR'],
        stemImages: [{ mimeType: 'image/png', data: 'STEM_B64' }],
        optionImages: [{ optIdx: 1, mimeType: 'image/jpeg', data: 'OPT_B64' }],
        wrongIndices: [0],
        hint: 'Not AND gate',
      },
      {
        idx: 1,
        type: 'multiple',
        question: 'Select even numbers.',
        options: ['2', '3', '4'],
        wrongCombos: [[0, 1]],
      },
      {
        idx: 2,
        type: 'text',
        question: 'What is 6 * 7?',
        options: [],
      },
    ],
    true
  );

  assert.equal(parts.length, 3);
  const text = parts[0].text;
  assert.match(text, /Q0 \[SINGLE-CHOICE\]/);
  assert.match(text, /Q1 \[MULTI-SELECT\]/);
  assert.match(text, /Q2 \[SHORT-TEXT\]/);
  assert.match(text, /\[IMG_1\]/);
  assert.match(text, /\[IMG_2\]/);
  assert.match(text, /W \(avoid single\): 0/);
  assert.match(text, /WC \(wrong combinations to avoid\): \[0,1\]/);
  assert.match(text, /H \(feedback\): Not AND gate/);
  assert.deepEqual(plain(parts[1]), { inlineData: { mimeType: 'image/png', data: 'STEM_B64' } });
  assert.deepEqual(plain(parts[2]), { inlineData: { mimeType: 'image/jpeg', data: 'OPT_B64' } });
});

test('chunkQuizQuestions enforces maxPerChunk and maxImagesPerChunk', () => {
  const manyQs = Array.from({ length: 10 }, (_, idx) => ({ idx, stemImages: [] }));
  const chunks = core.chunkQuizQuestions(manyQs, 4, 5);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 4);
  assert.equal(chunks[1].length, 4);
  assert.equal(chunks[2].length, 2);

  const imgQs = [
    { idx: 0, stemImages: [{}, {}, {}] },
    { idx: 1, stemImages: [{}, {}, {}] },
    { idx: 2, optionImages: [{}] },
  ];
  const imgChunks = core.chunkQuizQuestions(imgQs, 8, 5);
  assert.equal(imgChunks.length, 2);
  assert.equal(imgChunks[0].length, 1);
  assert.equal(imgChunks[1].length, 2);
});

test('parseCompactGeminiJson handles fenced JSON, dedupes, clamps single-choice, and rejects bad data', () => {
  const questions = [
    { idx: 0, type: 'single', options: ['A', 'B'] },
    { idx: 1, type: 'multiple', options: ['X', 'Y', 'Z'] },
    { idx: 2, type: 'text', options: [] },
  ];

  const fenced = '```json\n{"a":[{"i":0,"r":"Pick B","s":[1,0,99]},{"i":1,"r":"Pick X and Z","s":[0,0,2,-1]},{"i":2,"r":"Exact","s":[],"t":" 42 "}]}\n```';
  const parsed = core.parseCompactGeminiJson(fenced, questions);

  assert.deepEqual(plain(parsed[0]), {
    questionIndex: 0,
    selectedIndices: [1],
    textAnswer: '',
    reasoning: 'Pick B',
  });
  assert.deepEqual(plain(parsed[1]), {
    questionIndex: 1,
    selectedIndices: [0, 2],
    textAnswer: '',
    reasoning: 'Pick X and Z',
  });
  assert.deepEqual(plain(parsed[2]), {
    questionIndex: 2,
    selectedIndices: [],
    textAnswer: '42',
    reasoning: 'Exact',
  });

  assert.throws(() => core.parseCompactGeminiJson('{"wrong":[]}', questions), /Invalid JSON structure/);
});

test('sanitizePromptText strips script/style blocks and control chars while keeping indentation', () => {
  const dirty = 'def add(a, b):\n    return a + b\u0000\u0007<script>alert(1)</script><style>body{}</style>';
  const cleaned = core.sanitizePromptText(dirty, 500);
  assert.equal(cleaned, 'def add(a, b):\n    return a + b');
  assert.doesNotMatch(cleaned, /<script|<style|\u0000|\u0007/);
});

test('validateApiKeyFormat accepts valid printable keys and rejects malformed ones', () => {
  assert.equal(core.validateApiKeyFormat('demo_key_value_123456'), true);
  assert.equal(core.validateApiKeyFormat('short'), false);
  assert.equal(core.validateApiKeyFormat('   '), false);
  assert.equal(core.validateApiKeyFormat('key with spaces inside 123456'), false);
});
