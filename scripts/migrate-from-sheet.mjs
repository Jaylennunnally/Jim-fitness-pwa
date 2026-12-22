#!/usr/bin/env node
// Copy one person's Google Sheet into Supabase.
// Dry-run is the default: it prints counts and writes nothing.
//
//   node scripts/migrate-from-sheet.mjs
//   node scripts/migrate-from-sheet.mjs --commit
//
// Reads JIM_SHEET_URL and JIM_SHEET_KEY (the same /exec link and token the phone uses).
// If those are empty, pass --csv ./folder of tab exports, or --fixture for a JSON file.
// --commit also needs SUPABASE_URL, SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY),
// and JIM_USER_ID. The secret key stays in the environment. It is never printed.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { basename, resolve } from 'node:path';
import { createSupabaseClient } from '../src/data/supabaseClient.js';
import { scrub } from '../src/data/keys.js';
import {
  applyCatchUpWindow,
  assertCommittable,
  assertWritten,
  countPlan,
  csvFilesToApi,
  fileKey,
  filterPlanByDate,
  importDiff,
  isNewerImport,
  mapApi,
  parseCsv
} from '../src/data/mapSheet.js';

const KEEP_EMPTY = new Set(['semester split', 'break split', 'abs and extras', 'abs extras']);

function loadDotEnv(file = '.env') {
  if (!existsSync(file)) return;
  const text = readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] == null || process.env[key] === '') process.env[key] = value;
  }
}

export function parseArgs(argv) {
  const args = { commit: false, fixture: '', csv: '', userId: '', date: '', from: '', to: '', foodLogThrough: 0, prune: false, force: false, allowWarnings: false, rollback: '' };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--commit') args.commit = true;
    else if (token === '--dry-run') args.commit = false;
    else if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--fixture') args.fixture = argv[++i] || '';
    else if (token === '--csv') args.csv = argv[++i] || '';
    else if (token === '--user-id') args.userId = argv[++i] || '';
    else if (token === '--date') args.date = argv[++i] || '';
    else if (token === '--from') args.from = argv[++i] || '';
    else if (token === '--to') args.to = argv[++i] || '';
    else if (token === '--food-log-through') args.foodLogThrough = Number(argv[++i] || 0);
    else if (token === '--prune') args.prune = true;
    else if (token === '--force') args.force = true;
    else if (token === '--allow-warnings') args.allowWarnings = true;
    else if (token === '--rollback') args.rollback = argv[++i] || '';
    else throw Object.assign(new Error('Unknown argument: ' + token), { exitCode: 1 });
  }
  return args;
}

function helpText() {
  return [
    'Import the JIM sheet into Supabase. Dry-run unless you pass --commit.',
    '',
    '  node scripts/migrate-from-sheet.mjs [--fixture file] [--csv dir] [--date YYYY-MM-DD]',
    '  node scripts/migrate-from-sheet.mjs --from 2026-12-05 --to 2026-12-22 --food-log-through 131',
    '  node scripts/migrate-from-sheet.mjs --commit --user-id <auth user uuid>',
    '  node scripts/migrate-from-sheet.mjs --rollback <batch-id>',
    '',
    'Commit writes nothing when the source has warnings, or when meals, foods, or goals are missing.',
    '--prune is the only way a re-import removes sheet rows. It still keeps rows you edited in Supabase.',
    '--force is required when this account already has rows that did not come from an import.',
    '--date stores the sheet checkboxes on that day. Without it, checks are not copied.',
    '--from / --to keep meals and daily logs in that date window. Meal ids stay the sheet positions.',
    '--food-log-through N keeps Food Log spreadsheet rows through N (row 1 is the header).',
    '',
    'Environment (put them in .env, which is not committed):',
    '  JIM_SHEET_URL                 Apps Script /exec link',
    '  JIM_SHEET_KEY                 token from setupToken',
    '  SUPABASE_URL                  https://YOUR_PROJECT.supabase.co',
    '  SUPABASE_SECRET_KEY           secret or service_role key (commit only)',
    '  SUPABASE_SERVICE_ROLE_KEY     same job as SUPABASE_SECRET_KEY',
    '  JIM_USER_ID                   Authentication → Users → UID',
    '  JIM_CSV_DIR                   folder of CSV tab exports, if you have no /exec link',
    '',
    'The script prints counts only. It does not print keys or the /exec link.'
  ].join('\n');
}

function maskUrl(url) {
  const match = /\/s\/([^/]+)\/exec/.exec(url || '');
  if (!match) return 'the sheet link';
  const id = match[1];
  return '…/s/' + id.slice(0, 4) + '…' + id.slice(-4) + '/exec';
}

