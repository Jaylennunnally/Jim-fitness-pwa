import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('Home paints the local day, not the Nutrition cursor', () => {
  assert.match(app, /function homeDay\(\)/);
  assert.match(app, /paintHomeOverview\(g,totals\(homeDay\(\)\)\)/);
  assert.match(app, /\$\('homeDate'\)\.textContent=parse\(homeDay\(\)\)/);
  assert.doesNotMatch(app, /\$\('homeDate'\)&&sel/);
  assert.match(html, /id="homeDate"/);
});

test('resume, pageshow, focus, and the minute timer roll the local day', () => {
  assert.match(app, /function syncLocalDay\(\)/);
  assert.match(app, /function rollClock\(\)/);
  assert.match(app, /addEventListener\('pageshow',onResume\)/);
  assert.match(app, /addEventListener\('focus',onResume\)/);
  assert.match(app, /visibilitychange',onResume/);
  assert.match(app, /rollClock\(\);load\(\)/);
  assert.match(app, /syncLocalDay\(\);render\(\)/);
});
