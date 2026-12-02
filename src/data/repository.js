// Repository calls mirror the Apps Script actions the phone already uses:
//   (no action)     dashboard: goals, food, daily
//   action=add      log weight (replace) or add water for a date
//   action=split    semester / break plans plus extras
//   action=splitDone  check an exercise or an extra
// Reminders, foods, and meals are here for the later sign-in and AI connector.
// They are not on the sheet screen yet.

import {
  localToday,
  nextDaily,
  parseAction,
  parseSyntheticRow,
  toDashboard,
  toSplitPayload,
  weekdayNumber
} from './mapSheet.js';

async function selectAll(makeQuery) {
  const pageSize = 1000;
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await makeQuery().range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return rows;
}

function throwIf(error) {
  if (error) throw new Error(error.message);
}

export function createRepository(supabase, { today = localToday } = {}) {
  async function requireUser() {
    const { data, error } = await supabase.auth.getSession();
    throwIf(error);
    const user = data && data.session && data.session.user;
    if (!user) throw new Error('Sign in required');
    return user;
  }

  async function dashboard() {
    const day = today();
    const [targets, meals, daily] = await Promise.all([
      selectAll(() => supabase.from('macro_targets').select('effective_date, calories, protein, carbs, fat').order('effective_date', { ascending: true })),
      selectAll(() => supabase.from('meal_entries').select('eaten_on, meal_slot, name, brand, servings, calories, protein, carbs, fat').order('eaten_on', { ascending: true })),
      selectAll(() => supabase.from('daily_logs').select('log_date, weight_lb, water_l').order('log_date', { ascending: true }))
    ]);
    return toDashboard({ targets, meals, daily }, day);
  }

  async function add(action) {
    const user = await requireUser();
    const date = action.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('bad date');
    const { data: existing, error: readError } = await supabase
      .from('daily_logs')
      .select('weight_lb, water_l')
      .eq('log_date', date)
      .maybeSingle();
    throwIf(readError);
    const next = nextDaily(existing, action.field, action.value);
    const { error } = await supabase.from('daily_logs').upsert({
      user_id: user.id,
      log_date: date,
      weight_lb: next.weight_lb,
      water_l: next.water_l
    }, { onConflict: 'user_id,log_date' });
    throwIf(error);
    return dashboard();
  }

  async function split() {
    const [splits, days, exercises, workouts, logs, blocks, items, checks] = await Promise.all([
      selectAll(() => supabase.from('splits').select('id, mode, banner, name, is_active').order('mode')),
      selectAll(() => supabase.from('split_days').select('id, split_id, weekday, sort_order, title, legacy_key').order('sort_order')),
      selectAll(() => supabase.from('exercises').select('id, split_day_id, name, sets_label, rest, notes, number_label, sort_order').order('sort_order')),
      selectAll(() => supabase.from('workout_logs').select('id, workout_date').order('workout_date')),
      selectAll(() => supabase.from('exercise_logs').select('exercise_id, completed, updated_at, workout_log_id').order('updated_at')),
      selectAll(() => supabase.from('extra_blocks').select('id, title, kind, sort_order, section_banner, legacy_key').order('sort_order')),
      selectAll(() => supabase.from('extra_items').select('id, block_id, name, meta, note, sort_order, legacy_key').order('sort_order')),
      selectAll(() => supabase.from('extra_checks').select('item_id, weekday, done'))
    ]);
    const workoutDate = new Map(workouts.map(row => [row.id, row.workout_date]));
    const exerciseLogs = logs.map(row => ({
      exercise_id: row.exercise_id,
      completed: row.completed,
      updated_at: row.updated_at,
      workout_date: workoutDate.get(row.workout_log_id) || ''
    }));
    return toSplitPayload({
      splits,
      splitDays: days,
      exercises,
      exerciseLogs,
      extraBlocks: blocks,
      extraItems: items,
      extraChecks: checks
    });
  }

  async function setExerciseDone(action, completed) {
    const user = await requireUser();
    const mode = action.sheet === 'Break Split' ? 'break' : 'semester';
    const { group: weekday, index: sortOrder } = parseSyntheticRow(action.row);
    if (!weekday) throw new Error('bad row');
    const { data: split, error: splitError } = await supabase
      .from('splits').select('id').eq('mode', mode).maybeSingle();
    throwIf(splitError);
    if (!split) throw new Error('unknown sheet');
    const { data: day, error: dayError } = await supabase
      .from('split_days').select('id').eq('split_id', split.id).eq('weekday', weekday).maybeSingle();
    throwIf(dayError);
    if (!day) throw new Error('That row changed in the sheet. Refresh and try again.');
    const { data: exercise, error: exerciseError } = await supabase
      .from('exercises').select('id, name').eq('split_day_id', day.id).eq('sort_order', sortOrder).maybeSingle();
    throwIf(exerciseError);
    if (!exercise) throw new Error('That row changed in the sheet. Refresh and try again.');
    if (action.expect && exercise.name !== action.expect) {
      throw new Error('That row changed in the sheet. Refresh and try again.');
    }
    const dayKey = today();
    const { data: workout, error: workoutError } = await supabase.from('workout_logs').upsert({
      user_id: user.id,
      split_id: split.id,
      workout_date: dayKey,
      note: ''
    }, { onConflict: 'user_id,split_id,workout_date' }).select('id').single();
    throwIf(workoutError);
    const { error: logError } = await supabase.from('exercise_logs').upsert({
      user_id: user.id,
      workout_log_id: workout.id,
      exercise_id: exercise.id,
      completed
    }, { onConflict: 'workout_log_id,exercise_id' });
    throwIf(logError);
  }

  async function setExtraDone(action, completed) {
    const user = await requireUser();
    const { group: blockOrder, index: itemOrder } = parseSyntheticRow(action.row);
    const weekday = weekdayNumber(action.col);
    if (blockOrder == null || !weekday) throw new Error('bad row');
    const { data: blocks, error: blockError } = await supabase
      .from('extra_blocks').select('id, sort_order').eq('sort_order', blockOrder);
    throwIf(blockError);
    const block = (blocks || [])[0];
    if (!block) throw new Error('That row changed in the sheet. Refresh and try again.');
    const { data: item, error: itemError } = await supabase
      .from('extra_items').select('id, name').eq('block_id', block.id).eq('sort_order', itemOrder).maybeSingle();
    throwIf(itemError);
    if (!item) throw new Error('That row changed in the sheet. Refresh and try again.');
    if (action.expect && item.name !== action.expect) {
      throw new Error('That row changed in the sheet. Refresh and try again.');
    }
    const { error } = await supabase.from('extra_checks').upsert({
      user_id: user.id,
      item_id: item.id,
      weekday,
      done: completed
    }, { onConflict: 'item_id,weekday' });
    throwIf(error);
  }

  async function splitDone(action) {
    const completed = action.done === '1' || action.done === 'true';
    if (action.sheet === 'Abs & Extras') await setExtraDone(action, completed);
    else if (action.sheet === 'Semester Split' || action.sheet === 'Break Split') await setExerciseDone(action, completed);
    else throw new Error('unknown sheet');
    return split();
  }

  async function listReminders() {
    return selectAll(() => supabase.from('reminders').select('id, label, remind_time, enabled').order('remind_time'));
  }

  async function saveReminder({ id, label, remindTime, enabled }) {
    const user = await requireUser();
    const row = {
      user_id: user.id,
      label: label || 'Reminder',
      remind_time: remindTime,
      enabled: enabled !== false
    };
    if (id) row.id = id;
    const { data, error } = await supabase.from('reminders').upsert(row).select('id, label, remind_time, enabled').single();
    throwIf(error);
    return data;
  }

  async function logMeal(entry) {
    const user = await requireUser();
    const source = entry.source === 'ai' || entry.source === 'import' ? entry.source : 'app';
    const { data, error } = await supabase.from('meal_entries').insert({
      user_id: user.id,
      eaten_on: entry.date,
      meal_slot: entry.meal || 'Other',
      food_id: entry.foodId || null,
      name: entry.name,
      brand: entry.brand || '',
      servings: entry.servings || 1,
      calories: entry.calories || 0,
      protein: entry.protein || 0,
      carbs: entry.carbs || 0,
      fat: entry.fat || 0,
      source
    }).select('id').single();
    throwIf(error);
    return data;
  }

  async function handle(extra) {
    const action = parseAction(extra);
    if (!action.action) return dashboard();
    if (action.action === 'add') return add(action);
    if (action.action === 'split') return split();
    if (action.action === 'splitDone') return splitDone(action);
    throw new Error('unknown action');
  }

  return { handle, dashboard, add, split, splitDone, listReminders, saveReminder, logMeal };
}
