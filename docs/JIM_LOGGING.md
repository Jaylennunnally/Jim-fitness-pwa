# Log from JIM into Supabase

JIM writes meals into the same tables the phone already reads: `meal_entries`, `daily_logs`, `hydration_entries`, `body_measurements`, and `set_logs`. There is no `goals` table and no `food_logs` table.

The phone shows a new row the next time it loads or refreshes. Stay on the Free plan. The assistant signs in as the person. It uses that person's JWT. Row Level Security hides everyone else's rows. The secret key stays in `.env` for the sheet import only.

## 1. Run the SQL once

1. Open the Supabase project.
2. Open **SQL Editor → New query**.
3. Paste `supabase/migrations/0005_jim_logging_and_account.sql`.
4. Choose **Run**. You should see success.

This adds `security invoker` functions: `log_meal`, `log_water`, `log_weight`, `log_exercise_set`, `get_daily_summary`, and `search_foods`. It also adds `delete_own_account` for Profile → Delete account. Running the file twice is safe.

If Add Food is not working yet, run `0004_food_search_and_merge.sql` first.

## 2. Put the public key and the account password in `.env`

`.env` is gitignored. Do not commit it. Do not put the secret key in this path.

```bash
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=sb_publishable_...
JIM_EMAIL=you@example.com
JIM_PASSWORD=the-account-password
```

`VITE_SUPABASE_PUBLISHABLE_KEY` works in place of `VITE_SUPABASE_ANON_KEY`. A user access token in `JIM_ACCESS_TOKEN` works in place of the email and password.

## 3. Log a meal

```bash
node scripts/jim-log.mjs meal \
  --date 2026-12-22 \
  --meal Lunch \
  --name "Chicken rice bowl" \
  --calories 610 \
  --protein 48 \
  --carbs 72 \
  --fat 12 \
  --mutation-id jim-2026-12-22-lunch-chicken
```

The script prints JSON. `"replayed": true` means that mutation id was already stored, so nothing was added twice. Leave `--date` off to use this computer's local today.

Water, weight, a daily summary, a food search, and a set:

```bash
node scripts/jim-log.mjs water --water 0.5 --mutation-id jim-2026-12-22-water-1
node scripts/jim-log.mjs weight --weight 182.4
node scripts/jim-log.mjs summary --date 2026-12-22
node scripts/jim-log.mjs search --query oats
node scripts/jim-log.mjs set --exercise-id EXERCISE-UUID --set 1 --reps 8 --weight-kg 40 --mutation-id jim-2026-12-22-set-1
```

`--exercise-id` is the `exercises.id` value from the Table Editor.

The same calls work from any client that has the user JWT:

```bash
curl -sS "$SUPABASE_URL/rest/v1/rpc/log_meal" \
  -H "apikey: $VITE_SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $JIM_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"p_eaten_on":"2026-12-22","p_name":"Chicken rice bowl","p_calories":610,"p_protein":48,"p_carbs":72,"p_fat":12,"p_meal_slot":"Lunch","p_client_mutation_id":"jim-2026-12-22-lunch-chicken"}'
```

## 4. Catch up the sheet for 5–22 December 2026

Dry run only. This writes nothing:

```bash
node scripts/migrate-from-sheet.mjs --from 2026-12-05 --to 2026-12-22 --food-log-through 131
```

That keeps Food Log rows through spreadsheet row 131, and meals and daily logs dated 5 December through 22 December. Rows already imported keep their ids. A row you edited in the app after import is skipped. Do not pass `--prune`. Do not pass `--commit` until you have read the dry-run counts and `diff`.
