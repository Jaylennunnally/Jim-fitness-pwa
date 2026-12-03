import assert from 'node:assert/strict';
import test from 'node:test';
import { createRepository } from '../src/data/repository.js';

const USER = 'user-1';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createMemorySupabase(seed, userId = USER) {
  const tables = {};
  for (const [name, rows] of Object.entries(seed)) tables[name] = clone(rows);
  let seq = 1;
  function from(table) {
    if (!tables[table]) tables[table] = [];
    const state = { action: 'select', filters: [], orders: [], range: null, limit: null, payload: null, options: null, single: null };
    const api = {
      select() { return api; },
      order(col, opts) { state.orders.push({ col, asc: !opts || opts.ascending !== false }); return api; },
      eq(col, val) { state.filters.push({ op: 'eq', col, val }); return api; },
      is(col, val) { state.filters.push({ op: 'is', col, val }); return api; },
      range(a, b) { state.range = [a, b]; return api; },
      limit(n) { state.limit = n; return api; },
      insert(row) { state.action = 'insert'; state.payload = row; return api; },
      update(row) { state.action = 'update'; state.payload = row; return api; },
      delete() { state.action = 'delete'; return api; },
      upsert(row, opts) { state.action = 'upsert'; state.payload = row; state.options = opts || {}; return api; },
      maybeSingle() { state.single = 'maybe'; return run(); },
      single() { state.single = 'one'; return run(); },
      then(resolve, reject) { return run().then(resolve, reject); }
    };
    function match(row) {
      return state.filters.every(filter => {
        if (filter.op === 'eq') return row[filter.col] === filter.val;
        return (row[filter.col] ?? null) === filter.val;
      });
    }
    function run() {
      const rows = tables[table];
      if (state.action === 'select') {
        let out = rows.filter(match).map(clone);
        for (const order of state.orders) {
          out.sort((a, b) => {
            if (a[order.col] === b[order.col]) return 0;
            if (a[order.col] == null) return 1;
            if (b[order.col] == null) return -1;
            return (a[order.col] < b[order.col] ? -1 : 1) * (order.asc ? 1 : -1);
          });
        }
        if (state.range) out = out.slice(state.range[0], state.range[1] + 1);
        if (state.limit != null) out = out.slice(0, state.limit);
        if (state.single === 'maybe') {
          if (out.length > 1) return Promise.resolve({ data: null, error: { message: 'multiple rows' } });
          return Promise.resolve({ data: out[0] || null, error: null });
        }
        if (state.single === 'one') {
          if (out.length !== 1) return Promise.resolve({ data: null, error: { message: 'expected one row' } });
          return Promise.resolve({ data: out[0], error: null });
        }
        return Promise.resolve({ data: out, error: null });
      }
      if (state.action === 'insert') {
        const row = { id: state.payload.id || ('id-' + (seq++)), ...state.payload };
        rows.push(row);
        return Promise.resolve({ data: clone(row), error: null });
      }
      if (state.action === 'update') {
        const hit = rows.filter(match);
        hit.forEach(row => Object.assign(row, state.payload));
        return Promise.resolve({ data: hit.map(clone), error: null });
      }
      if (state.action === 'delete') {
        for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i])) rows.splice(i, 1);
        return Promise.resolve({ data: null, error: null });
      }
      const keys = String((state.options && state.options.onConflict) || 'id').split(',').map(key => key.trim());
      const found = rows.find(row => keys.every(key => row[key] === state.payload[key]));
      let row = found;
      if (found) Object.assign(found, state.payload);
      else {
        row = { id: state.payload.id || ('id-' + (seq++)), ...state.payload };
        rows.push(row);
      }
      return Promise.resolve({ data: clone(row), error: null });
    }
    return api;
  }
  return {
    from,
    auth: { getSession: async () => ({ data: { session: { user: { id: userId } } }, error: null }) },
    tables
  };
}

