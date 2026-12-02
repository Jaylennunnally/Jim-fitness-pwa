-- Security, import safety, and the history model.
-- Run this after 0001_init.sql. It does not delete your rows.
-- No passwords, URLs, or API keys.

begin;

-- ---------------------------------------------------------------------------
-- Functions: empty search_path, schema-qualified names.
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.force_user_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    new.user_id = auth.uid();
  end if;
  if new.user_id is null then
    raise exception 'user_id is required';
  end if;
  return new;
end;
$$;

create or replace function public.force_profile_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    new.id = auth.uid();
  end if;
  if new.id is null then
    raise exception 'profile id is required';
  end if;
  return new;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.force_user_id() from public, anon, authenticated;
revoke all on function public.force_profile_id() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Profile prefs. Timezone stays empty until the person sets it.
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists timezone text,
  add column if not exists units text not null default 'lb',
  add column if not exists notifications_enabled boolean not null default true;

alter table public.profiles drop constraint if exists profiles_units_check;
alter table public.profiles
  add constraint profiles_units_check check (units in ('lb', 'kg'));
alter table public.profiles drop constraint if exists profiles_timezone_check;
alter table public.profiles
  add constraint profiles_timezone_check check (timezone is null or char_length(timezone) between 1 and 64);

-- ---------------------------------------------------------------------------
-- Foods: serving size, unit, barcode. Macros stay per one serving.
-- ---------------------------------------------------------------------------

alter table public.foods
  add column if not exists serving_qty numeric,
  add column if not exists serving_unit text,
  add column if not exists barcode text,
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;

alter table public.foods drop constraint if exists foods_serving_qty_check;
alter table public.foods
  add constraint foods_serving_qty_check check (serving_qty is null or serving_qty > 0);
alter table public.foods drop constraint if exists foods_name_check;
alter table public.foods
  add constraint foods_name_check check (char_length(btrim(name)) between 1 and 200);
alter table public.foods drop constraint if exists foods_barcode_check;
alter table public.foods
  add constraint foods_barcode_check check (barcode is null or char_length(barcode) between 4 and 32);

-- ---------------------------------------------------------------------------
-- Meals, targets, daily logs: validation, idempotency, import bookkeeping.
-- ---------------------------------------------------------------------------

alter table public.macro_targets
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;
alter table public.macro_targets drop constraint if exists macro_targets_calories_cap;
alter table public.macro_targets
  add constraint macro_targets_calories_cap check (calories <= 20000);

alter table public.meal_entries
  add column if not exists client_mutation_id text,
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;
alter table public.meal_entries drop constraint if exists meal_entries_name_check;
alter table public.meal_entries
  add constraint meal_entries_name_check check (char_length(btrim(name)) between 1 and 200);
alter table public.meal_entries drop constraint if exists meal_entries_slot_check;
alter table public.meal_entries
  add constraint meal_entries_slot_check check (char_length(btrim(meal_slot)) between 1 and 40);
alter table public.meal_entries drop constraint if exists meal_entries_calories_check;
alter table public.meal_entries
  add constraint meal_entries_calories_check check (calories >= 0 and calories <= 20000);
alter table public.meal_entries drop constraint if exists meal_entries_protein_check;
alter table public.meal_entries
  add constraint meal_entries_protein_check check (protein >= 0 and protein <= 2000);
alter table public.meal_entries drop constraint if exists meal_entries_carbs_check;
alter table public.meal_entries
  add constraint meal_entries_carbs_check check (carbs >= 0 and carbs <= 2000);
alter table public.meal_entries drop constraint if exists meal_entries_fat_check;
alter table public.meal_entries
  add constraint meal_entries_fat_check check (fat >= 0 and fat <= 2000);
create unique index if not exists meal_entries_mutation_key
  on public.meal_entries (user_id, client_mutation_id);

alter table public.daily_logs
  add column if not exists weight_kg numeric,
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;
update public.daily_logs
  set weight_kg = round(weight_lb / 2.2046226218, 3)
  where weight_lb is not null and weight_kg is null;
alter table public.daily_logs drop constraint if exists daily_logs_weight_kg_check;
alter table public.daily_logs
  add constraint daily_logs_weight_kg_check check (weight_kg is null or (weight_kg >= 0 and weight_kg <= 500));
alter table public.daily_logs drop constraint if exists daily_logs_water_check;
alter table public.daily_logs
  add constraint daily_logs_water_check check (water_l is null or (water_l >= 0 and water_l <= 50));

-- ---------------------------------------------------------------------------
-- Plans: more than semester/break. Archive instead of delete.
-- Reorder constraints are deferrable so a swap of sort_order can commit.
-- ---------------------------------------------------------------------------

alter table public.splits drop constraint if exists splits_user_id_mode_key;
alter table public.splits drop constraint if exists splits_mode_check;
alter table public.splits
  add constraint splits_mode_check check (mode is null or char_length(mode) between 1 and 40);
alter table public.splits
  add column if not exists archived_at timestamptz,
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;

alter table public.split_days
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;
drop index if exists public.split_days_split_weekday_idx;
alter table public.split_days drop constraint if exists split_days_weekday_unique;
alter table public.split_days
  add constraint split_days_weekday_unique unique (split_id, weekday) deferrable initially deferred;

alter table public.exercises
  add column if not exists library_id uuid,
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;
alter table public.exercises drop constraint if exists exercises_name_check;
alter table public.exercises
  add constraint exercises_name_check check (char_length(btrim(name)) between 1 and 200);
drop index if exists public.exercises_day_order_idx;
alter table public.exercises drop constraint if exists exercises_day_order_unique;
alter table public.exercises
  add constraint exercises_day_order_unique unique (split_day_id, sort_order) deferrable initially deferred;

alter table public.extra_blocks
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;
alter table public.extra_items
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;
drop index if exists public.extra_items_block_order_idx;
alter table public.extra_items drop constraint if exists extra_items_block_order_unique;
alter table public.extra_items
  add constraint extra_items_block_order_unique unique (block_id, sort_order) deferrable initially deferred;
