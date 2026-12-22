#!/usr/bin/env node
// Log a meal (or water, weight, or a set) as the signed-in person.
// Uses the publishable / anon key and that person's email session.
// Never reads or prints the secret key.

import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createSupabaseClient } from '../src/data/supabaseClient.js';
import { scrub } from '../src/data/keys.js';
import { localToday } from '../src/data/dayClock.js';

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
  const args = {
    command: '',
    date: '',
    meal: 'Other',
    name: '',
    brand: '',
    servings: '1',
    calories: '',
    protein: '0',
    carbs: '0',
    fat: '0',
    foodId: '',
    mutation: '',
    water: '',
    weight: '',
    exerciseId: '',
    setNo: '',
    weightKg: '',
    reps: '',
    query: '',
    help: false
  };
  const rest = [...argv];
  if (rest[0] && !rest[0].startsWith('-')) args.command = rest.shift();
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    const next = () => rest[++i] || '';
    if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--date') args.date = next();
    else if (token === '--meal') args.meal = next();
    else if (token === '--name') args.name = next();
    else if (token === '--brand') args.brand = next();
    else if (token === '--servings') args.servings = next();
    else if (token === '--calories') args.calories = next();
    else if (token === '--protein') args.protein = next();
    else if (token === '--carbs') args.carbs = next();
    else if (token === '--fat') args.fat = next();
    else if (token === '--food-id') args.foodId = next();
    else if (token === '--mutation-id') args.mutation = next();
    else if (token === '--water') args.water = next();
    else if (token === '--weight') args.weight = next();
    else if (token === '--exercise-id') args.exerciseId = next();
    else if (token === '--set') args.setNo = next();
    else if (token === '--weight-kg') args.weightKg = next();
    else if (token === '--reps') args.reps = next();
    else if (token === '--query') args.query = next();
    else throw Object.assign(new Error('Unknown argument: ' + token), { exitCode: 1 });
  }
  return args;
}

export function helpText() {
  return [
    'Log into the signed-in JIM account. Dry of secrets: this script refuses a secret key.',
    '',
    '  node scripts/jim-log.mjs meal --name "Chicken bowl" --calories 610 --protein 48 --carbs 72 --fat 12 --meal Lunch --mutation-id jim-2026-12-22-lunch-1',
    '  node scripts/jim-log.mjs water --water 0.5 --mutation-id jim-2026-12-22-water-1',
    '  node scripts/jim-log.mjs weight --weight 182.4',
    '  node scripts/jim-log.mjs summary',
    '  node scripts/jim-log.mjs search --query oats',
    '  node scripts/jim-log.mjs set --exercise-id <uuid> --set 1 --reps 8 --weight-kg 40 --mutation-id jim-set-1',
    '',
    'Environment (put secrets in .env, which is not committed):',
    '  SUPABASE_URL                      https://YOUR_PROJECT.supabase.co',
    '  VITE_SUPABASE_ANON_KEY            publishable or anon key (or VITE_SUPABASE_PUBLISHABLE_KEY)',
    '  JIM_EMAIL                         the account email',
    '  JIM_PASSWORD                      the account password',
    '  JIM_ACCESS_TOKEN                  optional user JWT instead of email and password',
    '',
    'Pass --date YYYY-MM-DD to log a day other than the computer\'s local today.',
    'Reuse the same --mutation-id to retry. The second call does not add another row.',
    'Run supabase/migrations/0005_jim_logging_and_account.sql once before the first log.'
  ].join('\n');
}

function publicKey(env) {
  return env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || '';
}

function assertDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) {
    throw Object.assign(new Error('--date should be YYYY-MM-DD'), { exitCode: 1 });
  }
}

async function signedInClient(env) {
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL || '';
  const key = publicKey(env);
  if (!url) throw Object.assign(new Error('Set SUPABASE_URL in .env.'), { exitCode: 1 });
  if (!key) throw Object.assign(new Error('Set VITE_SUPABASE_ANON_KEY or VITE_SUPABASE_PUBLISHABLE_KEY in .env.'), { exitCode: 1 });
  if (env.SUPABASE_SECRET_KEY && key === env.SUPABASE_SECRET_KEY) {
    throw Object.assign(new Error('That is the secret key. JIM logs with the publishable key and the user password.'), { exitCode: 1 });
  }
  const client = createSupabaseClient(url, key, { role: 'browser' });
  const token = env.JIM_ACCESS_TOKEN || env.SUPABASE_ACCESS_TOKEN || '';
  if (token) {
    const { error } = await client.auth.setSession({
      access_token: token,
      refresh_token: env.JIM_REFRESH_TOKEN || token
    });
    if (error) throw Object.assign(new Error(scrub(error.message, [key, token])), { exitCode: 1 });
    return { client, key };
  }
  const email = env.JIM_EMAIL || '';
  const password = env.JIM_PASSWORD || '';
  if (!email || !password) {
    throw Object.assign(new Error('Set JIM_EMAIL and JIM_PASSWORD, or JIM_ACCESS_TOKEN.'), { exitCode: 1 });
  }
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw Object.assign(new Error(scrub(error.message, [key, password])), { exitCode: 1 });
  return { client, key };
}

