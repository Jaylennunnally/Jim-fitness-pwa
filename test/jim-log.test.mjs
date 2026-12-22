import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { helpText, parseArgs } from '../scripts/jim-log.mjs';
import { applyCatchUpWindow, filterPlanByDate, mapApi } from '../src/data/mapSheet.js';
import { parseArgs as parseMigrate } from '../scripts/migrate-from-sheet.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('jim-log help names the meal command and refuses to mention a secret key as input', () => {
  const text = helpText();
  assert.match(text, /jim-log\.mjs meal/);
  assert.match(text, /publishable/);
  assert.match(text, /0005_jim_logging_and_account/);
  const args = parseArgs(['meal', '--name', 'Oats', '--calories', '300', '--mutation-id', 'm1']);
  assert.equal(args.command, 'meal');
  assert.equal(args.name, 'Oats');
  assert.equal(args.mutation, 'm1');
});

test('jim-log refuses to start a write with a secret key in the public slot', () => {
  const result = spawnSync(process.execPath, ['scripts/jim-log.mjs', 'summary'], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      SUPABASE_URL: 'https://example.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'sb_secret_not_for_this_script',
      SUPABASE_SECRET_KEY: 'sb_secret_not_for_this_script',
      JIM_EMAIL: 'a@example.com',
      JIM_PASSWORD: 'password1'
    },
    encoding: 'utf8'
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /secret key|publishable|anon/i);
  assert.equal((result.stdout + result.stderr).includes('password1'), false);
});

test('catch-up flags keep Food Log through row 131 and the December window', () => {
  const args = parseMigrate(['--from', '2026-12-05', '--to', '2026-12-22', '--food-log-through', '131']);
  assert.equal(args.from, '2026-12-05');
  assert.equal(args.to, '2026-12-22');
  assert.equal(args.foodLogThrough, 131);
  assert.equal(args.commit, false);

  const food = [];
  for (let row = 2; row <= 140; row++) {
    const day = row < 10 ? '2026-12-01' : row < 100 ? '2026-12-10' : '2026-12-21';
    food.push({
      date: day,
      meal: 'Lunch',
      item: 'Food ' + row,
      servings: 1,
      cal: 100,
      p: 10,
      c: 10,
      f: 2,
      row
    });
  }
  const bundle = applyCatchUpWindow({
    dashboard: { goals: { calories: 2000, protein: 150, carbs: 200, fat: 60 }, food, daily: [
      { date: '2026-12-01', weight: 180, water: 2 },
      { date: '2026-12-10', weight: 181, water: 2 }
    ] },
    split: { plans: {}, extras: { blocks: [] } }
  }, { foodLogThrough: 131 });
  assert.equal(bundle.dashboard.food.at(-1).row, 131);
  const plan = filterPlanByDate(mapApi(bundle), { from: '2026-12-05', to: '2026-12-22' });
  assert.ok(plan.mealEntries.length > 0);
  assert.equal(plan.mealEntries.some(row => row.eaten_on < '2026-12-05' || row.eaten_on > '2026-12-22'), false);
  assert.equal(plan.dailyLogs.every(row => row.log_date >= '2026-12-05' && row.log_date <= '2026-12-22'), true);
  assert.equal(plan.mealEntries[0].legacy_key.startsWith('meal|'), true);
});

test('dry-run catch-up writes nothing', () => {
  const result = spawnSync(process.execPath, [
    'scripts/migrate-from-sheet.mjs',
    '--fixture', fileURLToPath(new URL('./fixtures/sheet-api.json', import.meta.url)),
    '--from', '2026-12-05',
    '--to', '2026-12-22',
    '--food-log-through', '131'
  ], {
    cwd: root,
    env: { PATH: process.env.PATH },
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.dryRun, true);
  assert.equal(summary.from, '2026-12-05');
  assert.equal(summary.to, '2026-12-22');
  assert.equal(summary.foodLogThrough, 131);
  assert.equal(summary.wrote, undefined);
});
