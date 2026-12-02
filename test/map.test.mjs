import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertWritten,
  countPlan,
  csvFilesToApi,
  fileKey,
  mapApi,
  mapDashboard,
  nextDaily,
  parseAction,
  parseCsv,
  parseSetsReps,
  extraSection,
  toDashboard,
  toSplitPayload
} from '../src/data/mapSheet.js';

const here = dirname(fileURLToPath(import.meta.url));
const api = JSON.parse(readFileSync(join(here, 'fixtures/sheet-api.json'), 'utf8'));

test('sheet JSON becomes one food library row per recipe and keeps line totals', () => {
  const plan = mapApi(api, { onDate: '2026-12-02' });
  const counts = countPlan(plan);
  assert.equal(counts.macroTargets, 1);
  assert.equal(plan.macroTargets[0].effective_date, '2026-12-01');
  assert.equal(plan.macroTargets[0].calories, 2400);
  assert.equal(counts.foods, 2);
  const oats = plan.foods.find(food => food.name === 'Oats');
  assert.equal(oats.calories, 150);
  assert.equal(oats.protein, 5);
  const meal = plan.mealEntries.find(row => row.name === 'Oats');
  assert.equal(meal.calories, 300);
  assert.equal(meal.servings, 2);
  assert.equal(meal.source, 'import');
  assert.equal(meal.food_legacy_key, oats.legacy_key);
  assert.equal(counts.dailyLogs, 1);
  assert.equal(plan.dailyLogs[0].weight_lb, 182.4);
  assert.equal(counts.splits, 2);
  assert.equal(plan.splits[0].is_active, true);
  assert.equal(counts.splitDays, 1);
  assert.equal(plan.splitDays[0].title, 'Heavy Legs');
  assert.equal(plan.splitDays[0].weekday, 1);
  assert.equal(counts.exercises, 2);
  assert.equal(plan.exercises[1].name, 'Romanian deadlift');
  assert.deepEqual(parseSetsReps(plan.exercises[0].sets_label), { sets: 4, reps: '6-8', setsLabel: '4x6-8' });
  assert.equal(plan.exerciseLogs[0].completed, true);
  assert.equal(plan.exerciseLogs[1].completed, false);
  assert.equal(counts.extraBlocks, 1);
  assert.equal(counts.extraChecks, 2);
  assert.equal(plan.warnings.length, 0);
});

test('dashboard and split payloads match the shape the phone already renders', () => {
  const plan = mapApi(api, { onDate: '2026-12-02' });
  const dash = toDashboard({
    targets: plan.macroTargets,
    meals: plan.mealEntries,
    daily: plan.dailyLogs
  }, '2026-12-02');
  assert.equal(dash.goals.protein, 180);
  assert.equal(dash.goals.asOf, '2026-12-01');
  assert.equal(dash.food[0].item, 'Oats');
  assert.equal(dash.food[0].id, '');
  assert.equal(dash.food[0].cal, 300);
  assert.equal(dash.daily[0].weight, 182.4);
  const splitId = 'split-1';
  const dayId = 'day-1';
  const exerciseId = 'ex-1';
  const payload = toSplitPayload({
    splits: [{ id: splitId, legacy_key: plan.splits[0].legacy_key, mode: 'semester', banner: 'Push pull legs' }],
    splitDays: [{ id: dayId, split_id: splitId, legacy_key: plan.splitDays[0].legacy_key, weekday: 1, sort_order: 0, title: 'Heavy Legs' }],
    exercises: [{
      id: exerciseId,
      split_day_id: dayId,
      name: 'Back squat',
      sets_label: '4x6-8',
      rest: '2-3 min',
      notes: '',
      number_label: '1',
      sort_order: 0
    }],
    exerciseLogs: [{ exercise_id: exerciseId, completed: true, workout_date: '2026-12-02', updated_at: '2026-12-02T00:00:00Z' }],
    extraBlocks: [{ id: 'b1', legacy_key: 'block|0|abs circuit', title: 'Abs circuit', kind: 'checks', sort_order: 0, section_banner: 'Abs' }],
    extraItems: [{ id: 'i1', block_id: 'b1', legacy_key: 'item|1', name: 'Hanging leg raise', meta: '40s', note: '', sort_order: 0 }],
    extraChecks: [{ item_id: 'i1', item_legacy_key: 'item|1', weekday: 1, done: true }]
  });
  assert.equal(payload.plans.semester.rows[0].name, 'Back squat');
  assert.equal(payload.plans.semester.rows[0].id, exerciseId);
  assert.equal(payload.plans.semester.rows[0].dayId, dayId);
  assert.equal(payload.plans.semester.rows[0].sets, '4x6-8');
  assert.equal(payload.plans.semester.rows[0].done, true);
  assert.equal(payload.plans.semester.rows[0].sheet, 'Semester Split');
  assert.equal(payload.extras.banner, 'Abs');
  assert.equal(payload.extras.blocks[0].id, 'b1');
  assert.equal(payload.extras.blocks[0].items[0].id, 'i1');
  assert.equal(payload.extras.blocks[0].items[0].checks[0].col, 'Mon');
});

