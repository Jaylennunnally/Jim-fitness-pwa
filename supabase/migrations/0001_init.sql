-- JIM fitness, first database.
-- Paste this whole file into the Supabase SQL editor and run it once,
-- or apply it with the Supabase CLI (`supabase db push`) after you link the project.
-- It has no passwords, URLs, or API keys.
-- The Google Sheet / Apps Script app keeps working. This file only adds tables.

begin;

-- ---------------------------------------------------------------------------
-- Shared triggers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Signed-in users always write as themselves.
-- The import script uses the secret key, where auth.uid() is null, and passes
-- the user id it was given.
create or replace function public.force_user_id()
returns trigger
language plpgsql
set search_path = public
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
set search_path = public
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

-- A new Auth user (email, and later Sign in with Apple) gets a profile row.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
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

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is
  'One row per signed-in person. id matches auth.users.';

create trigger profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create trigger profiles_force_id
  before insert or update on public.profiles
  for each row execute function public.force_profile_id();

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- macro_targets: calories and macros from an effective date forward
-- ---------------------------------------------------------------------------

create table public.macro_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  effective_date date not null,
  calories numeric not null check (calories >= 0),
  protein numeric not null check (protein >= 0),
  carbs numeric not null check (carbs >= 0),
  fat numeric not null check (fat >= 0),
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, effective_date),
  unique (user_id, legacy_key)
);

comment on table public.macro_targets is
  'Daily calorie and macro goals. The row with the latest effective_date on or before a day is the goal for that day.';

create index macro_targets_user_date_idx
  on public.macro_targets (user_id, effective_date desc);

-- ---------------------------------------------------------------------------
-- foods: reusable library, macros are for one serving
-- ---------------------------------------------------------------------------

create table public.foods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  brand text not null default '',
  serving_label text,
  calories numeric not null default 0 check (calories >= 0),
  protein numeric not null default 0 check (protein >= 0),
  carbs numeric not null default 0 check (carbs >= 0),
  fat numeric not null default 0 check (fat >= 0),
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, legacy_key)
);

comment on table public.foods is
  'Foods this person can log again. Calories and macros are for one serving.';

create index foods_user_name_idx on public.foods (user_id, name);

-- ---------------------------------------------------------------------------
-- meal_entries: one logged food on a day. Macros are a snapshot of that log.
-- ---------------------------------------------------------------------------

create table public.meal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  eaten_on date not null,
  meal_slot text not null default 'Other',
  food_id uuid references public.foods (id) on delete set null,
  name text not null,
  brand text not null default '',
  servings numeric not null default 1 check (servings > 0),
  calories numeric not null default 0,
  protein numeric not null default 0,
  carbs numeric not null default 0,
  fat numeric not null default 0,
  source text not null default 'app' check (source in ('app', 'ai', 'import')),
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, legacy_key)
);

comment on table public.meal_entries is
  'What was eaten. calories/protein/carbs/fat are the snapshot for this log (already multiplied by servings). source is app, ai, or import.';

create index meal_entries_user_day_idx on public.meal_entries (user_id, eaten_on);
create index meal_entries_food_idx on public.meal_entries (food_id);

-- ---------------------------------------------------------------------------
-- daily_logs: weight and water, which the current app already records
-- ---------------------------------------------------------------------------

create table public.daily_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  log_date date not null,
  weight_lb numeric,
  water_l numeric,
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, log_date),
  unique (user_id, legacy_key)
);

comment on table public.daily_logs is
  'One row per person per day for body weight (lb) and water (liters).';

create index daily_logs_user_date_idx on public.daily_logs (user_id, log_date);

-- ---------------------------------------------------------------------------
-- splits, days, exercises
-- ---------------------------------------------------------------------------

create table public.splits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  mode text not null check (mode in ('semester', 'break')),
  is_active boolean not null default false,
  banner text not null default '',
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, mode),
  unique (user_id, legacy_key)
);

comment on table public.splits is
  'A weekly plan. mode is semester or break. The phone still remembers which one is showing.';

create index splits_user_idx on public.splits (user_id);

create table public.split_days (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  split_id uuid not null references public.splits (id) on delete cascade,
  weekday smallint check (weekday between 1 and 7),
  sort_order int not null default 0,
  title text not null default '',
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, legacy_key)
);

comment on table public.split_days is
  'A day in a split. weekday 1 is Monday through 7 Sunday. title is the focus, such as Heavy Legs.';

create index split_days_split_idx on public.split_days (split_id, sort_order);
create unique index split_days_split_weekday_idx
  on public.split_days (split_id, weekday) where weekday is not null;

create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  split_day_id uuid not null references public.split_days (id) on delete cascade,
  name text not null,
  sets int check (sets is null or sets >= 0),
  reps text,
  target_weight numeric,
  sets_label text not null default '',
  rest text not null default '',
  notes text not null default '',
  number_label text not null default '',
  sort_order int not null default 0,
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, legacy_key)
);

