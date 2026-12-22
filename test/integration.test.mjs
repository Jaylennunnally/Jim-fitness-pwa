import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import pg from 'pg';
import { mapApi } from '../src/data/mapSheet.js';

const databaseUrl = process.env.DATABASE_URL || '';

function localDatabase(url) {
  if (!url) return false;
  let host = '';
  try {
    host = new URL(url.replace(/^postgres(ql)?:/i, 'http:')).hostname;
  } catch {
    return false;
  }
  return host === '' || host === 'localhost' || host === '127.0.0.1';
}

if (databaseUrl && !localDatabase(databaseUrl)) {
  throw new Error('Refusing to run integration tests against a non-local database');
}

const fixture = JSON.parse(readFileSync(new URL('./fixtures/sheet-api.json', import.meta.url), 'utf8'));
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

async function asUser(client, id, fn) {
  await client.query('begin');
  await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [id]);
  await client.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
  await client.query('set local role authenticated');
  try {
    const result = await fn();
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  }
}

if (!databaseUrl) {
  test('postgres integration', { skip: 'DATABASE_URL is not set' }, () => {});
} else {
  const client = new pg.Client({ connectionString: databaseUrl });

  test('two users, ownership, idempotency, import, and rollback', async (t) => {
    await client.connect();
    t.after(async () => { await client.end(); });

    await client.query('drop schema if exists public cascade');
    await client.query('drop schema if exists auth cascade');
    await client.query('create schema public');
    await client.query('grant all on schema public to public');
    await client.query(readFileSync(new URL('./pg/00_auth.sql', import.meta.url), 'utf8'));
    await client.query(readFileSync(new URL('../supabase/migrations/0001_init.sql', import.meta.url), 'utf8'));
    await client.query(readFileSync(new URL('../supabase/migrations/0002_security_and_history.sql', import.meta.url), 'utf8'));
    await client.query('set role service_role');
    await assert.rejects(() => client.query('select count(*) from public.macro_targets'), /permission denied/);
    await client.query('reset role');
    await client.query(readFileSync(new URL('../supabase/migrations/0003_import_extras_and_diff.sql', import.meta.url), 'utf8'));
    await client.query(readFileSync(new URL('../supabase/migrations/0004_food_search_and_merge.sql', import.meta.url), 'utf8'));
    await client.query(readFileSync(new URL('../supabase/migrations/0005_jim_logging_and_account.sql', import.meta.url), 'utf8'));
    await client.query('set role service_role');
    await client.query('select count(*) from public.macro_targets');
    await client.query('reset role');

    await client.query(
      'insert into auth.users (id, email) values ($1, $2), ($3, $4)',
      [USER_A, 'a@example.com', USER_B, 'b@example.com']
    );

    const food = await asUser(client, USER_A, () => client.query(
      `insert into public.foods (user_id, name) values ($1, 'Oats') returning id`,
      [USER_A]
    ));
    const foodId = food.rows[0].id;
    await asUser(client, USER_A, () => client.query(
      `insert into public.meal_entries (user_id, eaten_on, name, food_id) values ($1, '2026-12-01', 'Oats', $2)`,
      [USER_A, foodId]
    ));

    const seenByB = await asUser(client, USER_B, () => client.query('select id from public.meal_entries'));
    assert.equal(seenByB.rows.length, 0);
    const seenFoods = await asUser(client, USER_B, () => client.query('select id from public.foods'));
    assert.equal(seenFoods.rows.length, 0);

    await assert.rejects(
      () => asUser(client, USER_B, () => client.query(
        `insert into public.meal_entries (user_id, eaten_on, name, food_id) values ($1, '2026-12-01', 'Stolen', $2)`,
        [USER_A, foodId]
      )),
      /violates foreign key|permission denied|new row violates/
    );

    const updated = await asUser(client, USER_B, () => client.query(
      `update public.meal_entries set name = 'Hacked' where food_id = $1`,
      [foodId]
    ));
    assert.equal(updated.rowCount, 0);
    const still = await asUser(client, USER_A, () => client.query(
      `select name from public.meal_entries where food_id = $1`,
      [foodId]
    ));
    assert.equal(still.rows[0].name, 'Oats');

    const dup = await asUser(client, USER_A, () => client.query(
      `insert into public.foods (user_id, name, calories) values ($1, 'Oats (large)', 150) returning id`,
      [USER_A]
    ));
    const dupId = dup.rows[0].id;
    await asUser(client, USER_A, () => client.query(
      `insert into public.meal_entries (user_id, eaten_on, name, food_id, calories) values ($1, '2026-12-02', 'Oats (large)', $2, 150)`,
      [USER_A, dupId]
    ));
    const merged = await asUser(client, USER_A, () => client.query(
      'select public.merge_foods($1, $2::uuid[]) as id',
      [foodId, [dupId]]
    ));
    const mergeId = merged.rows[0].id;
    const pointed = await asUser(client, USER_A, () => client.query(
      'select food_id from public.meal_entries where name = $1',
      ['Oats (large)']
    ));
    assert.equal(pointed.rows[0].food_id, foodId);
    const archived = await asUser(client, USER_A, () => client.query(
      'select archived_at is not null as archived, merged_into from public.foods where id = $1',
      [dupId]
    ));
    assert.equal(archived.rows[0].archived, true);
    assert.equal(archived.rows[0].merged_into, foodId);
    const stillThere = await asUser(client, USER_A, () => client.query('select count(*)::int as n from public.foods where id = $1', [dupId]));
    assert.equal(stillThere.rows[0].n, 1);
    const hiddenMerge = await asUser(client, USER_B, () => client.query('select id from public.food_merges'));
    assert.equal(hiddenMerge.rows.length, 0);
    await assert.rejects(
      () => asUser(client, USER_B, () => client.query('select public.merge_foods($1, $2::uuid[])', [foodId, [dupId]])),
      /not in your library|permission denied/
    );
    await asUser(client, USER_A, () => client.query('select public.undo_food_merge($1)', [mergeId]));
    const restored = await asUser(client, USER_A, () => client.query(
      'select archived_at is null as active from public.foods where id = $1',
      [dupId]
    ));
    assert.equal(restored.rows[0].active, true);
    const mealBack = await asUser(client, USER_A, () => client.query(
      'select food_id from public.meal_entries where name = $1',
      ['Oats (large)']
    ));
    assert.equal(mealBack.rows[0].food_id, dupId);
    await client.query('begin');
    await client.query(`select set_config('request.jwt.claim.role', 'anon', true)`);
    await client.query('set local role anon');
    await assert.rejects(() => client.query('select public.merge_foods($1, $2::uuid[])', [foodId, [dupId]]), /permission denied/);
    await client.query('rollback');

    await asUser(client, USER_B, () => client.query(
      `delete from public.meal_entries where food_id = $1`,
      [foodId]
    ));
    const afterDelete = await asUser(client, USER_A, () => client.query('select count(*)::int as n from public.meal_entries'));
    assert.equal(afterDelete.rows[0].n, 2);

    await client.query('begin');
    await client.query(`select set_config('request.jwt.claim.role', 'anon', true)`);
    await client.query('set local role anon');
    await assert.rejects(() => client.query('select * from public.meal_entries'), /permission denied/);
    await client.query('rollback');

    await assert.rejects(
      () => asUser(client, USER_A, () => client.query(
        `insert into public.audit_log (user_id, action, entity) values ($1, 'INSERT', 'meal_entries')`,
        [USER_A]
      )),
      /permission denied/
    );
    const ownAudit = await asUser(client, USER_A, () => client.query(
      `select count(*)::int as n from public.audit_log where entity = 'meal_entries'`
    ));
    assert.ok(ownAudit.rows[0].n > 0);
    const otherAudit = await asUser(client, USER_B, () => client.query(
      `select count(*)::int as n from public.audit_log where entity <> 'profiles'`
    ));
    assert.equal(otherAudit.rows[0].n, 0);

    await asUser(client, USER_A, async () => {
      await client.query(
        `insert into public.meal_entries (user_id, eaten_on, name, client_mutation_id) values ($1, '2026-12-03', 'Rice', 'meal-1')`,
        [USER_A]
      );
      await assert.rejects(
        () => client.query(
          `insert into public.meal_entries (user_id, eaten_on, name, client_mutation_id) values ($1, '2026-12-03', 'Rice again', 'meal-1')`,
          [USER_A]
        ),
        /duplicate key/
      );
    });

    const summaryView = await asUser(client, USER_A, () => client.query(
      'select calories from public.daily_summary where day = $1',
      ['2026-12-01']
    ));
    assert.ok(summaryView.rows.length >= 1);
    const hiddenSummary = await asUser(client, USER_B, () => client.query('select * from public.daily_summary'));
    assert.equal(hiddenSummary.rows.length, 0);

    const plan = mapApi(fixture, { onDate: '2026-12-02' });
    plan.source = 'fixture';
    const beforeBatches = await client.query('select count(*)::int as n from public.import_batches');
    await assert.rejects(
      () => client.query(`select public.apply_import($1, '{"mealEntries":[],"foods":[],"macroTargets":[]}'::jsonb, false, true)`, [USER_A]),
      /incomplete import/
    );
    const afterFailed = await client.query('select count(*)::int as n from public.import_batches');
    assert.equal(afterFailed.rows[0].n, beforeBatches.rows[0].n);

    const first = await client.query('select public.apply_import($1, $2::jsonb, false, true) as result', [USER_A, JSON.stringify(plan)]);
    const batchId = first.rows[0].result.batchId;
    assert.equal(first.rows[0].result.tables.extra_blocks.present, plan.extraBlocks.length);
    assert.equal(first.rows[0].result.tables.extra_items.present, plan.extraItems.length);
    assert.equal(first.rows[0].result.tables.extra_checks.present, plan.extraChecks.length);
    const extras = await client.query('select count(*)::int as n from public.extra_blocks where user_id = $1', [USER_A]);
    assert.equal(extras.rows[0].n, plan.extraBlocks.length);
    const again = await client.query('select public.apply_import($1, $2::jsonb, false, true) as result', [USER_A, JSON.stringify(plan)]);
    assert.equal(again.rows[0].result.tables.extra_blocks.created, 0);
    const extrasAgain = await client.query('select count(*)::int as n from public.extra_blocks where user_id = $1', [USER_A]);
    assert.equal(extrasAgain.rows[0].n, plan.extraBlocks.length);
    const imported = await client.query(
      'select count(*)::int as n from public.meal_entries where legacy_key like $1 and user_id = $2',
      ['meal|%', USER_A]
    );
    assert.equal(imported.rows[0].n, 2);
    const kg = await client.query('select weight_kg from public.daily_logs where user_id = $1', [USER_A]);
    assert.ok(Math.abs(Number(kg.rows[0].weight_kg) - 82.735) < 0.01);

    const second = await client.query('select public.apply_import($1, $2::jsonb, false, true) as result', [USER_A, JSON.stringify(plan)]);
    assert.equal(second.rows[0].result.created, 0);
    const stillTwo = await client.query(
      'select count(*)::int as n from public.meal_entries where legacy_key like $1 and user_id = $2',
      ['meal|%', USER_A]
    );
    assert.equal(stillTwo.rows[0].n, 2);

    await client.query(`update public.meal_entries set name = 'Edited in the app' where user_id = $1 and legacy_key = 'meal|0'`, [USER_A]);
    await client.query('select public.apply_import($1, $2::jsonb, false, true)', [USER_A, JSON.stringify(plan)]);
    const edited = await client.query(`select name from public.meal_entries where user_id = $1 and legacy_key = 'meal|0'`, [USER_A]);
    assert.equal(edited.rows[0].name, 'Edited in the app');

    const rolled = await client.query('select public.rollback_import($1) as result', [batchId]);
    assert.ok(rolled.rows[0].result.removed > 0);
    const gone = await client.query(
      'select count(*)::int as n from public.meal_entries where import_batch_id = $1',
      [batchId]
    );
    assert.equal(gone.rows[0].n, 0);

    const logged = await asUser(client, USER_A, () => client.query(
      `select public.log_meal('2026-12-22', 'JIM bowl', 500, 40, 50, 12, 'Lunch', 1, '', null, 'jim-lunch-1') as result`
    ));
    assert.equal(logged.rows[0].result.replayed, false);
    const replay = await asUser(client, USER_A, () => client.query(
      `select public.log_meal('2026-12-22', 'JIM bowl again', 900, 1, 1, 1, 'Lunch', 1, '', null, 'jim-lunch-1') as result`
    ));
    assert.equal(replay.rows[0].result.replayed, true);
    assert.equal(replay.rows[0].result.id, logged.rows[0].result.id);
    const mealCount = await asUser(client, USER_A, () => client.query(
      `select count(*)::int as n, max(name) as name from public.meal_entries where client_mutation_id = 'jim-lunch-1'`
    ));
    assert.equal(mealCount.rows[0].n, 1);
    assert.equal(mealCount.rows[0].name, 'JIM bowl');
    const hiddenMeal = await asUser(client, USER_B, () => client.query(
      `select id from public.meal_entries where client_mutation_id = 'jim-lunch-1'`
    ));
    assert.equal(hiddenMeal.rows.length, 0);
    const otherUser = await asUser(client, USER_B, () => client.query(
      `select public.log_meal('2026-12-22', 'Own bowl', 100, 1, 1, 1, 'Lunch', 1, '', null, 'jim-lunch-1') as result`
    ));
    assert.equal(otherUser.rows[0].result.replayed, false);
    const stillOne = await asUser(client, USER_A, () => client.query(
      `select count(*)::int as n from public.meal_entries where client_mutation_id = 'jim-lunch-1'`
    ));
    assert.equal(stillOne.rows[0].n, 1);

    await asUser(client, USER_A, () => client.query(
      `select public.log_water('2026-12-22', 0.5, 'jim-water-1')`
    ));
    const waterReplay = await asUser(client, USER_A, () => client.query(
      `select public.log_water('2026-12-22', 0.5, 'jim-water-1') as result`
    ));
    assert.equal(waterReplay.rows[0].result.replayed, true);
    const waterDay = await asUser(client, USER_A, () => client.query(
      `select water_l from public.daily_logs where log_date = '2026-12-22'`
    ));
    assert.equal(Number(waterDay.rows[0].water_l), 0.5);

    await asUser(client, USER_A, () => client.query(`select public.log_weight('2026-12-22', 180)`));
    const summary = await asUser(client, USER_A, () => client.query(
      `select public.get_daily_summary('2026-12-22') as result`
    ));
    assert.equal(Number(summary.rows[0].result.calories), 500);
    assert.equal(Number(summary.rows[0].result.weight_lb), 180);

    await asUser(client, USER_B, () => client.query(`select public.delete_own_account()`));
    const userB = await client.query('select id from auth.users where id = $1', [USER_B]);
    assert.equal(userB.rows.length, 0);
    const leftoverB = await client.query('select id from public.profiles where id = $1', [USER_B]);
    assert.equal(leftoverB.rows.length, 0);
    const stillA = await client.query('select id from auth.users where id = $1', [USER_A]);
    assert.equal(stillA.rows.length, 1);
    const mealsA = await client.query(
      `select count(*)::int as n from public.meal_entries where user_id = $1 and client_mutation_id = 'jim-lunch-1'`,
      [USER_A]
    );
    assert.equal(mealsA.rows[0].n, 1);
  });
}