alter table public.extra_checks
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;

-- History survives a plan edit or an archive. split_id / exercise_id can become null.
alter table public.workout_logs alter column split_id drop not null;
alter table public.workout_logs drop constraint if exists workout_logs_user_id_split_id_workout_date_key;
alter table public.workout_logs
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;

alter table public.exercise_logs alter column exercise_id drop not null;
alter table public.exercise_logs
  add column if not exists exercise_name text not null default '',
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;

alter table public.reminders
  add column if not exists recurrence text not null default 'daily',
  add column if not exists weekday smallint,
  add column if not exists last_imported_at timestamptz,
  add column if not exists import_batch_id uuid;
alter table public.reminders drop constraint if exists reminders_recurrence_check;
alter table public.reminders
  add constraint reminders_recurrence_check check (recurrence in ('once', 'daily', 'weekly'));
alter table public.reminders drop constraint if exists reminders_weekday_check;
alter table public.reminders
  add constraint reminders_weekday_check check (weekday is null or weekday between 1 and 7);

-- ---------------------------------------------------------------------------
-- Composite parent keys, then ownership foreign keys.
-- ON DELETE SET NULL lists only the parent id so user_id stays.
-- ---------------------------------------------------------------------------

alter table public.foods drop constraint if exists foods_user_id_id_key;
alter table public.foods add constraint foods_user_id_id_key unique (user_id, id);
alter table public.splits drop constraint if exists splits_user_id_id_key;
alter table public.splits add constraint splits_user_id_id_key unique (user_id, id);
alter table public.split_days drop constraint if exists split_days_user_id_id_key;
alter table public.split_days add constraint split_days_user_id_id_key unique (user_id, id);
alter table public.exercises drop constraint if exists exercises_user_id_id_key;
alter table public.exercises add constraint exercises_user_id_id_key unique (user_id, id);
alter table public.workout_logs drop constraint if exists workout_logs_user_id_id_key;
alter table public.workout_logs add constraint workout_logs_user_id_id_key unique (user_id, id);
alter table public.extra_blocks drop constraint if exists extra_blocks_user_id_id_key;
alter table public.extra_blocks add constraint extra_blocks_user_id_id_key unique (user_id, id);
alter table public.extra_items drop constraint if exists extra_items_user_id_id_key;
alter table public.extra_items add constraint extra_items_user_id_id_key unique (user_id, id);

alter table public.meal_entries drop constraint if exists meal_entries_food_id_fkey;
alter table public.meal_entries drop constraint if exists meal_entries_food_owner_fkey;
alter table public.meal_entries
  add constraint meal_entries_food_owner_fkey
  foreign key (user_id, food_id) references public.foods (user_id, id)
  on delete set null (food_id);

alter table public.split_days drop constraint if exists split_days_split_id_fkey;
alter table public.split_days drop constraint if exists split_days_split_owner_fkey;
alter table public.split_days
  add constraint split_days_split_owner_fkey
  foreign key (user_id, split_id) references public.splits (user_id, id)
  on delete cascade;

alter table public.exercises drop constraint if exists exercises_split_day_id_fkey;
alter table public.exercises drop constraint if exists exercises_day_owner_fkey;
alter table public.exercises
  add constraint exercises_day_owner_fkey
  foreign key (user_id, split_day_id) references public.split_days (user_id, id)
  on delete cascade;

alter table public.workout_logs drop constraint if exists workout_logs_split_id_fkey;
alter table public.workout_logs drop constraint if exists workout_logs_split_owner_fkey;
alter table public.workout_logs
  add constraint workout_logs_split_owner_fkey
  foreign key (user_id, split_id) references public.splits (user_id, id)
  on delete set null (split_id);

alter table public.exercise_logs drop constraint if exists exercise_logs_workout_log_id_fkey;
alter table public.exercise_logs drop constraint if exists exercise_logs_workout_owner_fkey;
alter table public.exercise_logs
  add constraint exercise_logs_workout_owner_fkey
  foreign key (user_id, workout_log_id) references public.workout_logs (user_id, id)
  on delete cascade;

alter table public.exercise_logs drop constraint if exists exercise_logs_exercise_id_fkey;
alter table public.exercise_logs drop constraint if exists exercise_logs_exercise_owner_fkey;
alter table public.exercise_logs
  add constraint exercise_logs_exercise_owner_fkey
  foreign key (user_id, exercise_id) references public.exercises (user_id, id)
  on delete set null (exercise_id);

alter table public.extra_items drop constraint if exists extra_items_block_id_fkey;
alter table public.extra_items drop constraint if exists extra_items_block_owner_fkey;
alter table public.extra_items
  add constraint extra_items_block_owner_fkey
  foreign key (user_id, block_id) references public.extra_blocks (user_id, id)
  on delete cascade;

alter table public.extra_checks drop constraint if exists extra_checks_item_id_fkey;
alter table public.extra_checks drop constraint if exists extra_checks_item_owner_fkey;
alter table public.extra_checks
  add constraint extra_checks_item_owner_fkey
  foreign key (user_id, item_id) references public.extra_items (user_id, id)
  on delete cascade;

-- ---------------------------------------------------------------------------
-- Exercise library, set rows, hydration, body measurements, import batches.
-- ---------------------------------------------------------------------------

create table if not exists public.exercise_library (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  notes text not null default '',
  legacy_key text,
  last_imported_at timestamptz,
  import_batch_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, legacy_key),
  constraint exercise_library_name_check check (char_length(btrim(name)) between 1 and 200)
);

alter table public.exercises drop constraint if exists exercises_library_owner_fkey;
alter table public.exercises
  add constraint exercises_library_owner_fkey
  foreign key (user_id, library_id) references public.exercise_library (user_id, id)
  on delete set null (library_id);

