-- Fix the live import: write Abs & Extras, report each table, and let the
-- secret key read rows for the dry-run diff.
-- Safe to run once on the project that already has 0001 and 0002.
-- It does not delete data. No passwords, URLs, or API keys.

begin;

-- service_role bypasses row level security, but it still needs a table grant.
-- 0002 revoked the public grant and only gave authenticated access, so the
-- dry-run diff received "permission denied". Users are unchanged.
grant select on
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
  public.import_changes
to service_role;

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
  pair record;
  planned int;
  present int;
  tables jsonb := '{}'::jsonb;
  created_here int;
  updated_here int;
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


  for item in select value from jsonb_array_elements(coalesce(p_plan->'extraBlocks', '[]'::jsonb))
  loop
    legacy := item->>'legacy_key';
    if legacy is null or legacy = '' then
      raise exception 'extra block is missing a stable id';
    end if;
    select id, updated_at, last_imported_at, to_jsonb(b)
      into existing_id, existing_updated, existing_imported, before_row
    from public.extra_blocks b where b.user_id = p_user and b.legacy_key = legacy;
    if existing_id is not null and existing_imported is not null and existing_updated > existing_imported then
      skipped_n := skipped_n + 1;
      ids := ids || jsonb_build_object(legacy, existing_id);
      continue;
    end if;
    if existing_id is null then
      existing_id := gen_random_uuid();
      insert into public.extra_blocks (id, user_id, title, kind, sort_order, section_banner, legacy_key, last_imported_at, import_batch_id)
      values (
        existing_id, p_user, coalesce(item->>'title', ''),
        case when item->>'kind' = 'checks' then 'checks' else 'info' end,
        coalesce((item->>'sort_order')::int, 0), coalesce(item->>'section_banner', ''),
        legacy, now(), batch
      );
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'extra_blocks', existing_id, 'insert', null, n);
      created_n := created_n + 1;
    else
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'extra_blocks', existing_id, 'update', before_row, n);
      update public.extra_blocks set
        title = coalesce(item->>'title', ''),
        kind = case when item->>'kind' = 'checks' then 'checks' else 'info' end,
        sort_order = coalesce((item->>'sort_order')::int, 0),
        section_banner = coalesce(item->>'section_banner', ''),
        last_imported_at = now(),
        import_batch_id = batch
      where id = existing_id;
      updated_n := updated_n + 1;
    end if;
    ids := ids || jsonb_build_object(legacy, existing_id);
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_plan->'extraItems', '[]'::jsonb))
  loop
    legacy := item->>'legacy_key';
    parent := (ids->>(item->>'block_legacy_key'))::uuid;
    if parent is null then
      raise exception 'extra item % has no block', legacy;
    end if;
    select id, updated_at, last_imported_at, to_jsonb(i)
      into existing_id, existing_updated, existing_imported, before_row
    from public.extra_items i where i.user_id = p_user and i.legacy_key = legacy;
    if existing_id is not null and existing_imported is not null and existing_updated > existing_imported then
      skipped_n := skipped_n + 1;
      ids := ids || jsonb_build_object(legacy, existing_id);
      continue;
    end if;
    if existing_id is null then
      existing_id := gen_random_uuid();
      insert into public.extra_items (id, user_id, block_id, name, meta, note, sort_order, legacy_key, last_imported_at, import_batch_id)
      values (
        existing_id, p_user, parent, item->>'name', coalesce(item->>'meta', ''), coalesce(item->>'note', ''),
        coalesce((item->>'sort_order')::int, 0), legacy, now(), batch
      );
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'extra_items', existing_id, 'insert', null, n);
      created_n := created_n + 1;
    else
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'extra_items', existing_id, 'update', before_row, n);
      update public.extra_items set
        block_id = parent,
        name = item->>'name',
        meta = coalesce(item->>'meta', ''),
        note = coalesce(item->>'note', ''),
        sort_order = coalesce((item->>'sort_order')::int, 0),
        last_imported_at = now(),
        import_batch_id = batch
      where id = existing_id;
      updated_n := updated_n + 1;
    end if;
    ids := ids || jsonb_build_object(legacy, existing_id);
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_plan->'extraChecks', '[]'::jsonb))
  loop
    legacy := item->>'legacy_key';
    parent := (ids->>(item->>'item_legacy_key'))::uuid;
    if parent is null then
      raise exception 'extra check % has no item', legacy;
    end if;
    if item->>'weekday' is null then
      raise exception 'extra check % has no weekday', legacy;
    end if;
    select id, updated_at, last_imported_at, to_jsonb(c)
      into existing_id, existing_updated, existing_imported, before_row
    from public.extra_checks c where c.user_id = p_user and c.legacy_key = legacy;
    if existing_id is not null and existing_imported is not null and existing_updated > existing_imported then
      skipped_n := skipped_n + 1;
      continue;
    end if;
    if existing_id is null then
      existing_id := gen_random_uuid();
      insert into public.extra_checks (id, user_id, item_id, weekday, done, legacy_key, last_imported_at, import_batch_id)
      values (
        existing_id, p_user, parent, (item->>'weekday')::smallint,
        coalesce((item->>'done')::boolean, false), legacy, now(), batch
      );
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'extra_checks', existing_id, 'insert', null, n);
      created_n := created_n + 1;
    else
      n := n + 1;
      insert into public.import_changes (batch_id, user_id, entity, row_id, op, before_row, n)
      values (batch, p_user, 'extra_checks', existing_id, 'update', before_row, n);
      update public.extra_checks set
        item_id = parent,
        weekday = (item->>'weekday')::smallint,
        done = coalesce((item->>'done')::boolean, false),
        last_imported_at = now(),
        import_batch_id = batch
      where id = existing_id;
      updated_n := updated_n + 1;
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


  tables := '{}'::jsonb;
  for pair in
    select * from (values
      ('macroTargets', 'macro_targets'),
      ('foods', 'foods'),
      ('mealEntries', 'meal_entries'),
      ('dailyLogs', 'daily_logs'),
      ('splits', 'splits'),
      ('splitDays', 'split_days'),
      ('exercises', 'exercises'),
      ('workoutLogs', 'workout_logs'),
      ('exerciseLogs', 'exercise_logs'),
      ('extraBlocks', 'extra_blocks'),
      ('extraItems', 'extra_items'),
      ('extraChecks', 'extra_checks')
    ) as listed(plan_key, table_name)
  loop
    execute format(
      'select count(distinct item->>''legacy_key'') from jsonb_array_elements(coalesce($1->%L, ''[]''::jsonb)) item',
      pair.plan_key
    ) into planned using p_plan;
    execute format(
      'select count(*)::int from public.%I src where src.user_id = $1 and src.legacy_key in (select item->>''legacy_key'' from jsonb_array_elements(coalesce($2->%L, ''[]''::jsonb)) item)',
      pair.table_name, pair.plan_key
    ) into present using p_user, p_plan;
    if present is distinct from planned then
      raise exception '% planned % distinct rows but % are stored', pair.table_name, planned, present;
    end if;
    select count(*) filter (where op = 'insert')::int, count(*) filter (where op = 'update')::int
      into created_here, updated_here
    from public.import_changes
    where batch_id = batch and entity = pair.table_name and op in ('insert', 'update');
    tables := tables || jsonb_build_object(pair.table_name, jsonb_build_object(
      'planned', planned,
      'present', present,
      'created', coalesce(created_here, 0),
      'updated', coalesce(updated_here, 0)
    ));
  end loop;

  return jsonb_build_object(
    'batchId', batch,
    'created', created_n,
    'updated', updated_n,
    'skipped', skipped_n,
    'pruned', pruned_n,
    'tables', tables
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
      elsif change.entity = 'extra_checks' then
        delete from public.extra_checks
        where id = change.row_id and user_id = owner
          and (last_imported_at is null or updated_at <= last_imported_at);
      elsif change.entity = 'extra_items' then
        delete from public.extra_items
        where id = change.row_id and user_id = owner
          and (last_imported_at is null or updated_at <= last_imported_at);
      elsif change.entity = 'extra_blocks' then
        delete from public.extra_blocks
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
grant execute on function public.apply_import(uuid, jsonb, boolean, boolean) to service_role;
grant execute on function public.rollback_import(uuid) to service_role;

commit;