async function readJson(url, fetchImpl) {
  const response = await fetchImpl(url, { redirect: 'follow' });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(String(text).replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Sheet did not return JSON (HTTP ' + response.status + ') from ' + maskUrl(url));
  }
  if (body && body.ok === false) throw new Error(body.error || 'sheet error');
  if (body && body.ok === true && Object.prototype.hasOwnProperty.call(body, 'data')) return body.data;
  if (body && (body.food || body.goals || body.plans || body.daily)) return body;
  throw new Error('Sheet did not return the JIM JSON shape');
}

export async function fetchSheetApi(sheetUrl, key, fetchImpl = globalThis.fetch) {
  const base = new URL(sheetUrl);
  const call = async action => {
    const url = new URL(base);
    url.searchParams.set('api', '1');
    url.searchParams.set('key', key);
    if (action) url.searchParams.set('action', action);
    return readJson(url, fetchImpl);
  };
  const dashboard = await call('');
  const warnings = [];
  let split = { plans: {}, extras: { banner: '', blocks: [] } };
  try {
    split = await call('split');
  } catch (err) {
    warnings.push('Split was not imported: ' + err.message);
  }
  return { dashboard, split, warnings };
}

export function readCsvDir(dir) {
  const folder = resolve(dir);
  if (!existsSync(folder)) throw Object.assign(new Error('CSV folder not found'), { exitCode: 1 });
  const files = {};
  for (const name of readdirSync(folder)) {
    if (!name.toLowerCase().endsWith('.csv')) continue;
    const text = readFileSync(resolve(folder, name), 'utf8');
    const key = fileKey(name);
    files[basename(name)] = parseCsv(text, { keepEmpty: KEEP_EMPTY.has(key) });
  }
  if (!Object.keys(files).length) throw Object.assign(new Error('No CSV files in that folder'), { exitCode: 1 });
  return files;
}

function assertUuid(id) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '')) {
    throw Object.assign(new Error('JIM_USER_ID should be the user UID from Supabase Authentication → Users.'), { exitCode: 1 });
  }
}

function assertDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) {
    throw Object.assign(new Error('Dates should be YYYY-MM-DD'), { exitCode: 1 });
  }
}

async function selectLegacy(client, table, userId) {
  const pageSize = 1000;
    const columns = table === 'daily_logs'
      ? 'id, legacy_key, log_date, updated_at, last_imported_at'
      : 'id, legacy_key, updated_at, last_imported_at';
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client
      .from(table)
      .select(columns)
      .eq('user_id', userId)
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(table + ': ' + error.message);
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return rows;
}

function cleanRow(row) {
  const copy = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === undefined) continue;
    if (key.endsWith('_legacy_key')) continue;
    copy[key] = value;
  }
  return copy;
}

async function upsertAll(client, table, rows) {
  const size = 200;
  for (let i = 0; i < rows.length; i += size) {
    const slice = rows.slice(i, i + size);
    if (!slice.length) continue;
    const { error } = await client.from(table).upsert(slice, { onConflict: 'id' });
    if (error) throw new Error(table + ': ' + error.message);
  }
}

async function deleteStale(client, table, userId, keepIds) {
  const existing = await selectLegacy(client, table, userId);
  const stale = existing
    .filter(row => row.legacy_key && !keepIds.has(row.id) && !isNewerImport(row))
    .map(row => row.id);
  const size = 200;
  for (let i = 0; i < stale.length; i += size) {
    const slice = stale.slice(i, i + size);
    const { error } = await client.from(table).delete().in('id', slice);
    if (error) throw new Error(table + ' cleanup: ' + error.message);
  }
}

function friendlyFk(message) {
  if (/foreign key|users|profiles/i.test(message)) {
    return 'No Supabase auth user with that id. Open Authentication → Users, add the user, and copy that UID into JIM_USER_ID.';
  }
  return message;
}

function remember(rows, existing, userId, options = {}) {
  const keep = new Set();
  const out = [];
  const idByKey = new Map();
  for (const row of rows) {
    const found = existing.find(item => item.legacy_key && item.legacy_key === row.legacy_key)
      || (options.alt ? existing.find(item => options.alt(item, row)) : null);
    const id = found ? found.id : crypto.randomUUID();
    keep.add(id);
    idByKey.set(row.legacy_key, id);
    if (found && isNewerImport(found)) continue;
    const linked = options.link ? options.link(row) : {};
    for (const key of options.required || []) {
      if (!linked[key]) throw new Error('Could not link ' + key + ' for ' + row.legacy_key);
    }
    out.push(cleanRow({ ...row, ...linked, id, user_id: userId }));
  }
  return { rows: out, keep, idByKey };
}