create table if not exists public.set_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  workout_log_id uuid not null,
  exercise_id uuid,
  exercise_name text not null default '',
  set_no int not null,
  weight_kg numeric,
  reps numeric,
  duration_seconds int,
  rpe numeric,
  completed boolean not null default false,
  client_mutation_id text,
  legacy_key text,
  last_imported_at timestamptz,
  import_batch_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, legacy_key),
  unique (user_id, client_mutation_id),
  unique (workout_log_id, exercise_id, set_no),
  constraint set_logs_set_no_check check (set_no > 0),
  constraint set_logs_weight_check check (weight_kg is null or (weight_kg >= 0 and weight_kg <= 500)),
  constraint set_logs_reps_check check (reps is null or reps >= 0),
  constraint set_logs_duration_check check (duration_seconds is null or duration_seconds >= 0),
  constraint set_logs_rpe_check check (rpe is null or (rpe >= 0 and rpe <= 10)),
  constraint set_logs_workout_owner_fkey
    foreign key (user_id, workout_log_id) references public.workout_logs (user_id, id) on delete cascade,
  constraint set_logs_exercise_owner_fkey
    foreign key (user_id, exercise_id) references public.exercises (user_id, id) on delete set null (exercise_id)
);

create table if not exists public.hydration_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  logged_on date not null,
  amount_ml numeric not null,
  client_mutation_id text,
  legacy_key text,
  last_imported_at timestamptz,
  import_batch_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, legacy_key),
  unique (user_id, client_mutation_id),
  constraint hydration_entries_amount_check check (amount_ml > 0 and amount_ml <= 10000)
);

create table if not exists public.body_measurements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  measured_on date not null,
  weight_kg numeric,
  body_fat_pct numeric,
  note text not null default '',
  legacy_key text,
  last_imported_at timestamptz,
  import_batch_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, legacy_key),
  constraint body_measurements_weight_check check (weight_kg is null or (weight_kg > 0 and weight_kg <= 500)),
  constraint body_measurements_fat_check check (body_fat_pct is null or (body_fat_pct >= 0 and body_fat_pct <= 100))
);

create table if not exists public.import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'applied',
  source text not null default 'import',
  created_at timestamptz not null default now(),
  rolled_back_at timestamptz,
  constraint import_batches_status_check check (status in ('applied', 'rolled_back'))
);

create table if not exists public.import_changes (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.import_batches (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  entity text not null,
  row_id uuid not null,
  op text not null,
  before_row jsonb,
  n int not null,
  created_at timestamptz not null default now(),
  constraint import_changes_op_check check (op in ('insert', 'update', 'delete'))
);

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null,
  entity text not null,
  row_id uuid,
  created_at timestamptz not null default now(),
  constraint audit_log_action_check check (action in ('INSERT', 'UPDATE', 'DELETE'))
);

comment on table public.audit_log is
  'Append-only. Signed-in users can read their own rows. Only a database trigger inserts.';

-- ---------------------------------------------------------------------------
-- Triggers for the new tables.
-- ---------------------------------------------------------------------------

create trigger exercise_library_updated_at before update on public.exercise_library
  for each row execute function public.set_updated_at();
create trigger exercise_library_force_user before insert or update on public.exercise_library
  for each row execute function public.force_user_id();
create trigger set_logs_updated_at before update on public.set_logs
  for each row execute function public.set_updated_at();
create trigger set_logs_force_user before insert or update on public.set_logs
  for each row execute function public.force_user_id();
create trigger hydration_entries_updated_at before update on public.hydration_entries
  for each row execute function public.set_updated_at();
create trigger hydration_entries_force_user before insert or update on public.hydration_entries
  for each row execute function public.force_user_id();
create trigger body_measurements_updated_at before update on public.body_measurements
  for each row execute function public.set_updated_at();
create trigger body_measurements_force_user before insert or update on public.body_measurements
  for each row execute function public.force_user_id();

create or replace function public.audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid;
  rid uuid;
begin
  if tg_table_name = 'profiles' then
    uid := case when tg_op = 'DELETE' then old.id else new.id end;
    rid := uid;
  else
    uid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
    rid := case when tg_op = 'DELETE' then old.id else new.id end;
  end if;
  if uid is null then
    uid := auth.uid();
  end if;
  if uid is null then
    return coalesce(new, old);
  end if;
  insert into public.audit_log (user_id, action, entity, row_id)
  values (uid, tg_op, tg_table_name, rid);
  return coalesce(new, old);
end;
$$;

