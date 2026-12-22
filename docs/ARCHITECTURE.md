# JIM architecture notes

This is the plan for the pieces that are not built yet, plus the decisions already made in the Supabase migrations. The phone defaults to Supabase and signs in with email. The Google Sheet client is still in the app for demo mode and the unexposed `?backend=sheet` address. Phase 4 is not built. Phase 5 logging functions and Phase 6 account deletion plus the privacy policy are in migration 0005, `scripts/jim-log.mjs`, and `privacy.html`.

## Decision log

1. **Supabase is the default.** The connect screen is email sign-in. A saved `jim_data_backend=sheet` value is rewritten to `supabase`. `?backend=sheet` still runs the sheet client and is not shown in the UI. Demo mode stays on sample data.
2. **One database on the free plan.** No new paid service. The secret key is only for the import script. The phone uses the publishable or anon key, and Row Level Security does the rest.
3. **Weight is stored in kilograms.** The current screen still says lb, so the Supabase data layer converts back to pounds before the screen draws. `profiles.units` remembers the preference for a later screen.
4. **Macro history uses `effective_date`.** That is the effective-from date. A new row is how a goal changes. Days before that date keep the older goal. The column was not renamed, so the first migration still matches.
5. **Checkbox dates are not invented.** The sheet has one Done cell and no date. Those checks are copied only when `--date` is passed. Otherwise the plan is copied and the checks are not.
6. **Reminders, extras, and an empty break week may be zero.** A commit still stops when there are warnings, or when meals, foods, or macro targets are missing. Requiring every table, including reminders, to be non-zero would make a real sheet impossible to import.
7. **Stable import ids are positions, not names.** `meal|0` and `ex|semester|1|0` do not contain the food or exercise name, so fixing a typo updates the same row. Inserting a row at the top of the sheet still shifts later positions. The sheet API does not give a permanent id.
8. **Identical foods on the same day stay as separate logs.** The dry run lists them under `duplicates`. They are not warnings, so they do not block the import.
9. **Import does not delete history.** `--prune` is opt-in and still skips a row edited in Supabase after it was imported. `--rollback BATCH` undoes one batch the same way.
10. **Plans can be archived.** `archived_at` hides a plan. Deleting a split does not delete workout history: `split_id` is set null and the exercise name is already copied onto the log.
11. **More than two plans are allowed.** `semester` and `break` are labels for the sheet, not a cap. The phone still shows those two until the screen is rebuilt.
12. **The Supabase cache is not the sheet cache.** It is `jim_data:supabase:<project>:<user id>`. Sign-out deletes those keys and drops a response that comes back after the account changed. The sheet cache key is unchanged. A separate fix is handling the sheet cache races.

## Phase 4 — offline sync (not built)

Each write from the phone should be one small operation with a `client_mutation_id` that is unique per user. Meals, sets, and water already have that column.

The phone should keep two lists:

- Confirmed rows, last read from Supabase.
- Pending operations, stored on the device, each with its mutation id, the time it was made, and the payload.

When the network is back, send pending operations in order. If the server already has that mutation id, treat it as success and drop the pending copy. Do not replay it. Do not merge by overwriting a whole day.

A failed operation stays pending and is shown as unsynced. Signing out clears both the confirmed cache and the pending list for that account. Switching accounts must not apply one person's pending water to another person.

Conflicts: if the server row was edited by another device after this operation was queued, keep the server row and mark the pending item as needs a look. Do not silently pick a winner for deletes.

## Phase 5 — MCP connector (not built)

Each person connects their own Claude, ChatGPT, Grok, or Copilot with OAuth to Supabase Auth. The token is that person's JWT. Row Level Security applies. The connector never receives the secret key and never takes a `user_id` argument to act as someone else.

Scopes to offer, and to revoke from the Supabase dashboard or a future connections screen:

- `read:summary`
- `read:foods`
- `write:meals`
- `read:plan`
- `write:sets`
- `read:weight`
- `write:water`
- `write:targets`

Reads can be silent. Writes that delete or replace a day should ask the person to confirm in the chat product before the call.

The functions to add later, all `security invoker` so the JWT is the user, all idempotent when a `client_mutation_id` is sent:

- `get_daily_summary(day)`
- `log_meal(...)`
- `search_foods(query)`
- `get_workout_plan(day)`
- `log_exercise_set(...)`
- `get_weight_trend(from, to)`
- `log_water(...)`
- `update_macro_targets(...)`

Every call should land in `audit_log` through the existing triggers. Revoking the OAuth grant stops new calls. Old JWTs expire on their own; do not share a long-lived secret.

Pagination: list functions should take a cursor and a limit. The phone already pages table reads at 1,000 rows.

## Phase 6 — App Store (not built)

Still to do before a public build:

- Sign-up and password recovery in the app, not only the Supabase dashboard.
- Sign in with Apple, using the same `auth.users` id the tables already reference.
- Account deletion that removes the auth user and, by the foreign keys, their rows.
- A data export the person can download (their tables as JSON).
- A privacy policy and a place in the app that links to it.
- Native secure storage for the session on iOS. The current browser path uses the Supabase client storage. The Capacitor shell should not put the refresh token in a readable backup.
- Backups. The free plan has no automatic backups. Say that in the App Store notes, and keep a copy until paid backups exist.
- Rate limits on sign-in and on the write functions so one script cannot fill the free database.

## What is already in the database

`0001_init.sql` creates the first tables. `0002_security_and_history.sql` adds ownership foreign keys, the audit log, set logs, hydration, body measurements, plan archive, import batches, and the `apply_import` / `rollback_import` functions. Those functions run as the database owner and reject a normal signed-in user.