export async function writePlan(client, plan, userId, { prune = false } = {}) {
  const { error: profileError } = await client.from('profiles').upsert({ id: userId }, { onConflict: 'id' });
  if (profileError) throw new Error(friendlyFk(profileError.message));

  const names = [
    'macro_targets', 'foods', 'splits', 'extra_blocks', 'daily_logs', 'meal_entries',
    'split_days', 'extra_items', 'exercises', 'extra_checks', 'workout_logs', 'exercise_logs'
  ];
  const existing = {};
  for (const name of names) existing[name] = await selectLegacy(client, name, userId);

  const macro = remember(plan.macroTargets, existing.macro_targets, userId);
  const foods = remember(plan.foods, existing.foods, userId);
  const splits = remember(plan.splits, existing.splits, userId);
  const blocks = remember(plan.extraBlocks, existing.extra_blocks, userId);
  const daily = remember(plan.dailyLogs, existing.daily_logs, userId, {
    alt: (item, row) => item.log_date === row.log_date
  });
  const meals = remember(plan.mealEntries, existing.meal_entries, userId, {
    link: row => ({ food_id: foods.idByKey.get(row.food_legacy_key) || null })
  });
  const days = remember(plan.splitDays, existing.split_days, userId, {
    link: row => ({ split_id: splits.idByKey.get(row.split_legacy_key) }),
    required: ['split_id']
  });
  const items = remember(plan.extraItems, existing.extra_items, userId, {
    link: row => ({ block_id: blocks.idByKey.get(row.block_legacy_key) }),
    required: ['block_id']
  });
  const exercises = remember(plan.exercises, existing.exercises, userId, {
    link: row => ({ split_day_id: days.idByKey.get(row.split_day_legacy_key) }),
    required: ['split_day_id']
  });
  const checks = remember(plan.extraChecks, existing.extra_checks, userId, {
    link: row => ({ item_id: items.idByKey.get(row.item_legacy_key) }),
    required: ['item_id']
  });
  const workouts = remember(plan.workoutLogs, existing.workout_logs, userId, {
    link: row => ({ split_id: splits.idByKey.get(row.split_legacy_key) }),
    required: ['split_id']
  });
  const logs = remember(plan.exerciseLogs, existing.exercise_logs, userId, {
    link: row => ({
      workout_log_id: workouts.idByKey.get(row.workout_legacy_key),
      exercise_id: exercises.idByKey.get(row.exercise_legacy_key)
    }),
    required: ['workout_log_id', 'exercise_id']
  });

  const written = [
    ['macro_targets', macro],
    ['foods', foods],
    ['splits', splits],
    ['extra_blocks', blocks],
    ['daily_logs', daily],
    ['meal_entries', meals],
    ['split_days', days],
    ['extra_items', items],
    ['exercises', exercises],
    ['workout_logs', workouts],
    ['exercise_logs', logs],
    ['extra_checks', checks]
  ];
  for (const [table, batch] of written) await upsertAll(client, table, batch.rows);

  if (!prune) return;
  const staleOrder = [
    'exercise_logs', 'extra_checks', 'workout_logs', 'exercises', 'extra_items',
    'split_days', 'meal_entries', 'foods', 'daily_logs', 'macro_targets', 'extra_blocks', 'splits'
  ];
  const keepByTable = Object.fromEntries(written.map(([table, batch]) => [table, batch.keep]));
  for (const table of staleOrder) await deleteStale(client, table, userId, keepByTable[table]);
}

function sourceLabel(kind) {
  if (kind === 'sheet') return 'sheet-api';
  if (kind === 'csv') return 'csv';
  return 'fixture';
}

