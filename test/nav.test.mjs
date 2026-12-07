import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('the top tabs are a five-item bottom bar', () => {
  assert.doesNotMatch(html, /id="tabDash"|id="tabSplit"|class="views"/);
  for (const [id, label] of [
    ['tabHome', 'Home'],
    ['tabNutrition', 'Nutrition'],
    ['tabWorkout', 'Workout'],
    ['tabProgress', 'Progress'],
    ['tabProfile', 'Profile']
  ]) {
    assert.match(html, new RegExp('id="' + id + '"[^>]*>[\\s\\S]*?<span>' + label + '</span>'));
  }
  assert.match(html, /class="tabbar"/);
  assert.match(html, /env\(safe-area-inset-bottom\)/);
  assert.match(html, /aria-label="Primary"/);
});

test('each item opens an existing screen, and Profile can sign out', () => {
  assert.match(html, /id="cardCalories"/);
  assert.match(html, /id="cardMeals"/);
  assert.match(html, /id="splitView"/);
  assert.match(html, /id="cardWeek"/);
  assert.match(html, /id="cardWeight"/);
  assert.match(html, /Your daily overview/);
  assert.match(html, /Log food/);
  assert.match(html, /Log water/);
  assert.match(html, /Log weight/);
  assert.match(html, /id="homeBars"/);
  assert.match(html, /id="signOut">Sign out/);
  assert.match(html, /id="accountEmail"/);
  assert.match(html, /id="reset" hidden>Change connection/);
  assert.match(app, /data-mode/);
  assert.match(app, /function setMode\(next\)/);
  assert.match(app, /next!=='home'&&next!=='nutrition'&&next!=='split'&&next!=='progress'&&next!=='profile'/);
  assert.match(app, /mode='home'/);
  assert.doesNotMatch(app, /tabDash|tabSplit|setMode\('dash'\)/);
});