test('extra blocks sort into abs, cardio, and everything else', () => {
  assert.equal(extraSection('Abs circuit'), 'abs');
  assert.equal(extraSection('Cardio'), 'cardio');
  assert.equal(extraSection('Easy bike'), 'cardio');
  assert.equal(extraSection('Pushup finisher'), 'extra');
  assert.equal(extraSection('Targets'), 'extra');
});

test('two daily rows on the same date stay one row and show up as a duplicate', () => {
  const plan = mapDashboard({
    goals: { calories: 2000, protein: 100, carbs: 100, fat: 50 },
    food: [{ date: '2026-12-01', meal: 'Breakfast', item: 'Oats', cal: 100, p: 5, c: 10, f: 2 }],
    daily: [
      { date: '2026-12-01', weight: 180, water: 1 },
      { date: '2026-12-01', weight: 181 },
      { date: '2026-12-02', weight: 182, water: 2 }
    ]
  });
  assert.equal(plan.dailyLogs.length, 2);
  assert.equal(plan.duplicates.length, 1);
  assert.equal(plan.duplicates[0].date, '2026-12-01');
  assert.equal(plan.dailyLogs[0].weight_lb, 181);
  assert.equal(plan.dailyLogs[0].water_l, 1);
});

test('the script rejects an import result that dropped a planned table', () => {
  const plan = mapApi(api, { onDate: '2026-12-02' });
  const tables = {};
  for (const [key, table] of Object.entries({
    macroTargets: 'macro_targets', foods: 'foods', mealEntries: 'meal_entries', dailyLogs: 'daily_logs',
    splits: 'splits', splitDays: 'split_days', exercises: 'exercises', workoutLogs: 'workout_logs',
    exerciseLogs: 'exercise_logs', extraBlocks: 'extra_blocks', extraItems: 'extra_items', extraChecks: 'extra_checks'
  })) {
    tables[table] = { present: new Set(plan[key].map(row => row.legacy_key)).size };
  }
  assert.doesNotThrow(() => assertWritten(plan, { tables }));
  tables.extra_blocks = { present: 0 };
  assert.throws(() => assertWritten(plan, { tables }), /extra_blocks/);
});

test('water adds and weight replaces', () => {
  assert.deepEqual(nextDaily({ weight_lb: 180, water_l: 1 }, 'water', 0.5), { weight_lb: 180, water_l: 1.5 });
  assert.deepEqual(nextDaily({ weight_lb: 180, water_l: 1 }, 'weight', 179), { weight_lb: 179, water_l: 1 });
  assert.throws(() => nextDaily(null, 'steps', 1), /unknown field/);
});

test('action strings match the current /exec calls', () => {
  assert.equal(parseAction('').action, '');
  const add = parseAction('&action=add&date=2026-12-02&field=water&value=1');
  assert.equal(add.action, 'add');
  assert.equal(add.field, 'water');
  const done = parseAction('&action=splitDone&sheet=Semester%20Split&row=1000&col=Done&done=1&expect=Back%20squat');
  assert.equal(done.sheet, 'Semester Split');
  assert.equal(done.expect, 'Back squat');
  assert.equal(done.done, '1');
});

test('a CSV folder is the fallback for the same mapping', () => {
  const dir = join(here, 'fixtures/csv');
  const files = {};
  for (const name of readdirSync(dir)) {
    const keepEmpty = fileKey(name) === 'semester split' || fileKey(name) === 'abs and extras' || fileKey(name) === 'break split';
    files[name] = parseCsv(readFileSync(join(dir, name), 'utf8'), { keepEmpty });
  }
  const bundle = csvFilesToApi(files);
  const plan = mapApi(bundle, { onDate: '2026-12-02' });
  assert.equal(plan.mealEntries.length, 2);
  assert.equal(plan.dailyLogs[0].log_date, '2026-12-01');
  assert.equal(plan.macroTargets[0].fat, 75);
  assert.equal(plan.exercises.length, 2);
  assert.equal(plan.extraBlocks.length, 2);
  assert.equal(plan.extraBlocks[0].section_banner, 'Abs');
  assert.equal(plan.extraChecks.length, 3);
});