revoke all on function public.audit_row() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'macro_targets', 'foods', 'meal_entries', 'daily_logs',
    'splits', 'exercises', 'workout_logs', 'exercise_logs', 'set_logs',
    'hydration_entries', 'body_measurements'
  ]
  loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format(
      'create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row()',
      t || '_audit', t
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Indexes. (user_id, date) for the screens and the later connector.
-- ---------------------------------------------------------------------------

create index if not exists workout_logs_split_idx on public.workout_logs (split_id);
create index if not exists workout_logs_user_date_idx on public.workout_logs (user_id, workout_date);
create index if not exists split_days_user_idx on public.split_days (user_id);
create index if not exists exercises_user_idx on public.exercises (user_id);
create index if not exists exercise_logs_user_idx on public.exercise_logs (user_id);
create index if not exists extra_items_user_idx on public.extra_items (user_id);
create index if not exists extra_checks_user_idx on public.extra_checks (user_id);
create index if not exists set_logs_user_idx on public.set_logs (user_id, workout_log_id);
create index if not exists hydration_entries_user_date_idx on public.hydration_entries (user_id, logged_on);
create index if not exists body_measurements_user_date_idx on public.body_measurements (user_id, measured_on);
create index if not exists import_changes_batch_idx on public.import_changes (batch_id, n);
create index if not exists audit_log_user_idx on public.audit_log (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Policies. Drop and recreate so subquery columns are table-qualified.
-- Force RLS so a non-superuser owner is covered too.
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'macro_targets', 'foods', 'meal_entries', 'daily_logs', 'splits',
    'split_days', 'exercises', 'workout_logs', 'exercise_logs', 'reminders',
    'extra_blocks', 'extra_items', 'extra_checks', 'exercise_library', 'set_logs',
    'hydration_entries', 'body_measurements', 'import_batches', 'import_changes', 'audit_log'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

drop policy if exists profiles_own on public.profiles;
drop policy if exists macro_targets_own on public.macro_targets;
drop policy if exists foods_own on public.foods;
drop policy if exists meal_entries_own on public.meal_entries;
drop policy if exists daily_logs_own on public.daily_logs;
drop policy if exists splits_own on public.splits;
drop policy if exists split_days_own on public.split_days;
drop policy if exists exercises_own on public.exercises;
drop policy if exists workout_logs_own on public.workout_logs;
drop policy if exists exercise_logs_own on public.exercise_logs;
drop policy if exists reminders_own on public.reminders;
drop policy if exists extra_blocks_own on public.extra_blocks;
drop policy if exists extra_items_own on public.extra_items;
drop policy if exists extra_checks_own on public.extra_checks;

create policy profiles_own on public.profiles
  for all to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy macro_targets_own on public.macro_targets
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy foods_own on public.foods
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy meal_entries_own on public.meal_entries
  for all to authenticated
  using (meal_entries.user_id = (select auth.uid()))
  with check (
    meal_entries.user_id = (select auth.uid())
    and (
      meal_entries.food_id is null
      or exists (
        select 1 from public.foods
        where foods.id = meal_entries.food_id
          and foods.user_id = meal_entries.user_id
      )
    )
  );

create policy daily_logs_own on public.daily_logs
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy splits_own on public.splits
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy split_days_own on public.split_days
  for all to authenticated
  using (split_days.user_id = (select auth.uid()))
  with check (
    split_days.user_id = (select auth.uid())
    and exists (
      select 1 from public.splits
      where splits.id = split_days.split_id
        and splits.user_id = split_days.user_id
    )
  );

create policy exercises_own on public.exercises
  for all to authenticated
  using (exercises.user_id = (select auth.uid()))
  with check (
    exercises.user_id = (select auth.uid())
    and exists (
      select 1 from public.split_days
      where split_days.id = exercises.split_day_id
        and split_days.user_id = exercises.user_id
    )
  );

create policy workout_logs_own on public.workout_logs
  for all to authenticated
  using (workout_logs.user_id = (select auth.uid()))
  with check (
    workout_logs.user_id = (select auth.uid())
    and (
      workout_logs.split_id is null
      or exists (
        select 1 from public.splits
        where splits.id = workout_logs.split_id
          and splits.user_id = workout_logs.user_id
      )
    )
  );

create policy exercise_logs_own on public.exercise_logs
  for all to authenticated
  using (exercise_logs.user_id = (select auth.uid()))
  with check (
    exercise_logs.user_id = (select auth.uid())
    and exists (
      select 1 from public.workout_logs
      where workout_logs.id = exercise_logs.workout_log_id
        and workout_logs.user_id = exercise_logs.user_id
    )
    and (
      exercise_logs.exercise_id is null
      or exists (
        select 1 from public.exercises
        where exercises.id = exercise_logs.exercise_id
          and exercises.user_id = exercise_logs.user_id
      )
    )
  );

create policy reminders_own on public.reminders
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy extra_blocks_own on public.extra_blocks
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy extra_items_own on public.extra_items
  for all to authenticated
  using (extra_items.user_id = (select auth.uid()))
  with check (
    extra_items.user_id = (select auth.uid())
    and exists (
      select 1 from public.extra_blocks
      where extra_blocks.id = extra_items.block_id
        and extra_blocks.user_id = extra_items.user_id
    )
  );

create policy extra_checks_own on public.extra_checks
  for all to authenticated
  using (extra_checks.user_id = (select auth.uid()))
  with check (
    extra_checks.user_id = (select auth.uid())
    and exists (
      select 1 from public.extra_items
      where extra_items.id = extra_checks.item_id
        and extra_items.user_id = extra_checks.user_id
    )
  );

create policy exercise_library_own on public.exercise_library
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy set_logs_own on public.set_logs
  for all to authenticated
  using (set_logs.user_id = (select auth.uid()))
  with check (
    set_logs.user_id = (select auth.uid())
    and exists (
      select 1 from public.workout_logs
      where workout_logs.id = set_logs.workout_log_id
        and workout_logs.user_id = set_logs.user_id
    )
  );

create policy hydration_entries_own on public.hydration_entries
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy body_measurements_own on public.body_measurements
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy import_batches_own on public.import_batches
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy import_changes_own on public.import_changes
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy audit_log_read on public.audit_log
  for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Grants. Take everything away, then give authenticated only its own DML.
-- audit_log and the import tables are not writable by the phone.
-- ---------------------------------------------------------------------------

revoke all on table
  public.profiles,
  public.macro_targets,
  public.foods,
  public.meal_entries,
  public.daily_logs,
  public.splits,
  public.split_days,
  public.exercises,
  public.workout_logs,
  public.exercise_logs,
  public.reminders,
  public.extra_blocks,
  public.extra_items,
  public.extra_checks,
  public.exercise_library,
  public.set_logs,
  public.hydration_entries,
  public.body_measurements,
  public.import_batches,
  public.import_changes,
  public.audit_log
from authenticated, anon, public;

grant select, insert, update, delete on
  public.profiles,
  public.macro_targets,
  public.foods,
  public.meal_entries,
  public.daily_logs,
  public.splits,
  public.split_days,
  public.exercises,
  public.workout_logs,
  public.exercise_logs,
  public.reminders,
  public.extra_blocks,
  public.extra_items,
  public.extra_checks,
  public.exercise_library,
  public.set_logs,
  public.hydration_entries,
  public.body_measurements
to authenticated;

grant select on public.import_batches, public.import_changes, public.audit_log, public.daily_summary to authenticated;

-- ---------------------------------------------------------------------------
-- Import and rollback. One function, one transaction. Server role only.
-- ---------------------------------------------------------------------------

create or replace function public._import_server_only()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role'
     and not coalesce((select rolsuper from pg_catalog.pg_roles where rolname = current_user), false) then
    raise exception 'This import function is server-only';
  end if;
end;
$$;

revoke all on function public._import_server_only() from public, anon, authenticated;

create or replace function public.apply_import(
  p_user uuid,
  p_plan jsonb,
  p_prune boolean default false,
  p_force boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  batch uuid := gen_random_uuid();
  created_n int := 0;
  updated_n int := 0;
  skipped_n int := 0;
  pruned_n int := 0;
  n int := 0;
  item jsonb;
  legacy text;
  existing_id uuid;
  existing_updated timestamptz;
  existing_imported timestamptz;
  before_row jsonb;
  ids jsonb := '{}'::jsonb;
  seen_foods jsonb := '{}'::jsonb;
  seen_meals jsonb := '{}'::jsonb;
  seen_daily jsonb := '{}'::jsonb;
  seen_splits jsonb := '{}'::jsonb;
  seen_days jsonb := '{}'::jsonb;
  seen_exercises jsonb := '{}'::jsonb;
  parent uuid;
  v_weight_lb numeric;
  v_weight_kg numeric;
  old record;
begin
  perform public._import_server_only();
  if p_user is null then
    raise exception 'user id is required';
  end if;
  if jsonb_array_length(coalesce(p_plan->'mealEntries', '[]'::jsonb)) = 0
     or jsonb_array_length(coalesce(p_plan->'foods', '[]'::jsonb)) = 0
     or jsonb_array_length(coalesce(p_plan->'macroTargets', '[]'::jsonb)) = 0 then
    raise exception 'incomplete import: meals, foods, and macro targets are required';
  end if;
  if not p_force and (
    exists (select 1 from public.meal_entries where user_id = p_user and legacy_key is null)
    or exists (select 1 from public.foods where user_id = p_user and legacy_key is null)
    or exists (select 1 from public.daily_logs where user_id = p_user and legacy_key is null)
    or exists (select 1 from public.splits where user_id = p_user and legacy_key is null)
  ) then
    raise exception 'This account already has rows that were not imported. Pass --force to continue. Nothing was written.';
  end if;

  insert into public.profiles (id) values (p_user) on conflict (id) do nothing;
  insert into public.import_batches (id, user_id, status, source)
  values (batch, p_user, 'applied', coalesce(p_plan->>'source', 'import'));

  for item in select value from jsonb_array_elements(coalesce(p_plan->'foods', '[]'::jsonb))
  loop
    legacy := item->>'legacy_key';
    if legacy is null or legacy = '' then
      raise exception 'food row is missing a stable id';
    end if;
    select id, updated_at, last_imported_at, to_jsonb(public.foods.*)
      into existing_id, existing_updated, existing_imported, before_row
    from public.foods where user_id = p_user and legacy_key = legacy;
    if existing_id is not null and existing_imported is not null and existing_updated > existing_imported then
      skipped_n := skipped_n + 1;
      ids := ids || jsonb_build_object(legacy, existing_id);
      seen_foods := seen_foods || jsonb_build_object(legacy, true);
      continue;
    end if;
    if existing_id is null then
      existing_id := gen_random_uuid();
      insert into public.foods (
        id, user_id, name, brand, serving_label, serving_qty, serving_unit, barcode,
        calories, protein, carbs, fat, legacy_key, last_imported_at, import_batch_id
      ) values (
        existing_id, p_user, item->>'name', coalesce(item->>'brand', ''),
        item->>'serving_label', nullif(item->>'serving_qty', '')::numeric, item->>'serving_unit', item->>'barcode',
        coalesce((item->>'calories')::numeric, 0), coalesce((item->>'protein')::numeric, 0),
        coalesce((item->>'carbs')::numeric, 0), coalesce((item->>'fat')::numeric, 0),
        legacy, now(), batch
      );
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'foods', existing_id, 'insert', null, n);
      created_n := created_n + 1;
    else
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'foods', existing_id, 'update', before_row, n);
      update public.foods set
        name = item->>'name',
        brand = coalesce(item->>'brand', ''),
        serving_label = item->>'serving_label',
        calories = coalesce((item->>'calories')::numeric, 0),
        protein = coalesce((item->>'protein')::numeric, 0),
        carbs = coalesce((item->>'carbs')::numeric, 0),
        fat = coalesce((item->>'fat')::numeric, 0),
        last_imported_at = now(),
        import_batch_id = batch
      where id = existing_id;
      updated_n := updated_n + 1;
    end if;
    ids := ids || jsonb_build_object(legacy, existing_id);
    seen_foods := seen_foods || jsonb_build_object(legacy, true);
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_plan->'macroTargets', '[]'::jsonb))
  loop
    legacy := item->>'legacy_key';
    if item->>'effective_date' is null then
      raise exception 'macro target is missing an effective date';
    end if;
    select id, updated_at, last_imported_at, to_jsonb(public.macro_targets.*)
      into existing_id, existing_updated, existing_imported, before_row
    from public.macro_targets where user_id = p_user and legacy_key = legacy;
    if existing_id is not null and existing_imported is not null and existing_updated > existing_imported then
      skipped_n := skipped_n + 1;
      continue;
    end if;
    if existing_id is null then
      existing_id := gen_random_uuid();
      insert into public.macro_targets (
        id, user_id, effective_date, calories, protein, carbs, fat, legacy_key, last_imported_at, import_batch_id
      ) values (
        existing_id, p_user, (item->>'effective_date')::date,
        coalesce((item->>'calories')::numeric, 0), coalesce((item->>'protein')::numeric, 0),
        coalesce((item->>'carbs')::numeric, 0), coalesce((item->>'fat')::numeric, 0),
        legacy, now(), batch
      );
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'macro_targets', existing_id, 'insert', null, n);
      created_n := created_n + 1;
    else
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'macro_targets', existing_id, 'update', before_row, n);
      update public.macro_targets set
        effective_date = (item->>'effective_date')::date,
        calories = coalesce((item->>'calories')::numeric, 0),
        protein = coalesce((item->>'protein')::numeric, 0),
        carbs = coalesce((item->>'carbs')::numeric, 0),
        fat = coalesce((item->>'fat')::numeric, 0),
        last_imported_at = now(),
        import_batch_id = batch
      where id = existing_id;
      updated_n := updated_n + 1;
    end if;
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_plan->'splits', '[]'::jsonb))
  loop
    legacy := item->>'legacy_key';
    select id, updated_at, last_imported_at, to_jsonb(public.splits.*)
      into existing_id, existing_updated, existing_imported, before_row
    from public.splits where user_id = p_user and legacy_key = legacy;
    if existing_id is not null and existing_imported is not null and existing_updated > existing_imported then
      skipped_n := skipped_n + 1;
      ids := ids || jsonb_build_object(legacy, existing_id);
      seen_splits := seen_splits || jsonb_build_object(legacy, true);
      continue;
    end if;
    if existing_id is null then
      existing_id := gen_random_uuid();
      insert into public.splits (id, user_id, name, mode, is_active, banner, legacy_key, last_imported_at, import_batch_id)
      values (
        existing_id, p_user, coalesce(item->>'name', 'Plan'), item->>'mode',
        coalesce((item->>'is_active')::boolean, false), coalesce(item->>'banner', ''),
        legacy, now(), batch
      );
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'splits', existing_id, 'insert', null, n);
      created_n := created_n + 1;
    else
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'splits', existing_id, 'update', before_row, n);
      update public.splits set
        name = coalesce(item->>'name', name),
        mode = item->>'mode',
        banner = coalesce(item->>'banner', ''),
        last_imported_at = now(),
        import_batch_id = batch
      where id = existing_id;
      updated_n := updated_n + 1;
    end if;
    ids := ids || jsonb_build_object(legacy, existing_id);
    seen_splits := seen_splits || jsonb_build_object(legacy, true);
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_plan->'splitDays', '[]'::jsonb))
  loop
    legacy := item->>'legacy_key';
    parent := (ids->>(item->>'split_legacy_key'))::uuid;
    if parent is null then
      raise exception 'split day % has no plan', legacy;
    end if;
    select id, updated_at, last_imported_at, to_jsonb(public.split_days.*)
      into existing_id, existing_updated, existing_imported, before_row
    from public.split_days where user_id = p_user and legacy_key = legacy;
    if existing_id is not null and existing_imported is not null and existing_updated > existing_imported then
      skipped_n := skipped_n + 1;
      ids := ids || jsonb_build_object(legacy, existing_id);
      seen_days := seen_days || jsonb_build_object(legacy, true);
      continue;
    end if;
    if existing_id is null then
      existing_id := gen_random_uuid();
      insert into public.split_days (id, user_id, split_id, weekday, sort_order, title, legacy_key, last_imported_at, import_batch_id)
      values (
        existing_id, p_user, parent, nullif(item->>'weekday', '')::smallint,
        coalesce((item->>'sort_order')::int, 0), coalesce(item->>'title', ''),
        legacy, now(), batch
      );
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'split_days', existing_id, 'insert', null, n);
      created_n := created_n + 1;
    else
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'split_days', existing_id, 'update', before_row, n);
      update public.split_days set
        split_id = parent,
        weekday = nullif(item->>'weekday', '')::smallint,
        sort_order = coalesce((item->>'sort_order')::int, 0),
        title = coalesce(item->>'title', ''),
        last_imported_at = now(),
        import_batch_id = batch
      where id = existing_id;
      updated_n := updated_n + 1;
    end if;
    ids := ids || jsonb_build_object(legacy, existing_id);
    seen_days := seen_days || jsonb_build_object(legacy, true);
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_plan->'exercises', '[]'::jsonb))
  loop
    legacy := item->>'legacy_key';
    parent := (ids->>(item->>'split_day_legacy_key'))::uuid;
    if parent is null then
      raise exception 'exercise % has no day', legacy;
    end if;
    select id, updated_at, last_imported_at, to_jsonb(public.exercises.*)
      into existing_id, existing_updated, existing_imported, before_row
    from public.exercises where user_id = p_user and legacy_key = legacy;
    if existing_id is not null and existing_imported is not null and existing_updated > existing_imported then
      skipped_n := skipped_n + 1;
      ids := ids || jsonb_build_object(legacy, existing_id);
      seen_exercises := seen_exercises || jsonb_build_object(legacy, true);
      continue;
    end if;
    if existing_id is null then
      existing_id := gen_random_uuid();
      insert into public.exercises (
        id, user_id, split_day_id, name, sets, reps, target_weight, sets_label, rest, notes,
        number_label, sort_order, legacy_key, last_imported_at, import_batch_id
      ) values (
        existing_id, p_user, parent, item->>'name',
        nullif(item->>'sets', '')::int, item->>'reps', nullif(item->>'target_weight', '')::numeric,
        coalesce(item->>'sets_label', ''), coalesce(item->>'rest', ''), coalesce(item->>'notes', ''),
        coalesce(item->>'number_label', ''), coalesce((item->>'sort_order')::int, 0),
        legacy, now(), batch
      );
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'exercises', existing_id, 'insert', null, n);
      created_n := created_n + 1;
    else
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'exercises', existing_id, 'update', before_row, n);
      update public.exercises set
        split_day_id = parent,
        name = item->>'name',
        sets = nullif(item->>'sets', '')::int,
        reps = item->>'reps',
        sets_label = coalesce(item->>'sets_label', ''),
        rest = coalesce(item->>'rest', ''),
        notes = coalesce(item->>'notes', ''),
        number_label = coalesce(item->>'number_label', ''),
        sort_order = coalesce((item->>'sort_order')::int, 0),
        last_imported_at = now(),
        import_batch_id = batch
      where id = existing_id;
      updated_n := updated_n + 1;
    end if;
    ids := ids || jsonb_build_object(legacy, existing_id);
    seen_exercises := seen_exercises || jsonb_build_object(legacy, true);
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_plan->'mealEntries', '[]'::jsonb))
  loop
    legacy := item->>'legacy_key';
    if item->>'eaten_on' is null then
      raise exception 'meal % has no date', legacy;
    end if;
    parent := nullif(ids->>(item->>'food_legacy_key'), '')::uuid;
    select id, updated_at, last_imported_at, to_jsonb(public.meal_entries.*)
      into existing_id, existing_updated, existing_imported, before_row
    from public.meal_entries where user_id = p_user and legacy_key = legacy;
    if existing_id is not null and existing_imported is not null and existing_updated > existing_imported then
      skipped_n := skipped_n + 1;
      seen_meals := seen_meals || jsonb_build_object(legacy, true);
      continue;
    end if;
    if existing_id is null then
      existing_id := gen_random_uuid();
      insert into public.meal_entries (
        id, user_id, eaten_on, meal_slot, food_id, name, brand, servings,
        calories, protein, carbs, fat, source, legacy_key, last_imported_at, import_batch_id
      ) values (
        existing_id, p_user, (item->>'eaten_on')::date, coalesce(item->>'meal_slot', 'Other'), parent,
        item->>'name', coalesce(item->>'brand', ''), coalesce((item->>'servings')::numeric, 1),
        coalesce((item->>'calories')::numeric, 0), coalesce((item->>'protein')::numeric, 0),
        coalesce((item->>'carbs')::numeric, 0), coalesce((item->>'fat')::numeric, 0),
        coalesce(item->>'source', 'import'), legacy, now(), batch
      );
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'meal_entries', existing_id, 'insert', null, n);
      created_n := created_n + 1;
    else
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'meal_entries', existing_id, 'update', before_row, n);
      update public.meal_entries set
        eaten_on = (item->>'eaten_on')::date,
        meal_slot = coalesce(item->>'meal_slot', 'Other'),
        food_id = parent,
        name = item->>'name',
        brand = coalesce(item->>'brand', ''),
        servings = coalesce((item->>'servings')::numeric, 1),
        calories = coalesce((item->>'calories')::numeric, 0),
        protein = coalesce((item->>'protein')::numeric, 0),
        carbs = coalesce((item->>'carbs')::numeric, 0),
        fat = coalesce((item->>'fat')::numeric, 0),
        last_imported_at = now(),
        import_batch_id = batch
      where id = existing_id;
      updated_n := updated_n + 1;
    end if;
    seen_meals := seen_meals || jsonb_build_object(legacy, true);
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_plan->'dailyLogs', '[]'::jsonb))
  loop
    legacy := item->>'legacy_key';
    if item->>'log_date' is null then
      raise exception 'daily log % has no date', legacy;
    end if;
    v_weight_lb := nullif(item->>'weight_lb', '')::numeric;
    v_weight_kg := case when v_weight_lb is null then null else round(v_weight_lb / 2.2046226218, 3) end;
    select id, updated_at, last_imported_at, to_jsonb(public.daily_logs.*)
      into existing_id, existing_updated, existing_imported, before_row
    from public.daily_logs where user_id = p_user and legacy_key = legacy;
    if existing_id is not null and existing_imported is not null and existing_updated > existing_imported then
      skipped_n := skipped_n + 1;
      seen_daily := seen_daily || jsonb_build_object(legacy, true);
      continue;
    end if;
    if existing_id is null then
      existing_id := gen_random_uuid();
      insert into public.daily_logs (id, user_id, log_date, weight_lb, weight_kg, water_l, legacy_key, last_imported_at, import_batch_id)
      values (
        existing_id, p_user, (item->>'log_date')::date, v_weight_lb, v_weight_kg,
        nullif(item->>'water_l', '')::numeric, legacy, now(), batch
      );
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'daily_logs', existing_id, 'insert', null, n);
      created_n := created_n + 1;
    else
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'daily_logs', existing_id, 'update', before_row, n);
      update public.daily_logs set
        log_date = (item->>'log_date')::date,
        weight_lb = v_weight_lb,
        weight_kg = v_weight_kg,
        water_l = nullif(item->>'water_l', '')::numeric,
        last_imported_at = now(),
        import_batch_id = batch
      where id = existing_id;
      updated_n := updated_n + 1;
    end if;
    seen_daily := seen_daily || jsonb_build_object(legacy, true);
    if v_weight_kg is not null then
      insert into public.body_measurements (user_id, measured_on, weight_kg, legacy_key, last_imported_at, import_batch_id)
      values (p_user, (item->>'log_date')::date, v_weight_kg, 'body|' || (item->>'log_date'), now(), batch)
      on conflict (user_id, legacy_key) do update
        set weight_kg = excluded.weight_kg, last_imported_at = now(), import_batch_id = excluded.import_batch_id
        where public.body_measurements.last_imported_at is null
           or public.body_measurements.updated_at <= public.body_measurements.last_imported_at;
    end if;
    if nullif(item->>'water_l', '') is not null then
      insert into public.hydration_entries (user_id, logged_on, amount_ml, legacy_key, last_imported_at, import_batch_id)
      values (
        p_user, (item->>'log_date')::date, round((item->>'water_l')::numeric * 1000, 1),
        'water|' || (item->>'log_date'), now(), batch
      )
      on conflict (user_id, legacy_key) do update
        set amount_ml = excluded.amount_ml, last_imported_at = now(), import_batch_id = excluded.import_batch_id
        where public.hydration_entries.last_imported_at is null
           or public.hydration_entries.updated_at <= public.hydration_entries.last_imported_at;
    end if;
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_plan->'workoutLogs', '[]'::jsonb))
  loop
    legacy := item->>'legacy_key';
    if item->>'workout_date' is null then
      raise exception 'workout % has no date', legacy;
    end if;
    parent := (ids->>(item->>'split_legacy_key'))::uuid;
    select id into existing_id from public.workout_logs where user_id = p_user and legacy_key = legacy;
    if existing_id is null then
      existing_id := gen_random_uuid();
      insert into public.workout_logs (id, user_id, split_id, workout_date, note, legacy_key, last_imported_at, import_batch_id)
      values (existing_id, p_user, parent, (item->>'workout_date')::date, coalesce(item->>'note', ''), legacy, now(), batch);
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'workout_logs', existing_id, 'insert', null, n);
      created_n := created_n + 1;
    end if;
    ids := ids || jsonb_build_object(legacy, existing_id);
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_plan->'exerciseLogs', '[]'::jsonb))
  loop
    legacy := item->>'legacy_key';
    parent := (ids->>(item->>'workout_legacy_key'))::uuid;
    existing_id := (ids->>(item->>'exercise_legacy_key'))::uuid;
    if parent is null or existing_id is null then
      raise exception 'exercise log % is missing its workout or exercise', legacy;
    end if;
    if not exists (select 1 from public.exercise_logs where user_id = p_user and legacy_key = legacy) then
      insert into public.exercise_logs (
        user_id, workout_log_id, exercise_id, exercise_name, completed, legacy_key, last_imported_at, import_batch_id
      )
      select p_user, parent, existing_id, coalesce(e.name, ''), coalesce((item->>'completed')::boolean, false),
        legacy, now(), batch
      from public.exercises e where e.id = existing_id;
      created_n := created_n + 1;
    end if;
  end loop;

  if p_prune then
    for old in
      select id, legacy_key, updated_at, last_imported_at, to_jsonb(public.meal_entries.*) as before_row
      from public.meal_entries
      where user_id = p_user and legacy_key is not null
    loop
      if seen_meals ? old.legacy_key then continue; end if;
      if old.last_imported_at is null or old.updated_at > old.last_imported_at then continue; end if;
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'meal_entries', old.id, 'delete', old.before_row, n);
      delete from public.meal_entries where id = old.id;
      pruned_n := pruned_n + 1;
    end loop;
  end if;

  return jsonb_build_object(
    'batchId', batch,
    'created', created_n,
    'updated', updated_n,
    'skipped', skipped_n,
    'pruned', pruned_n
  );
