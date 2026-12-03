-- Add Food: outside-food copies, and a reversible merge for duplicate foods.
-- Paste this whole file into the Supabase SQL editor and run it once.
-- Running it again is safe. It does not delete foods or meal logs.
-- No API keys, URLs, or passwords.

begin;

-- ---------------------------------------------------------------------------
-- Foods can remember where a copied catalog row came from, and can be archived
-- instead of deleted when two rows are the same food.
-- ---------------------------------------------------------------------------

alter table public.foods
  add column if not exists archived_at timestamptz,
  add column if not exists merged_into uuid,
  add column if not exists source text not null default 'manual',
  add column if not exists source_id text,
  add column if not exists serving_source_id text,
  add column if not exists serving_grams numeric,
  add column if not exists verified boolean not null default false;

alter table public.foods drop constraint if exists foods_source_check;
alter table public.foods
  add constraint foods_source_check
  check (source in ('manual', 'openfoodfacts', 'usda', 'fatsecret'));

alter table public.foods drop constraint if exists foods_source_id_check;
alter table public.foods
  add constraint foods_source_id_check
  check (source_id is null or char_length(source_id) between 1 and 80);

alter table public.foods drop constraint if exists foods_serving_source_id_check;
alter table public.foods
  add constraint foods_serving_source_id_check
  check (serving_source_id is null or char_length(serving_source_id) between 1 and 80);

alter table public.foods drop constraint if exists foods_serving_grams_check;
alter table public.foods
  add constraint foods_serving_grams_check
  check (serving_grams is null or (serving_grams >= 0 and serving_grams <= 10000));

alter table public.foods drop constraint if exists foods_merged_into_fkey;
alter table public.foods
  add constraint foods_merged_into_fkey
  foreign key (merged_into) references public.foods (id) on delete set null;

create unique index if not exists foods_user_source_active_idx
  on public.foods (user_id, source, source_id)
  where source_id is not null and archived_at is null;

comment on column public.foods.source is
  'manual, openfoodfacts, usda, or fatsecret. A catalog copy is one row this person chose to keep.';
comment on column public.foods.source_id is
  'The other database id. For fatsecret this is food_id, which their terms allow storing.';
comment on column public.foods.serving_source_id is
  'fatsecret serving_id when the row came from fatsecret. Their terms allow storing this id.';
comment on column public.foods.archived_at is
  'Set when this row was merged into another food or archived. The row stays so a merge can be undone.';
comment on column public.foods.merged_into is
  'The food that was kept when this row was archived by a merge.';

create index if not exists meal_entries_user_created_idx
  on public.meal_entries (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- One merge, and the exact rows it changed, so Undo can put them back.
-- ---------------------------------------------------------------------------

create table if not exists public.food_merges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  canonical_id uuid not null,
  changes jsonb not null,
  created_at timestamptz not null default now(),
  undone_at timestamptz
);

comment on table public.food_merges is
  'A merge of duplicate foods. changes remembers each meal food_id and each archived row so Undo can restore them. Foods are archived, not deleted.';

create index if not exists food_merges_user_idx
  on public.food_merges (user_id, created_at desc);

drop trigger if exists food_merges_force_user on public.food_merges;
create trigger food_merges_force_user
  before insert or update on public.food_merges
  for each row execute function public.force_user_id();

alter table public.food_merges enable row level security;
alter table public.food_merges force row level security;

drop policy if exists food_merges_select on public.food_merges;
drop policy if exists food_merges_insert on public.food_merges;
drop policy if exists food_merges_update on public.food_merges;
create policy food_merges_select on public.food_merges
  for select to authenticated
  using (user_id = (select auth.uid()));
create policy food_merges_insert on public.food_merges
  for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy food_merges_update on public.food_merges
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on table public.food_merges from authenticated, anon, public;
grant select, insert, update on public.food_merges to authenticated;

