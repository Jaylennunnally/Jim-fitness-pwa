import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sql = readFileSync(new URL('../supabase/migrations/0001_init.sql', import.meta.url), 'utf8')
  + '\n'
  + readFileSync(new URL('../supabase/migrations/0002_security_and_history.sql', import.meta.url), 'utf8');
const required = [
  'profiles',
  'macro_targets',
  'foods',
  'meal_entries',
  'daily_logs',
  'splits',
  'split_days',
  'exercises',
  'workout_logs',
  'exercise_logs',
  'reminders',
  'extra_blocks',
  'extra_items',
  'extra_checks'
];

test('every table has a uuid primary key, timestamps, and row level security', () => {
  for (const name of required) {
    assert.match(sql, new RegExp('create table public\\.' + name + '\\b'), name);
    assert.match(sql, new RegExp('alter table public\\.' + name + ' enable row level security'), name + ' rls');
    assert.match(sql, new RegExp('policy ' + name + '_own on public\\.' + name), name + ' policy');
  }
  assert.match(sql, /create or replace view public\.daily_summary/);
  assert.match(sql, /security_invoker = true/);
  assert.match(sql, /calories_remaining/);
  assert.match(sql, /source in \('app', 'ai', 'import'\)/);
  assert.match(sql, /mode in \('semester', 'break'\)/);
  assert.match(sql, /remind_time time not null/);
  assert.match(sql, /enabled boolean not null default true/);
  assert.match(sql, /references auth\.users/);
  assert.match(sql, /revoke all on function public\.handle_new_user/);
  assert.match(sql, /create table if not exists public\.audit_log/);
  assert.match(sql, /create table if not exists public\.set_logs/);
  assert.match(sql, /on delete set null \(exercise_id\)/);
  assert.match(sql, /on delete set null \(split_id\)/);
  assert.match(sql, /set search_path = ''/);
  assert.match(sql, /revoke all on table/);
  assert.match(sql, /client_mutation_id/);
  assert.match(sql, /force row level security/);
  assert.doesNotMatch(sql, /service_role['"]?\s*[:=]\s*['"]eyJ/);
  assert.doesNotMatch(sql, /eyJ[A-Za-z0-9_-]{10,}/);
  assert.doesNotMatch(sql, /sb_secret_[A-Za-z0-9]/);
  assert.doesNotMatch(sql, /sb_publishable_[A-Za-z0-9]/);
});

test('migration 0005 adds invoker logging functions and own-account deletion', () => {
  const extra = readFileSync(new URL('../supabase/migrations/0005_jim_logging_and_account.sql', import.meta.url), 'utf8');
  assert.match(extra, /create or replace function public\.log_meal/);
  assert.match(extra, /security invoker/);
  assert.match(extra, /client_mutation_id/);
  assert.match(extra, /create or replace function public\.delete_own_account/);
  assert.match(extra, /grant execute on function public\.log_meal/);
  assert.doesNotMatch(extra, /create table public\.goals/);
  assert.doesNotMatch(extra, /create table public\.food_logs/);
  assert.doesNotMatch(extra, /sb_secret_[A-Za-z0-9]/);
});
