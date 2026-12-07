import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const backend = readFileSync(new URL('../src/data/backend.js', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

test('sync-web can still patch this shell onto Supabase', () => {
  assert.match(app, /if\(DEMO\)return 'sheet'/);
  assert.match(app, /return window\.JIM_DATA_BACKEND;return 'supabase'\}/);
  assert.match(app, /window\.jimNative\.onExerciseChecked\(\)/);
  assert.match(app, /window\.jimNative\.onFoodData/);
  assert.match(backend, /if \(fromPhone === 'supabase' \|\| fromPhone === 'sheet'\) return fromPhone;/);
  assert.match(backend, /if \(fromEnv === 'sheet'\) return 'sheet';\n  return 'supabase';/);
  assert.match(backend.trim(), /return 'supabase';\s*\}$/);
  assert.match(html, /<button type="button" id="pickSheet" aria-pressed="true">Google Sheet<\/button>/);
  assert.match(html, /<button type="button" id="pickSupabase" aria-pressed="false">Supabase<\/button>/);
  assert.match(html, /window\.JIM_DATA_READY=new Promise\(function\(resolve\)\{window\.JIM_DATA_RESOLVE=resolve\}\)/);
  assert.match(html, /id="tabbar"/);
  assert.match(html, /Your daily overview/);
  assert.match(html, /id="homeRing"/);
  assert.doesNotMatch(html, /removeItem/);
  const workerVersion = (sw.match(/const V='([^']+)'/) || [])[1];
  const pageVersion = (app.match(/const SHELL_V='([^']+)'/) || [])[1];
  assert.equal(workerVersion, pageVersion);
});
