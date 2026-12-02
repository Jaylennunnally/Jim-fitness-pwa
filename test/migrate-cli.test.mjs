import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { fetchSheetApi, writePlan } from '../scripts/migrate-from-sheet.mjs';
import { mapApi } from '../src/data/mapSheet.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = new URL('./fixtures/sheet-api.json', import.meta.url);

function run(args, env = {}) {
  return spawnSync(process.execPath, ['scripts/migrate-from-sheet.mjs', ...args], {
    cwd: root,
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8'
  });
}

test('dry-run prints counts and does not need a service key', () => {
  const result = run(['--fixture', fileURLToPath(fixture), '--date', '2026-12-02']);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.dryRun, true);
  assert.equal(summary.source, 'fixture');
  assert.equal(summary.counts.mealEntries, 2);
  assert.equal(summary.counts.exercises, 2);
  assert.equal(summary.wrote, undefined);
  assert.doesNotMatch(result.stdout + result.stderr, /sb_secret_|service_role/);
});

test('commit refuses to run without a project URL and does not echo the secret', () => {
  const secret = 'sb_secret_supersecretvalue';
  const result = run([
    '--commit',
    '--fixture', fileURLToPath(fixture),
    '--date', '2026-12-02',
    '--user-id', '11111111-1111-4111-8111-111111111111'
  ], { SUPABASE_SECRET_KEY: secret });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SUPABASE_URL/);
  assert.equal((result.stdout + result.stderr).includes(secret), false);
});

function memoryClient() {
  const db = {};
  return {
    db,
    from(table) {
      db[table] = db[table] || [];
      const state = { op: 'select', filters: [] };
      const api = {
        select() { state.op = 'select'; return api; },
        eq(column, value) { state.filters.push(row => row[column] === value); return api; },
        order() { return api; },
        in(column, values) { state.filters.push(row => values.includes(row[column])); return api; },
        range(start, end) { state.range = [start, end]; return api; },
        delete() { state.op = 'delete'; return api; },
        upsert(rows) { state.op = 'upsert'; state.rows = Array.isArray(rows) ? rows : [rows]; return api; },
        then(resolve, reject) {
          if (state.op === 'upsert') {
            for (const row of state.rows) {
              const index = db[table].findIndex(item => item.id === row.id);
              if (index >= 0) db[table][index] = { ...db[table][index], ...row };
              else db[table].push({ ...row });
            }
          } else if (state.op === 'delete') {
            db[table] = db[table].filter(row => !state.filters.every(fn => fn(row)));
          }
          let data = db[table].filter(row => state.filters.every(fn => fn(row)));
          if (state.range) data = data.slice(state.range[0], state.range[1] + 1);
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        }
      };
      return api;
    }
  };
}

test('re-import keeps ids, skips newer rows, and does not delete history', async () => {
  const plan = mapApi(JSON.parse(readFileSync(fixture, 'utf8')), { onDate: '2026-12-02' });
  const client = memoryClient();
  const userId = '11111111-1111-4111-8111-111111111111';
  await writePlan(client, plan, userId);
  const firstMeal = client.db.meal_entries[0].id;
  const firstFood = client.db.foods.find(row => row.name === 'Oats').id;
  assert.equal(client.db.meal_entries.find(row => row.name === 'Oats').food_id, firstFood);
  assert.equal(client.db.exercise_logs.filter(row => row.completed).length, 1);
  client.db.meal_entries.push({
    id: 'app-meal',
    user_id: userId,
    legacy_key: null,
    name: 'Typed in the app',
    eaten_on: '2026-12-02'
  });
  await writePlan(client, plan, userId);
  assert.equal(client.db.meal_entries.find(row => row.name === 'Oats').id, firstMeal);
  assert.equal(client.db.meal_entries.some(row => row.id === 'app-meal'), true);
  const oatsFood = client.db.foods.find(row => row.id === firstFood);
  oatsFood.name = 'Oats edited in the app';
  oatsFood.last_imported_at = '2026-12-01T00:00:00.000Z';
  oatsFood.updated_at = '2026-12-02T00:00:00.000Z';
  await writePlan(client, plan, userId);
  assert.equal(client.db.foods.find(row => row.id === firstFood).name, 'Oats edited in the app');
  const trimmed = {
    ...plan,
    mealEntries: plan.mealEntries.filter(row => row.name !== 'Oats'),
    foods: plan.foods.filter(row => row.name !== 'Oats')
  };
  await writePlan(client, trimmed, userId);
  assert.equal(client.db.meal_entries.some(row => row.name === 'Oats'), true);
  assert.equal(client.db.meal_entries.some(row => row.id === 'app-meal'), true);
  assert.equal(client.db.profiles[0].id, userId);
});

test('the sheet client calls dashboard and split and does not log the token', async () => {
  const seen = [];
  const logs = [];
  const original = console.log;
  console.log = (...args) => logs.push(args.join(' '));
  try {
    const token = 'sheet-token-do-not-print';
    await fetchSheetApi('https://script.google.com/macros/s/ABCDEF123456/exec', token, async url => {
      seen.push(String(url));
      const action = url.searchParams.get('action');
      if (action === 'split') {
        return { ok: true, text: async () => JSON.stringify({ ok: true, data: { plans: {}, extras: { blocks: [] } } }), status: 200 };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          ok: true,
          data: { goals: { calories: 1, protein: 1, carbs: 1, fat: 1 }, food: [], daily: [] }
        })
      };
    });
  } finally {
    console.log = original;
  }
  assert.equal(seen.length, 2);
  assert.match(seen[0], /api=1/);
  assert.match(seen[0], /key=sheet-token-do-not-print/);
  assert.match(seen[1], /action=split/);
  assert.equal(logs.join('\n').includes('sheet-token-do-not-print'), false);
});