function seed() {
  return {
    macro_targets: [{ id: 't1', user_id: USER, effective_date: '2026-12-01', calories: 2000, protein: 180, carbs: 200, fat: 70 }],
    foods: [{ id: 'f1', user_id: USER, name: 'Oats', brand: '', serving_label: '1 serving', calories: 150, protein: 5, carbs: 27, fat: 3 }],
    meal_entries: [{ id: 'm1', user_id: USER, eaten_on: '2026-12-02', meal_slot: 'Breakfast', food_id: 'f1', name: 'Oats', brand: '', servings: 2, calories: 300, protein: 10, carbs: 54, fat: 6 }],
    daily_logs: [],
    splits: [
      { id: 's1', user_id: USER, mode: 'semester', name: 'Semester', banner: '', is_active: true, archived_at: null },
      { id: 's2', user_id: USER, mode: 'break', name: 'Break', banner: '', is_active: false, archived_at: null }
    ],
    split_days: [
      { id: 'd1', user_id: USER, split_id: 's1', weekday: 3, sort_order: 3, title: 'Push' },
      { id: 'd2', user_id: USER, split_id: 's2', weekday: 3, sort_order: 3, title: 'Break push' }
    ],
    exercises: [
      { id: 'e1', user_id: USER, split_day_id: 'd1', name: 'Bench', sets_label: '4x8', sets: 4, reps: '8', rest: '2 min', notes: '', number_label: '1', sort_order: 0 },
      { id: 'e2', user_id: USER, split_day_id: 'd1', name: 'Fly', sets_label: '3x12', sets: 3, reps: '12', rest: '60s', notes: '', number_label: '2', sort_order: 1 },
      { id: 'e3', user_id: USER, split_day_id: 'd2', name: 'Travel press', sets_label: '3x8', sets: 3, reps: '8', rest: '90s', notes: '', number_label: '1', sort_order: 0 }
    ],
    workout_logs: [],
    exercise_logs: [],
    extra_blocks: [
      { id: 'b1', user_id: USER, title: 'Abs circuit', kind: 'checks', sort_order: 0, section_banner: '' },
      { id: 'b2', user_id: USER, title: 'Pushup finisher', kind: 'checks', sort_order: 1, section_banner: '' }
    ],
    extra_items: [
      { id: 'i1', user_id: USER, block_id: 'b1', name: 'Plank', meta: '45s', note: '', sort_order: 0 },
      { id: 'i2', user_id: USER, block_id: 'b2', name: 'Diamond pushup', meta: '12 reps', note: '', sort_order: 0 }
    ],
    extra_checks: [
      { id: 'c1', user_id: USER, item_id: 'i1', weekday: 1, done: false },
      { id: 'c2', user_id: USER, item_id: 'i1', weekday: 3, done: true },
      { id: 'c3', user_id: USER, item_id: 'i2', weekday: 2, done: false },
      { id: 'c4', user_id: USER, item_id: 'i2', weekday: 5, done: false }
    ]
  };
}

function repoFor(dayBox) {
  const supabase = createMemorySupabase(seed());
  const repo = createRepository(supabase, { today: () => dayBox.day });
  return { supabase, repo };
}

test('a new goal applies from its date and leaves the older goal in place', async () => {
  const dayBox = { day: '2026-12-02' };
  const { supabase, repo } = repoFor(dayBox);
  const today = await repo.mutate({ op: 'saveGoals', calories: 1800, protein: 175, carbs: 180, fat: 60 });
  assert.equal(today.goals.calories, 1800);
  assert.equal(today.goals.protein, 175);
  assert.equal(today.goals.asOf, '2026-12-02');
  await repo.mutate({ op: 'saveGoals', date: '2026-12-02', calories: 1800, protein: 175, carbs: 190, fat: 55 });
  assert.equal(supabase.tables.macro_targets.length, 2);
  dayBox.day = '2026-12-01';
  const earlier = await repo.dashboard();
  assert.equal(earlier.goals.calories, 2000);
  assert.equal(earlier.goals.protein, 180);
});