end;
$$;

create or replace function public.rollback_import(p_batch uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
  status text;
  change record;
  removed int := 0;
  restored int := 0;
  kept int := 0;
begin
  perform public._import_server_only();
  select user_id, import_batches.status into owner, status
  from public.import_batches where id = p_batch;
  if owner is null then
    raise exception 'Unknown import batch';
  end if;
  if status = 'rolled_back' then
    raise exception 'That import was already rolled back';
  end if;

  for change in
    select * from public.import_changes where batch_id = p_batch order by n desc
  loop
    if change.op = 'insert' then
      if change.entity = 'meal_entries' then
        delete from public.meal_entries
        where id = change.row_id and user_id = owner
          and (last_imported_at is null or updated_at <= last_imported_at);
      elsif change.entity = 'foods' then
        delete from public.foods
        where id = change.row_id and user_id = owner
          and (last_imported_at is null or updated_at <= last_imported_at);
      elsif change.entity = 'daily_logs' then
        delete from public.daily_logs
        where id = change.row_id and user_id = owner
          and (last_imported_at is null or updated_at <= last_imported_at);
      elsif change.entity = 'macro_targets' then
        delete from public.macro_targets
        where id = change.row_id and user_id = owner
          and (last_imported_at is null or updated_at <= last_imported_at);
      elsif change.entity = 'splits' then
        delete from public.splits
        where id = change.row_id and user_id = owner
          and (last_imported_at is null or updated_at <= last_imported_at);
      elsif change.entity = 'split_days' then
        delete from public.split_days
        where id = change.row_id and user_id = owner
          and (last_imported_at is null or updated_at <= last_imported_at);
      elsif change.entity = 'exercises' then
        delete from public.exercises
        where id = change.row_id and user_id = owner
          and (last_imported_at is null or updated_at <= last_imported_at);
      elsif change.entity = 'workout_logs' then
        delete from public.workout_logs
        where id = change.row_id and user_id = owner
          and (last_imported_at is null or updated_at <= last_imported_at);
      else
        kept := kept + 1;
        continue;
      end if;
      if found then removed := removed + 1; else kept := kept + 1; end if;
    elsif change.op = 'update' and change.before_row is not null then
      if change.entity = 'foods' then
        update public.foods f set
          name = b.name, brand = b.brand, calories = b.calories, protein = b.protein,
          carbs = b.carbs, fat = b.fat, last_imported_at = b.last_imported_at, updated_at = b.updated_at
        from jsonb_populate_record(null::public.foods, change.before_row) as b
        where f.id = change.row_id and f.user_id = owner
          and (f.last_imported_at is null or f.updated_at <= f.last_imported_at);
      elsif change.entity = 'meal_entries' then
        update public.meal_entries f set
          name = b.name, calories = b.calories, protein = b.protein, carbs = b.carbs, fat = b.fat,
          last_imported_at = b.last_imported_at, updated_at = b.updated_at
        from jsonb_populate_record(null::public.meal_entries, change.before_row) as b
        where f.id = change.row_id and f.user_id = owner
          and (f.last_imported_at is null or f.updated_at <= f.last_imported_at);
      else
        kept := kept + 1;
        continue;
      end if;
      if found then restored := restored + 1; else kept := kept + 1; end if;
    elsif change.op = 'delete' and change.before_row is not null then
      if change.entity = 'meal_entries' then
        insert into public.meal_entries
        select * from jsonb_populate_record(null::public.meal_entries, change.before_row);
      end if;
      restored := restored + 1;
    end if;
  end loop;

  update public.import_batches
  set status = 'rolled_back', rolled_back_at = now()
  where id = p_batch;

  return jsonb_build_object('removed', removed, 'restored', restored, 'kept', kept);
end;
$$;

revoke all on function public.apply_import(uuid, jsonb, boolean, boolean) from public, anon, authenticated;
revoke all on function public.rollback_import(uuid) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    grant execute on function public.apply_import(uuid, jsonb, boolean, boolean) to service_role;
    grant execute on function public.rollback_import(uuid) to service_role;
  end if;
end $$;

commit;