comment on table public.exercises is
  'An exercise on a split day. sets, reps, and target_weight are the prescription. sets_label keeps the sheet text such as 4x8-10.';

create index exercises_day_idx on public.exercises (split_day_id, sort_order);
create unique index exercises_day_order_idx on public.exercises (split_day_id, sort_order);

-- ---------------------------------------------------------------------------
-- workout_logs and exercise_logs: checks, weight, and reps actually done
-- ---------------------------------------------------------------------------

create table public.workout_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  split_id uuid not null references public.splits (id) on delete cascade,
  workout_date date not null,
  note text not null default '',
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, split_id, workout_date),
  unique (user_id, legacy_key)
);

comment on table public.workout_logs is
  'One training day for one split. Exercise checks live on exercise_logs.';

create index workout_logs_user_date_idx on public.workout_logs (user_id, workout_date);

create table public.exercise_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  workout_log_id uuid not null references public.workout_logs (id) on delete cascade,
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  completed boolean not null default false,
  weight_done numeric,
  reps_done text,
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workout_log_id, exercise_id),
  unique (user_id, legacy_key)
);

comment on table public.exercise_logs is
  'What was actually done for one exercise on one workout day, including the check mark.';

create index exercise_logs_exercise_idx on public.exercise_logs (exercise_id);
create index exercise_logs_workout_idx on public.exercise_logs (workout_log_id);

-- ---------------------------------------------------------------------------
-- reminders
-- ---------------------------------------------------------------------------

create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  label text not null default 'Reminder',
  remind_time time not null,
  enabled boolean not null default true,
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, legacy_key)
);

comment on table public.reminders is
  'A reminder time for this person. enabled turns it on or off. The phone card is not wired up yet.';

create index reminders_user_idx on public.reminders (user_id, enabled);

-- ---------------------------------------------------------------------------
-- extras (Abs & Extras on the sheet). Kept so My Split still round-trips.
-- ---------------------------------------------------------------------------

create table public.extra_blocks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default '',
  kind text not null default 'info' check (kind in ('checks', 'info')),
  sort_order int not null default 0,
  section_banner text not null default '',
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, legacy_key)
);

comment on table public.extra_blocks is
  'A small block under My Split, such as abs. kind checks has weekday boxes. kind info is text only.';

create index extra_blocks_user_idx on public.extra_blocks (user_id, sort_order);

create table public.extra_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  block_id uuid not null references public.extra_blocks (id) on delete cascade,
  name text not null,
  meta text not null default '',
  note text not null default '',
  sort_order int not null default 0,
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, legacy_key)
);

create index extra_items_block_idx on public.extra_items (block_id, sort_order);
create unique index extra_items_block_order_idx on public.extra_items (block_id, sort_order);

create table public.extra_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id uuid not null references public.extra_items (id) on delete cascade,
  weekday smallint not null check (weekday between 1 and 7),
  done boolean not null default false,
  legacy_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (item_id, weekday),
  unique (user_id, legacy_key)
);

comment on table public.extra_checks is
  'The weekday checkbox on an extra item. weekday 1 is Monday through 7 Sunday.';

create index extra_checks_item_idx on public.extra_checks (item_id);

-- ---------------------------------------------------------------------------
-- updated_at + user_id triggers on every user-owned table
-- ---------------------------------------------------------------------------

create trigger macro_targets_updated_at before update on public.macro_targets
  for each row execute function public.set_updated_at();
create trigger macro_targets_force_user before insert or update on public.macro_targets
  for each row execute function public.force_user_id();

create trigger foods_updated_at before update on public.foods
  for each row execute function public.set_updated_at();
create trigger foods_force_user before insert or update on public.foods
  for each row execute function public.force_user_id();

create trigger meal_entries_updated_at before update on public.meal_entries
  for each row execute function public.set_updated_at();
create trigger meal_entries_force_user before insert or update on public.meal_entries
  for each row execute function public.force_user_id();

create trigger daily_logs_updated_at before update on public.daily_logs
  for each row execute function public.set_updated_at();
create trigger daily_logs_force_user before insert or update on public.daily_logs
  for each row execute function public.force_user_id();

create trigger splits_updated_at before update on public.splits
  for each row execute function public.set_updated_at();
create trigger splits_force_user before insert or update on public.splits
  for each row execute function public.force_user_id();

create trigger split_days_updated_at before update on public.split_days
  for each row execute function public.set_updated_at();
create trigger split_days_force_user before insert or update on public.split_days
  for each row execute function public.force_user_id();

create trigger exercises_updated_at before update on public.exercises
  for each row execute function public.set_updated_at();
create trigger exercises_force_user before insert or update on public.exercises
  for each row execute function public.force_user_id();

create trigger workout_logs_updated_at before update on public.workout_logs
  for each row execute function public.set_updated_at();
create trigger workout_logs_force_user before insert or update on public.workout_logs
  for each row execute function public.force_user_id();