drop trigger if exists food_merges_audit on public.food_merges;
create trigger food_merges_audit
  after insert or update or delete on public.food_merges
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- Merge and undo. security invoker, so Row Level Security still applies.
-- Neither function deletes a food or a meal.
-- ---------------------------------------------------------------------------

create or replace function public.merge_foods(p_canonical uuid, p_duplicates uuid[])
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  merge_id uuid;
  found int;
  changes jsonb;
begin
  if me is null then
    raise exception 'Sign in required';
  end if;
  if p_canonical is null or p_duplicates is null or cardinality(p_duplicates) < 1 then
    raise exception 'Pick a food to keep and at least one duplicate';
  end if;
  if exists (select 1 from unnest(p_duplicates) as listed(dup) where dup is null) then
    raise exception 'The food you keep cannot also be archived';
  end if;
  if p_canonical = any (p_duplicates) then
    raise exception 'The food you keep cannot also be archived';
  end if;
  if exists (
    select 1 from unnest(p_duplicates) as listed(dup)
    group by dup
    having count(*) > 1
  ) then
    raise exception 'The duplicate list repeats a food';
  end if;

  select count(*) into found
  from public.foods
  where id = p_canonical and archived_at is null;
  if found <> 1 then
    raise exception 'The food to keep is not in your library';
  end if;

  select count(*) into found
  from public.foods
  where id = any (p_duplicates) and archived_at is null;
  if found <> cardinality(p_duplicates) then
    raise exception 'Those foods are not all in your library';
  end if;

  select jsonb_build_object(
    'foods', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id,
        'archived_at', f.archived_at,
        'merged_into', f.merged_into
      ))
      from public.foods f
      where f.id = any (p_duplicates)
    ), '[]'::jsonb),
    'meals', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'food_id', m.food_id))
      from public.meal_entries m
      where m.food_id = any (p_duplicates)
    ), '[]'::jsonb)
  ) into changes;

  update public.meal_entries
    set food_id = p_canonical
    where food_id = any (p_duplicates);

  update public.foods
    set archived_at = pg_catalog.now(),
        merged_into = p_canonical
    where id = any (p_duplicates);

  insert into public.food_merges (user_id, canonical_id, changes)
  values (me, p_canonical, changes)
  returning id into merge_id;

  return merge_id;
end;
$$;

create or replace function public.undo_food_merge(p_merge uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  rec public.food_merges%rowtype;
  meal jsonb;
  food jsonb;
begin
  if me is null then
    raise exception 'Sign in required';
  end if;
  select * into rec
  from public.food_merges
  where id = p_merge and undone_at is null;
  if not found then
    raise exception 'That merge was already undone';
  end if;

  for meal in
    select value from jsonb_array_elements(coalesce(rec.changes->'meals', '[]'::jsonb))
  loop
    update public.meal_entries
      set food_id = nullif(meal->>'food_id', '')::uuid
      where id = (meal->>'id')::uuid
        and food_id = rec.canonical_id;
  end loop;

  for food in
    select value from jsonb_array_elements(coalesce(rec.changes->'foods', '[]'::jsonb))
  loop
    update public.foods
      set archived_at = case
            when food->'archived_at' is null or jsonb_typeof(food->'archived_at') = 'null' then null
            else (food->>'archived_at')::timestamptz
          end,
          merged_into = case
            when food->'merged_into' is null or jsonb_typeof(food->'merged_into') = 'null' then null
            else (food->>'merged_into')::uuid
          end
      where id = (food->>'id')::uuid;
  end loop;

  update public.food_merges
    set undone_at = pg_catalog.now()
    where id = rec.id;
end;
$$;

revoke all on function public.merge_foods(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.undo_food_merge(uuid) from public, anon, authenticated;
grant execute on function public.merge_foods(uuid, uuid[]) to authenticated;
grant execute on function public.undo_food_merge(uuid) to authenticated;

commit;