test('meals and foods can be added, edited, and deleted', async () => {
  const { supabase, repo } = repoFor({ day: '2026-12-02' });
  const added = await repo.mutate({
    op: 'saveMeal',
    date: '2026-12-02',
    meal: 'Lunch',
    name: 'Chicken bowl',
    brand: 'Home',
    servings: 1,
    calories: 610,
    protein: 48,
    carbs: 72,
    fat: 12,
    clientMutationId: 'mut-1'
  });
  assert.equal(added.food.filter(row => row.item === 'Chicken bowl').length, 1);
  await repo.mutate({
    op: 'saveMeal',
    date: '2026-12-02',
    meal: 'Lunch',
    name: 'Chicken bowl',
    servings: 1,
    calories: 620,
    protein: 48,
    carbs: 72,
    fat: 12,
    clientMutationId: 'mut-1'
  });
  assert.equal(supabase.tables.meal_entries.filter(row => row.name === 'Chicken bowl').length, 1);
  assert.equal(supabase.tables.meal_entries.find(row => row.name === 'Chicken bowl').calories, 620);
  const edited = await repo.mutate({
    op: 'saveMeal',
    id: 'm1',
    date: '2026-12-02',
    meal: 'Breakfast',
    name: 'Oats',
    servings: 2,
    calories: 280,
    protein: 10,
    carbs: 50,
    fat: 6
  });
  assert.equal(edited.food.find(row => row.id === 'm1').cal, 280);
  const removed = await repo.mutate({ op: 'deleteMeal', id: 'm1' });
  assert.equal(removed.food.some(row => row.id === 'm1'), false);

  const savedFood = await repo.mutate({ op: 'saveFood', name: 'Banana', calories: 105, protein: 1, carbs: 27, fat: 0 });
  assert.equal(savedFood.library.some(food => food.name === 'Banana'), true);
  await repo.mutate({ op: 'saveFood', id: 'f1', name: 'Steel oats', calories: 150, protein: 6, carbs: 27, fat: 3 });
  assert.equal(supabase.tables.foods.find(food => food.id === 'f1').name, 'Steel oats');
  const afterDelete = await repo.mutate({ op: 'deleteFood', id: 'f1' });
  assert.equal(afterDelete.library.some(food => food.id === 'f1'), false);
  assert.equal(supabase.tables.foods.some(food => food.id === 'f1'), true);
  assert.ok(supabase.tables.foods.find(food => food.id === 'f1').archived_at);
});

test('logging an outside food saves one copy and a second log reuses it', async () => {
  const { supabase, repo } = repoFor({ day: '2026-12-02' });
  const first = await repo.mutate({
    op: 'logFood',
    date: '2026-12-02',
    meal: 'Breakfast',
    name: 'Oikos Pro Shake',
    brand: 'Oikos',
    serving: '1 bottle',
    grams: 207,
    servings: 1,
    calories: 140,
    protein: 25,
    carbs: 5,
    fat: 2,
    source: 'usda',
    sourceId: 'fdc-1',
    verified: false,
    clientMutationId: 'log-1'
  });
  assert.equal(first.food.filter(row => row.item === 'Oikos Pro Shake').length, 1);
  assert.equal(first.library.filter(row => row.sourceId === 'fdc-1').length, 1);
  const copyId = first.library.find(row => row.sourceId === 'fdc-1').id;
  const second = await repo.mutate({
    op: 'logFood',
    date: '2026-12-02',
    meal: 'Snack',
    name: 'Oikos Pro Shake',
    brand: 'Oikos',
    serving: '1 bottle',
    servings: 2,
    calories: 140,
    protein: 25,
    carbs: 5,
    fat: 2,
    source: 'usda',
    sourceId: 'fdc-1',
    clientMutationId: 'log-2'
  });
  assert.equal(supabase.tables.foods.filter(row => row.source_id === 'fdc-1').length, 1);
  const logged = second.food.find(row => row.meal === 'Snack' && row.item === 'Oikos Pro Shake');
  assert.equal(logged.cal, 280);
  assert.equal(logged.foodId, copyId);
  assert.equal(logged.servings, 2);
});

