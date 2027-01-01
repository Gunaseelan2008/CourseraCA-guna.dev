import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

function loadCourseraUtils() {
  const code = fs.readFileSync(path.join(process.cwd(), 'src', 'lib', 'coursera-utils.js'), 'utf8');
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'coursera-utils.js' });
  return sandbox.__CourseraCAUtils;
}

const utils = loadCourseraUtils();
const plain = (value) => JSON.parse(JSON.stringify(value));

test('normalizeText, questionKey, and cacheKeyForQuestion are deterministic', () => {
  assert.equal(utils.normalizeText('  Hello\n\t world  '), 'Hello world');
  assert.equal(utils.questionKey('  What is  AI? '), 'what is ai?');

  const k1 = utils.cacheKeyForQuestion({
    type: 'single',
    question: 'What is   2+2?',
    options: [' 3 ', '4'],
  });
  const k2 = utils.cacheKeyForQuestion({
    type: 'single',
    question: 'what is 2+2?',
    options: ['3', '  4'],
  });
  assert.equal(k1, k2);
});

test('parseCourseraRouteFromPath handles all Coursera lesson routes and ignores non-courses', () => {
  assert.deepEqual(plain(utils.parseCourseraRouteFromPath('/learn/ml/lecture/abc123/intro')), {
    courseSlug: 'ml',
    itemType: 'lecture',
    itemId: 'abc123',
  });
  assert.deepEqual(plain(utils.parseCourseraRouteFromPath('/learn/ml/supplement/xyz/reading')), {
    courseSlug: 'ml',
    itemType: 'supplement',
    itemId: 'xyz',
  });
  assert.deepEqual(plain(utils.parseCourseraRouteFromPath('/learn/ml/quiz/q1/attempt')), {
    courseSlug: 'ml',
    itemType: 'quiz',
    itemId: 'q1',
  });
  assert.deepEqual(plain(utils.parseCourseraRouteFromPath('/learn/ml/assignment-submission/sub1/attempt')), {
    courseSlug: 'ml',
    itemType: 'gradedquiz',
    itemId: 'sub1',
  });
  assert.deepEqual(plain(utils.parseCourseraRouteFromPath('/learn/ml/home/welcome')), {
    courseSlug: 'ml',
    itemType: 'course',
    itemId: null,
  });
  assert.equal(utils.parseCourseraRouteFromPath('/learn/my-learning'), null);
  assert.equal(utils.parseCourseraRouteFromPath('/degrees/msc'), null);
});

test('isQuizMetadataNoise and stripQuizNoise remove quiz UI chrome cleanly', () => {
  assert.equal(utils.isQuizMetadataNoise('Question 3 of 10'), true);
  assert.equal(utils.isQuizMetadataNoise('1 / 1 point'), true);
  assert.equal(utils.isQuizMetadataNoise('Multiple Choice'), true);
  assert.equal(utils.isQuizMetadataNoise('Which algorithm sorts in O(n log n)?'), false);

  const cleaned = utils.stripQuizNoise('1. Question 1\n1 / 1 point\nWhat is HTTP?');
  assert.match(cleaned, /What is HTTP\?/);
  assert.doesNotMatch(cleaned, /1 \/ 1 point/);
  assert.doesNotMatch(cleaned, /^Question 1$/m);
});

test('matchIndicesByText matches normalized option text case-insensitively', () => {
  const indices = utils.matchIndicesByText(
    ['  Alpha ', 'Beta\nOption', 'Gamma'],
    ['alpha', 'BETA OPTION', 'Delta']
  );
  assert.deepEqual(plain(indices), [0, 1]);
});