async function loadBundle(args, env) {
  if (args.fixture) {
    const bundle = JSON.parse(readFileSync(args.fixture, 'utf8'));
    return { bundle, source: 'fixture', warnings: bundle.warnings || [] };
  }
  const csvDir = args.csv || env.JIM_CSV_DIR;
  const sheetUrl = env.JIM_SHEET_URL;
  const sheetKey = env.JIM_SHEET_KEY;
  if (sheetUrl && sheetKey) {
    if (!/^https:\/\/script\.google\.com\/.+\/exec\/?$/.test(sheetUrl)) {
      throw Object.assign(new Error('JIM_SHEET_URL should be an https://script.google.com/…/exec link.'), { exitCode: 1 });
    }
    const bundle = await fetchSheetApi(sheetUrl, sheetKey);
    return { bundle, source: 'sheet', warnings: bundle.warnings || [] };
  }
  if (csvDir) {
    const files = readCsvDir(csvDir);
    const bundle = csvFilesToApi(files);
    return { bundle, source: 'csv', warnings: bundle.warnings || [] };
  }
  throw Object.assign(new Error('Nothing to read. Set JIM_SHEET_URL and JIM_SHEET_KEY, or pass --csv, or pass --fixture.\n\n' + helpText()), { exitCode: 1 });
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  loadDotEnv();
  const args = parseArgs(argv);
  if (args.help) {
    console.log(helpText());
    return { exitCode: 0 };
  }
  const explicitDate = args.date || env.JIM_IMPORT_DATE || '';
  if (explicitDate) assertDate(explicitDate);
  if (args.from) assertDate(args.from);
  if (args.to) assertDate(args.to);
  if (args.foodLogThrough && (!Number.isInteger(args.foodLogThrough) || args.foodLogThrough < 2)) {
    throw Object.assign(new Error('--food-log-through should be a spreadsheet row number, such as 131'), { exitCode: 1 });
  }
  const userId = args.userId || env.JIM_USER_ID || '';
  const realUser = userId && userId !== '00000000-0000-0000-0000-000000000000' ? userId : '';
  const secret = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (args.rollback || args.commit) {
    if (!realUser) throw Object.assign(new Error('Pass JIM_USER_ID (Authentication → Users → UID) before writing.'), { exitCode: 1 });
    assertUuid(realUser);
    if (!env.SUPABASE_URL) throw Object.assign(new Error('Set SUPABASE_URL in .env before writing.'), { exitCode: 1 });
    if (!secret) throw Object.assign(new Error('Set SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) in .env before writing.'), { exitCode: 1 });
  }
  if (args.rollback) {
    const client = createSupabaseClient(env.SUPABASE_URL, secret, { role: 'secret' });
    const { data, error } = await client.rpc('rollback_import', { p_batch: args.rollback });
    if (error) throw Object.assign(new Error(scrub(error.message, [secret, env.JIM_SHEET_KEY])), { exitCode: 2 });
    console.log(JSON.stringify({ rolledBack: args.rollback, result: data }, null, 2));
    return { rolledBack: args.rollback, result: data };
  }
  let loaded;
  try {
    loaded = await loadBundle(args, env);
  } catch (err) {
    if (args.commit) {
      throw Object.assign(new Error('Commit aborted. The source could not be read. Nothing was written. ' + err.message), { exitCode: 1 });
    }
    throw err;
  }
  const windowed = applyCatchUpWindow(loaded.bundle, {
    from: args.from,
    to: args.to,
    foodLogThrough: args.foodLogThrough
  });
  let plan = mapApi(windowed, explicitDate ? { onDate: explicitDate } : {});
  plan = filterPlanByDate(plan, { from: args.from, to: args.to });
  plan.warnings = [...(loaded.warnings || []), ...(plan.warnings || [])];
  plan.source = sourceLabel(loaded.source);
  const summary = {
    dryRun: !args.commit,
    source: plan.source,
    date: explicitDate || null,
    from: args.from || null,
    to: args.to || null,
    foodLogThrough: args.foodLogThrough || null,
    userId: realUser || null,
    counts: countPlan(plan),
    duplicates: plan.duplicates,
    notes: plan.notes,
    warnings: plan.warnings
  };
  if (args.commit) assertCommittable(plan, { allowWarnings: args.allowWarnings });
  if (!args.commit && env.SUPABASE_URL && secret && realUser) {
    try {
      const client = createSupabaseClient(env.SUPABASE_URL, secret, { role: 'secret' });
      const existing = {};
      for (const table of ['macro_targets', 'foods', 'meal_entries', 'daily_logs', 'splits', 'split_days', 'exercises', 'workout_logs', 'exercise_logs', 'extra_blocks', 'extra_items', 'extra_checks']) {
        existing[table] = await selectLegacy(client, table, realUser);
      }
      summary.diff = importDiff(existing, plan, { prune: args.prune });
    } catch (err) {
      summary.diffError = 'Could not compare with Supabase. The dry run still did not write. ' + scrub(err.message, [secret, env.JIM_SHEET_KEY]);
    }
  }
  if (!args.commit) {
    summary.next = 'Looks right? Run the same command with --commit. That writes. This one did not.';
    console.log(JSON.stringify(summary, null, 2));
    return summary;
  }
  const client = createSupabaseClient(env.SUPABASE_URL, secret, { role: 'secret' });
  const { data, error } = await client.rpc('apply_import', {
    p_user: realUser,
    p_plan: plan,
    p_prune: args.prune,
    p_force: args.force
  });
  if (error) throw Object.assign(new Error(scrub(error.message, [secret, env.JIM_SHEET_KEY, env.SUPABASE_URL])), { exitCode: 2 });
  try {
    assertWritten(plan, data);
  } catch (err) {
    throw Object.assign(new Error(err.message), { exitCode: 2 });
  }
  summary.dryRun = false;
  summary.wrote = true;
  summary.result = data;
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  main().then(result => {
    if (result && result.exitCode) process.exit(result.exitCode);
  }).catch(err => {
    const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    console.error(scrub(err && err.message ? err.message : err, [secret, process.env.JIM_SHEET_KEY]));
    process.exit(err && err.exitCode ? err.exitCode : 2);
  });
}
