-- Direct logging for a signed-in assistant, plus account deletion.
-- Paste this whole file into the Supabase SQL editor and run it once.
-- Running it again is safe. It does not create tables named goals or food_logs.
-- No passwords, URLs, or API keys.
--
-- Logging functions are security invoker: the caller's JWT is the user, and
-- Row Level Security still applies. A retry with the same client_mutation_id
-- returns the first row and does not insert a second one.
-- delete_own_account is security definer only so the signed-in person can
-- remove their own auth.users row. It never takes a user id argument.

begin;

-- Account deletion cascades through user-owned rows. The audit trigger must
-- not fail if the auth user is already gone.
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
  begin
    insert into public.audit_log (user_id, action, entity, row_id)
    values (uid, tg_op, tg_table_name, rid);
  exception
    when foreign_key_violation then
      null;
  end;
  return coalesce(new, old);
end;
$$;

revoke all on function public.audit_row() from public, anon, authenticated;

create or replace function public._require_signed_in()
returns uuid
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in required';
  end if;
  return me;
end;
$$;

create or replace function public._clean_mutation_id(p_client_mutation_id text)
returns text
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  cleaned text := nullif(btrim(coalesce(p_client_mutation_id, '')), '');
begin
  if cleaned is null then
    return null;
  end if;
  if char_length(cleaned) > 80 then
    raise exception 'client_mutation_id is too long';
  end if;
  return cleaned;
end;
$$;

create or replace function public.get_daily_summary(p_day date default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  me uuid := public._require_signed_in();
  on_day date := coalesce(p_day, current_date);
  summary public.daily_summary%rowtype;
  water numeric;
  weight numeric;
begin
  select * into summary
  from public.daily_summary
  where daily_summary.user_id = me and daily_summary.day = on_day;

  select daily_logs.water_l, daily_logs.weight_lb
    into water, weight
  from public.daily_logs
  where daily_logs.user_id = me and daily_logs.log_date = on_day;

  return jsonb_build_object(
    'day', on_day,
    'calories', coalesce(summary.calories, 0),
    'protein', coalesce(summary.protein, 0),
    'carbs', coalesce(summary.carbs, 0),
    'fat', coalesce(summary.fat, 0),
    'entries', coalesce(summary.entries, 0),
    'target_calories', summary.target_calories,
    'target_protein', summary.target_protein,
    'target_carbs', summary.target_carbs,
    'target_fat', summary.target_fat,
    'calories_remaining', summary.calories_remaining,
    'water_l', water,
    'weight_lb', weight
  );
end;
$$;

create or replace function public.search_foods(p_query text, p_limit int default 20)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  me uuid := public._require_signed_in();
  q text := btrim(coalesce(p_query, ''));
  cap int := greatest(1, least(coalesce(p_limit, 20), 50));
begin
  if q = '' then
    raise exception 'Type a food name first';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', foods.id,
      'name', foods.name,
      'brand', foods.brand,
      'serving_label', foods.serving_label,
      'calories', foods.calories,
      'protein', foods.protein,
      'carbs', foods.carbs,
      'fat', foods.fat
    ) order by foods.name)
    from (
      select *
      from public.foods
      where user_id = me
        and archived_at is null
        and (
          name ilike '%' || q || '%'
          or brand ilike '%' || q || '%'
        )
      order by name
      limit cap
    ) foods
  ), '[]'::jsonb);
end;
$$;