create trigger exercise_logs_updated_at before update on public.exercise_logs
  for each row execute function public.set_updated_at();
create trigger exercise_logs_force_user before insert or update on public.exercise_logs
  for each row execute function public.force_user_id();

create trigger reminders_updated_at before update on public.reminders
  for each row execute function public.set_updated_at();
create trigger reminders_force_user before insert or update on public.reminders
  for each row execute function public.force_user_id();

create trigger extra_blocks_updated_at before update on public.extra_blocks
  for each row execute function public.set_updated_at();
create trigger extra_blocks_force_user before insert or update on public.extra_blocks
  for each row execute function public.force_user_id();

create trigger extra_items_updated_at before update on public.extra_items
  for each row execute function public.set_updated_at();
create trigger extra_items_force_user before insert or update on public.extra_items
  for each row execute function public.force_user_id();

create trigger extra_checks_updated_at before update on public.extra_checks
  for each row execute function public.set_updated_at();
create trigger extra_checks_force_user before insert or update on public.extra_checks
  for each row execute function public.force_user_id();

-- ---------------------------------------------------------------------------
-- Row Level Security. A person can only see and edit their own rows.
-- The secret / service_role key bypasses these policies. The anon and
-- publishable keys do not.
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.macro_targets enable row level security;
alter table public.foods enable row level security;
alter table public.meal_entries enable row level security;
alter table public.daily_logs enable row level security;
alter table public.splits enable row level security;
alter table public.split_days enable row level security;
alter table public.exercises enable row level security;
alter table public.workout_logs enable row level security;
alter table public.exercise_logs enable row level security;
alter table public.reminders enable row level security;
alter table public.extra_blocks enable row level security;
alter table public.extra_items enable row level security;
alter table public.extra_checks enable row level security;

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
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (
      food_id is null
      or exists (
        select 1 from public.foods f
        where f.id = food_id and f.user_id = (select auth.uid())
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
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.splits s
      where s.id = split_id and s.user_id = (select auth.uid())
    )
  );

create policy exercises_own on public.exercises
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.split_days d
      where d.id = split_day_id and d.user_id = (select auth.uid())
    )
  );

create policy workout_logs_own on public.workout_logs
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.splits s
      where s.id = split_id and s.user_id = (select auth.uid())
    )
  );

create policy exercise_logs_own on public.exercise_logs
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.workout_logs w
      where w.id = workout_log_id and w.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.exercises e
      where e.id = exercise_id and e.user_id = (select auth.uid())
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
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.extra_blocks b
      where b.id = block_id and b.user_id = (select auth.uid())
    )
  );

create policy extra_checks_own on public.extra_checks
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.extra_items i
      where i.id = item_id and i.user_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- daily_summary: eaten totals next to the goal that was in effect that day.
-- security_invoker makes the view obey the table policies above.
-- ---------------------------------------------------------------------------

create or replace view public.daily_summary
with (security_invoker = true) as
with days as (
  select user_id, eaten_on as day from public.meal_entries
  union
  select user_id, log_date as day from public.daily_logs
),
totals as (
  select
    user_id,
    eaten_on as day,
    coalesce(sum(calories), 0) as calories,
    coalesce(sum(protein), 0) as protein,
    coalesce(sum(carbs), 0) as carbs,
    coalesce(sum(fat), 0) as fat,
    count(*)::int as entries
  from public.meal_entries
  group by user_id, eaten_on
)
select
  d.user_id,
  d.day,
  coalesce(t.calories, 0) as calories,
  coalesce(t.protein, 0) as protein,
  coalesce(t.carbs, 0) as carbs,
  coalesce(t.fat, 0) as fat,
  coalesce(t.entries, 0) as entries,
  mt.calories as target_calories,
  mt.protein as target_protein,
  mt.carbs as target_carbs,
  mt.fat as target_fat,
  mt.effective_date as target_effective_date,
  case
    when mt.calories is null then null
    else mt.calories - coalesce(t.calories, 0)
  end as calories_remaining
from days d
left join totals t
  on t.user_id = d.user_id and t.day = d.day
left join lateral (
  select calories, protein, carbs, fat, effective_date
  from public.macro_targets
  where user_id = d.user_id and effective_date <= d.day
  order by effective_date desc
  limit 1
) mt on true;

comment on view public.daily_summary is
  'Per day: calories and macros eaten, the goal in effect, and calories remaining.';

-- ---------------------------------------------------------------------------
-- Grants. anon (and the publishable key before sign-in) gets nothing.
-- authenticated gets their own rows, still filtered by the policies above.
-- ---------------------------------------------------------------------------

grant usage on schema public to authenticated;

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
  public.extra_checks
to authenticated;

grant select on public.daily_summary to authenticated;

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
  public.extra_checks
from anon, public;

revoke all on table public.daily_summary from anon, public;

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.force_user_id() from public, anon, authenticated;
revoke all on function public.force_profile_id() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;

commit;