test('split days and exercises edit, reorder, and show up on the payload', async () => {
  const { repo } = repoFor({ day: '2026-12-02' });
  const renamed = await repo.mutate({ op: 'saveDay', mode: 'semester', day: 'Wed', title: 'Heavy push' });
  assert.equal(renamed.plans.semester.rows[0].focus, 'Heavy push');
  const breakDay = await repo.mutate({ op: 'saveDay', mode: 'break', day: 'Wed', title: 'Travel push' });
  assert.equal(breakDay.plans.break.rows[0].focus, 'Travel push');
  assert.equal(breakDay.plans.semester.rows[0].focus, 'Heavy push');

  const added = await repo.mutate({
    op: 'saveExercise',
    mode: 'semester',
    day: 'Wed',
    name: 'Dip',
    sets: '3x10',
    rest: '90s',
    notes: 'Chest up'
  });
  const dip = added.plans.semester.rows.find(row => row.name === 'Dip');
  assert.equal(dip.sets, '3x10');
  assert.equal(dip.rest, '90s');
  assert.equal(dip.notes, 'Chest up');
  const edited = await repo.mutate({
    op: 'saveExercise',
    id: 'e1',
    mode: 'semester',
    day: 'Wed',
    name: 'Bench press',
    sets: '4x6-8',
    rest: '3 min',
    notes: 'Pause'
  });
  const bench = edited.plans.semester.rows.find(row => row.id === 'e1');
  assert.equal(bench.name, 'Bench press');
  assert.equal(bench.sets, '4x6-8');
  assert.equal(bench.rest, '3 min');
  const order = edited.plans.semester.rows.map(row => row.id);
  const swapped = await repo.mutate({ op: 'reorderExercises', ids: [order[1], order[0], order[2]] });
  assert.deepEqual(swapped.plans.semester.rows.map(row => row.id), [order[1], order[0], order[2]]);
  assert.deepEqual(swapped.plans.semester.rows.map(row => row.n), ['1', '2', '3']);
  const removed = await repo.mutate({ op: 'deleteExercise', id: 'e2' });
  assert.equal(removed.plans.semester.rows.some(row => row.id === 'e2'), false);
});

test('cardio is its own block and only on the days that were set', async () => {
  const { supabase, repo } = repoFor({ day: '2026-12-02' });
  const saved = await repo.mutate({
    op: 'saveExtra',
    section: 'cardio',
    name: 'Easy bike',
    meta: '20 min',
    note: 'Easy pace',
    days: ['Tue', 'Thu']
  });
  const cardio = saved.extras.blocks.find(block => block.title === 'Cardio');
  assert.ok(cardio);
  assert.deepEqual(cardio.columns, ['Tue', 'Thu']);
  assert.equal(cardio.items[0].name, 'Easy bike');
  assert.equal(saved.extras.blocks.some(block => block.title === 'Abs circuit'), true);
  const abs = await repo.mutate({
    op: 'saveExtra',
    section: 'abs',
    name: 'Hanging leg raise',
    meta: '10',
    days: ['Mon', 'Wed']
  });
  assert.equal(abs.extras.blocks.filter(block => block.title === 'Abs circuit').length, 1);
  assert.equal(abs.extras.blocks.find(block => block.title === 'Abs circuit').items.length, 2);
  const pushups = supabase.tables.extra_items.find(item => item.name === 'Diamond pushup');
  const moved = await repo.mutate({
    op: 'saveExtra',
    id: pushups.id,
    section: 'extra',
    name: 'Diamond pushup',
    meta: '15 reps',
    days: ['Tue', 'Fri']
  });
  const finisher = moved.extras.blocks.find(block => block.title === 'Pushup finisher');
  assert.equal(finisher.items[0].meta, '15 reps');
  assert.deepEqual(finisher.columns, ['Tue', 'Fri']);
  const bike = moved.extras.blocks.find(block => block.title === 'Cardio').items[0];
  await repo.mutate({ op: 'reorderExtras', ids: [bike.id, bike.id] });
  const gone = await repo.mutate({ op: 'deleteExtra', id: bike.id });
  assert.equal(gone.extras.blocks.some(block => block.title === 'Cardio' && block.items.length), false);
});

test('bad edits are rejected', async () => {
  const { repo } = repoFor({ day: '2026-12-02' });
  await assert.rejects(() => repo.mutate({ op: 'saveMeal', date: '2026-12-02', meal: 'Lunch', name: '  ', calories: 1 }), /Name is required/);
  await assert.rejects(() => repo.mutate({ op: 'saveGoals', calories: 50000, protein: 1, carbs: 1, fat: 1 }), /Calories is out of range/);
  await assert.rejects(() => repo.mutate({ op: 'nope' }), /unknown action/);
});
