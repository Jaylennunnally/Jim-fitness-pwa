import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const version = (sw.match(/const V='(jim-shell-v\d+)'/) || [])[1];

test('the running shell version is the same in the worker and the page', () => {
  assert.equal(version, 'jim-shell-v10');
  assert.match(app, new RegExp("const SHELL_V='" + version + "'"));
  assert.match(app, /el\.id='build'/);
  assert.match(app, /updateViaCache:'none'/);
});

test('a new shell is fetched past the HTTP cache and replaces an open page', () => {
  assert.match(sw, /cache:'reload'/);
  assert.match(sw, /skipWaiting\(\)/);
  assert.match(sw, /clients\.claim\(\)/);
  assert.match(sw, /hadOld/);
  assert.match(sw, /client\.navigate\(client\.url\)/);
  assert.match(sw, /shell-updated/);
  assert.doesNotMatch(sw, /cache\.addAll\(SHELL\)/);
});