create or replace function public.log_meal(
  p_eaten_on date,
  p_name text,
  p_calories numeric,
  p_protein numeric default 0,
  p_carbs numeric default 0,
  p_fat numeric default 0,
  p_meal_slot text default 'Other',
  p_servings numeric default 1,
  p_brand text default '',
  p_food_id uuid default null,
  p_client_mutation_id text default null
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  me uuid := public._require_signed_in();
  mutation text := public._clean_mutation_id(p_client_mutation_id);
  existing public.meal_entries%rowtype;
  saved public.meal_entries%rowtype;
  meal_name text := btrim(coalesce(p_name, ''));
  slot text := btrim(coalesce(p_meal_slot, 'Other'));
begin
  if p_eaten_on is null then
    raise exception 'A date is required';
  end if;
  if meal_name = '' or char_length(meal_name) > 200 then
    raise exception 'Name is required';
  end if;
  if slot = '' or char_length(slot) > 40 then
    raise exception 'Meal is required';
  end if;
  if mutation is not null then
    select * into existing
    from public.meal_entries
    where user_id = me and client_mutation_id = mutation;
    if found then
      return jsonb_build_object(
        'id', existing.id,
        'replayed', true,
        'eaten_on', existing.eaten_on,
        'name', existing.name,
        'calories', existing.calories
      );
    end if;
  end if;

  insert into public.meal_entries (
    user_id, eaten_on, meal_slot, food_id, name, brand, servings,
    calories, protein, carbs, fat, source, client_mutation_id
  ) values (
    me, p_eaten_on, slot, p_food_id, meal_name, coalesce(p_brand, ''),
    coalesce(p_servings, 1), coalesce(p_calories, 0), coalesce(p_protein, 0),
    coalesce(p_carbs, 0), coalesce(p_fat, 0), 'ai', mutation
  )
  returning * into saved;

  return jsonb_build_object(
    'id', saved.id,
    'replayed', false,
    'eaten_on', saved.eaten_on,
    'name', saved.name,
    'calories', saved.calories
  );
exception
  when unique_violation then
    if mutation is null then
      raise;
    end if;
    select * into existing
    from public.meal_entries
    where user_id = me and client_mutation_id = mutation;
    if not found then
      raise;
    end if;
    return jsonb_build_object(
      'id', existing.id,
      'replayed', true,
      'eaten_on', existing.eaten_on,
      'name', existing.name,
      'calories', existing.calories
    );
end;
$$;

create or replace function public.log_water(
  p_logged_on date,
  p_amount_l numeric,
  p_client_mutation_id text default null
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  me uuid := public._require_signed_in();
  mutation text := public._clean_mutation_id(p_client_mutation_id);
  existing public.hydration_entries%rowtype;
  saved public.hydration_entries%rowtype;
  amount_ml numeric := round(coalesce(p_amount_l, 0) * 1000, 1);
  day_water numeric;
begin
  if p_logged_on is null then
    raise exception 'A date is required';
  end if;
  if amount_ml <= 0 or amount_ml > 10000 then
    raise exception 'Water amount is out of range';
  end if;
  if mutation is not null then
    select * into existing
    from public.hydration_entries
    where user_id = me and client_mutation_id = mutation;
    if found then
      select water_l into day_water from public.daily_logs where user_id = me and log_date = p_logged_on;
      return jsonb_build_object('id', existing.id, 'replayed', true, 'water_l', day_water);
    end if;
  end if;

  insert into public.hydration_entries (user_id, logged_on, amount_ml, client_mutation_id)
  values (me, p_logged_on, amount_ml, mutation)
  returning * into saved;

  insert into public.daily_logs (user_id, log_date, water_l)
  values (me, p_logged_on, round(amount_ml / 1000, 3))
  on conflict (user_id, log_date) do update
    set water_l = coalesce(public.daily_logs.water_l, 0) + excluded.water_l
  returning water_l into day_water;

  return jsonb_build_object('id', saved.id, 'replayed', false, 'water_l', day_water);
exception
  when unique_violation then
    if mutation is null then
      raise;
    end if;
    select * into existing
    from public.hydration_entries
    where user_id = me and client_mutation_id = mutation;
    if not found then
      raise;
    end if;
    select water_l into day_water from public.daily_logs where user_id = me and log_date = p_logged_on;
    return jsonb_build_object('id', existing.id, 'replayed', true, 'water_l', day_water);
end;
$$;

create or replace function public.log_weight(
  p_measured_on date,
  p_weight_lb numeric
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  me uuid := public._require_signed_in();
  kg numeric;
begin
  if p_measured_on is null then
    raise exception 'A date is required';
  end if;
  if p_weight_lb is null or p_weight_lb <= 0 or p_weight_lb > 1100 then
    raise exception 'Weight is out of range';
  end if;
  kg := round(p_weight_lb / 2.2046226218, 3);

  insert into public.daily_logs (user_id, log_date, weight_lb, weight_kg)
  values (me, p_measured_on, p_weight_lb, kg)
  on conflict (user_id, log_date) do update
    set weight_lb = excluded.weight_lb,
        weight_kg = excluded.weight_kg;

  insert into public.body_measurements (user_id, measured_on, weight_kg)
  values (me, p_measured_on, kg);

  return jsonb_build_object(
    'day', p_measured_on,
    'weight_lb', p_weight_lb,
    'weight_kg', kg
  );
end;
$$;

create or replace function public.log_exercise_set(
  p_exercise_id uuid,
  p_set_no int,
  p_workout_date date,
  p_weight_kg numeric default null,
  p_reps numeric default null,
  p_completed boolean default true,
  p_client_mutation_id text default null
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  me uuid := public._require_signed_in();
  mutation text := public._clean_mutation_id(p_client_mutation_id);
  existing public.set_logs%rowtype;
  saved public.set_logs%rowtype;
  exercise_name text;
  split uuid;
  workout uuid;
begin
  if p_exercise_id is null or p_workout_date is null then
    raise exception 'Exercise and date are required';
  end if;
  if p_set_no is null or p_set_no < 1 then
    raise exception 'Set number is required';
  end if;
  if mutation is not null then
    select * into existing
    from public.set_logs
    where user_id = me and client_mutation_id = mutation;
    if found then
      return jsonb_build_object('id', existing.id, 'replayed', true, 'set_no', existing.set_no);
    end if;
  end if;

  select exercises.name, split_days.split_id
    into exercise_name, split
  from public.exercises
  join public.split_days on split_days.id = exercises.split_day_id
  where exercises.id = p_exercise_id and exercises.user_id = me;
  if exercise_name is null then
    raise exception 'That exercise is not in your plan';
  end if;

  select id into workout
  from public.workout_logs
  where user_id = me and workout_date = p_workout_date and split_id = split
  order by created_at
  limit 1;
  if workout is null then
    insert into public.workout_logs (user_id, split_id, workout_date)
    values (me, split, p_workout_date)
    returning id into workout;
  end if;

  insert into public.set_logs (
    user_id, workout_log_id, exercise_id, exercise_name, set_no,
    weight_kg, reps, completed, client_mutation_id
  ) values (
    me, workout, p_exercise_id, exercise_name, p_set_no,
    p_weight_kg, p_reps, coalesce(p_completed, true), mutation
  )
  returning * into saved;

  return jsonb_build_object(
    'id', saved.id,
    'replayed', false,
    'set_no', saved.set_no,
    'workout_log_id', workout
  );
exception
  when unique_violation then
    if mutation is null then
      raise;
    end if;
    select * into existing
    from public.set_logs
    where user_id = me and client_mutation_id = mutation;
    if not found then
      raise;
    end if;
    return jsonb_build_object('id', existing.id, 'replayed', true, 'set_no', existing.set_no);
end;
$$;

create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in required';
  end if;
  delete from auth.users where id = me;
  if not found then
    raise exception 'That account is already gone';
  end if;
end;
$$;

revoke all on function public._require_signed_in() from public, anon, authenticated;
revoke all on function public._clean_mutation_id(text) from public, anon, authenticated;
revoke all on function public.get_daily_summary(date) from public, anon, authenticated;
revoke all on function public.search_foods(text, int) from public, anon, authenticated;
revoke all on function public.log_meal(date, text, numeric, numeric, numeric, numeric, text, numeric, text, uuid, text) from public, anon, authenticated;
revoke all on function public.log_water(date, numeric, text) from public, anon, authenticated;
revoke all on function public.log_weight(date, numeric) from public, anon, authenticated;
revoke all on function public.log_exercise_set(uuid, int, date, numeric, numeric, boolean, text) from public, anon, authenticated;
revoke all on function public.delete_own_account() from public, anon, authenticated;

grant execute on function public._require_signed_in() to authenticated;
grant execute on function public._clean_mutation_id(text) to authenticated;
grant execute on function public.get_daily_summary(date) to authenticated;
grant execute on function public.search_foods(text, int) to authenticated;
grant execute on function public.log_meal(date, text, numeric, numeric, numeric, numeric, text, numeric, text, uuid, text) to authenticated;
grant execute on function public.log_water(date, numeric, text) to authenticated;
grant execute on function public.log_weight(date, numeric) to authenticated;
grant execute on function public.log_exercise_set(uuid, int, date, numeric, numeric, boolean, text) to authenticated;
grant execute on function public.delete_own_account() to authenticated;

commit;