async function rpc(client, name, params, secrets) {
  const { data, error } = await client.rpc(name, params);
  if (error) {
    const message = /function|schema cache|could not find/i.test(error.message || '')
      ? 'Run supabase/migrations/0005_jim_logging_and_account.sql in the SQL editor, then try again.'
      : error.message;
    throw Object.assign(new Error(scrub(message, secrets)), { exitCode: 2 });
  }
  return data;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  loadDotEnv();
  const args = parseArgs(argv);
  if (args.help || !args.command) {
    console.log(helpText());
    return { exitCode: args.help || !args.command ? 0 : 1 };
  }
  const date = args.date || localToday();
  if (args.date) assertDate(args.date);
  const { client, key } = await signedInClient(env);
  const secrets = [key, env.JIM_PASSWORD, env.JIM_ACCESS_TOKEN, env.SUPABASE_ACCESS_TOKEN];
  let result;
  if (args.command === 'meal') {
    if (!args.name || args.calories === '') {
      throw Object.assign(new Error('meal needs --name and --calories'), { exitCode: 1 });
    }
    result = await rpc(client, 'log_meal', {
      p_eaten_on: date,
      p_name: args.name,
      p_calories: Number(args.calories),
      p_protein: Number(args.protein || 0),
      p_carbs: Number(args.carbs || 0),
      p_fat: Number(args.fat || 0),
      p_meal_slot: args.meal || 'Other',
      p_servings: Number(args.servings || 1),
      p_brand: args.brand || '',
      p_food_id: args.foodId || null,
      p_client_mutation_id: args.mutation || null
    }, secrets);
  } else if (args.command === 'water') {
    if (!args.water) throw Object.assign(new Error('water needs --water liters'), { exitCode: 1 });
    result = await rpc(client, 'log_water', {
      p_logged_on: date,
      p_amount_l: Number(args.water),
      p_client_mutation_id: args.mutation || null
    }, secrets);
  } else if (args.command === 'weight') {
    if (!args.weight) throw Object.assign(new Error('weight needs --weight pounds'), { exitCode: 1 });
    result = await rpc(client, 'log_weight', {
      p_measured_on: date,
      p_weight_lb: Number(args.weight)
    }, secrets);
  } else if (args.command === 'summary') {
    result = await rpc(client, 'get_daily_summary', { p_day: date }, secrets);
  } else if (args.command === 'search') {
    if (!args.query) throw Object.assign(new Error('search needs --query'), { exitCode: 1 });
    result = await rpc(client, 'search_foods', { p_query: args.query, p_limit: 20 }, secrets);
  } else if (args.command === 'set') {
    if (!args.exerciseId || !args.setNo) {
      throw Object.assign(new Error('set needs --exercise-id and --set'), { exitCode: 1 });
    }
    result = await rpc(client, 'log_exercise_set', {
      p_exercise_id: args.exerciseId,
      p_set_no: Number(args.setNo),
      p_workout_date: date,
      p_weight_kg: args.weightKg === '' ? null : Number(args.weightKg),
      p_reps: args.reps === '' ? null : Number(args.reps),
      p_completed: true,
      p_client_mutation_id: args.mutation || null
    }, secrets);
  } else {
    throw Object.assign(new Error('Unknown command: ' + args.command + '\n\n' + helpText()), { exitCode: 1 });
  }
  console.log(JSON.stringify({ ok: true, command: args.command, date, result }, null, 2));
  await client.auth.signOut();
  return { ok: true, result };
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  main().then(result => {
    if (result && result.exitCode) process.exit(result.exitCode);
  }).catch(err => {
    const secrets = [
      process.env.JIM_PASSWORD,
      process.env.JIM_ACCESS_TOKEN,
      process.env.SUPABASE_ACCESS_TOKEN,
      process.env.VITE_SUPABASE_ANON_KEY,
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      process.env.SUPABASE_SECRET_KEY
    ];
    console.error(scrub(err && err.message ? err.message : err, secrets));
    process.exit(err && err.exitCode ? err.exitCode : 2);
  });
}
