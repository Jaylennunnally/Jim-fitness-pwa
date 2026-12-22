# Move JIM onto Supabase

The phone still uses your Google Sheet until the last step. This adds a second place for the same data. You can stop at any step and the app you use today keeps working.

Do this on a computer, with a password manager open. Plan on a quiet half hour. The database password and the secret key go in the password manager. They do not go in the phone, and they do not go in GitHub.

Checked against Supabase's own docs on 2 December 2026:

- [Pricing](https://supabase.com/pricing)
- [Billing](https://supabase.com/docs/guides/platform/billing-on-supabase)
- [Free project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)
- [API keys](https://supabase.com/docs/guides/getting-started/api-keys)
- [Regions](https://supabase.com/docs/guides/platform/regions)

## 1. Make the account

1. Open [supabase.com](https://supabase.com).
2. Choose **Start your project** and sign in with GitHub. Email is fine too.
3. Stay on the **Free** plan. The pricing page lists Free at **$0**. Supabase's billing docs say a **credit card is required for paid plans**. If a screen asks for a card, that screen is for a paid plan. Go back and leave the plan on Free.

## 2. Make the project

1. Choose **New project**.
2. Name it `jim`. Pick the organization you just made if it asks.
3. Database password: choose **Generate a password**, or type a long one yourself. Save it in your password manager. Supabase shows this password once.
4. Region: open the region list and choose the specific region **East US (North Virginia)**. That is `us-east-1`. The region cannot be changed later.
5. Choose **Create new project**. Wait until the dashboard finishes setting up. That is usually under a couple of minutes.

## 3. Copy the URL and the two keys

1. In the project, open **Project Settings → API Keys**. Older screens call this **Settings → API**. Same page.
2. Copy the **Project URL**. It looks like `https://abcdefgh.supabase.co`.
3. Copy the **publishable** key (`sb_publishable_…`). On an older project this row is named **anon** / **public**. This is the key the phone is allowed to have. Row Level Security still hides everyone else's rows.
4. Copy the **secret** key (`sb_secret_…`). On an older project this row is named **service_role**. Save it in the password manager.

The secret key can read and write every row. It stays in `.env` on your computer. It never goes in the phone, in `VITE_` variables, or in a commit.

## 4. Create the tables

1. Open **SQL Editor → New query**.
2. Open `supabase/migrations/0001_init.sql` from this repo. Select the whole file and copy it.
3. Paste it into the query and choose **Run**.
4. You should see success, with no error at the bottom.
5. New query again. Paste `supabase/migrations/0002_security_and_history.sql` and run that too. You should see success.
6. If the dry run says it could not compare with Supabase, or extras did not land, paste `supabase/migrations/0003_import_extras_and_diff.sql` and run that as well. Then run the import command again. It fills only the missing rows.
7. New query again. Paste `supabase/migrations/0004_food_search_and_merge.sql` and run it. You should see success. This is the Add Food migration. It adds columns and a merge/undo pair. It does not delete foods. Running it twice is safe. **Add Food on the phone needs this file.** If you skip it, saving a searched food says to run 0004.
8. New query again. Paste `supabase/migrations/0005_jim_logging_and_account.sql` and run it. You should see success. This adds the signed-in logging functions JIM uses, and Delete account. Running it twice is safe. **Delete account and `scripts/jim-log.mjs` need this file.**

Run each file in order: 0001, then 0002, then 0003 if you need it, then 0004, then 0005. If the editor says the tables already exist, that file was already applied.

Optional, if you already use the Supabase CLI: `supabase link` this project, then `supabase db push`. If that command complains, use the SQL editor above. The result is the same.

## 5. Create your user

1. Open **Authentication → Users → Add user**.
2. Type the email and password you want to sign in with. Save the password in the password manager.
3. Turn on **Auto Confirm** so you can sign in without waiting for an email.
4. Create the user. Copy the **UID** (the long id with dashes). That is `JIM_USER_ID`. It is not the database password.

Sign in with Apple comes later. The tables already point at Supabase Auth, so Apple can be switched on in **Authentication → Providers** without a new database. Leave it off for now.

## 6. Fill in `.env` on your computer

In the project folder:

```bash
npm install
cp .env.example .env
```

Open `.env` and paste the real values. Leave `VITE_DATA_BACKEND=sheet` and `DATA_BACKEND=sheet` for now.

| Name | What to paste |
| --- | --- |
| `SUPABASE_URL` and `VITE_SUPABASE_URL` | Project URL |
| `VITE_SUPABASE_ANON_KEY` | Publishable or anon key |
| `SUPABASE_SECRET_KEY` | Secret or service_role key |
| `JIM_SHEET_URL` | The `/exec` link already on your phone |
| `JIM_SHEET_KEY` | The token from `setupToken` |
| `JIM_USER_ID` | The UID from step 5 |

`.env` is gitignored. `git status` should not list it.

No `/exec` link handy? In the sheet, **File → Download → Comma-separated values** for each tab (Food Log, Daily Log, Goals or This Week, Semester Split, Break Split, Abs & Extras). Put the CSV files in one folder.

## 7. Dry run, then import

Dry run (writes nothing):

```bash
node scripts/migrate-from-sheet.mjs
```

CSV folder instead of the `/exec` link:

```bash
node scripts/migrate-from-sheet.mjs --csv /path/to/the/folder
```

You should see JSON with `"dryRun": true` and a `counts` block: meals, foods, days, exercises. Read the `warnings` list. A warning means a row was skipped or My Split was not on the deployed web app yet.

When the counts look like your sheet, and `warnings` is empty, write for real:

```bash
node scripts/migrate-from-sheet.mjs --commit
```

You should see `"wrote": true` and a `batchId`. A warning, or a source with no meals or no goals, stops the write. Nothing is deleted. Running it again updates imported rows you have not edited in Supabase since the import. Rows you added in the app stay. If those app rows already exist, the write stops until you pass `--force`.

`--prune` is off unless you pass it. It is the only flag that removes imported rows that are no longer in the sheet, and it still keeps a row you edited in Supabase.

The sheet checkboxes have no date. Pass `--date YYYY-MM-DD` only when you want those checks stored on that day. Without it, the plan is copied and the checks are not.

To undo one import:

```bash
node scripts/migrate-from-sheet.mjs --rollback THE-BATCH-ID
```

That removes rows that import created, and puts back rows it changed, when you have not edited them since.

In the Supabase **Table Editor**, open `meal_entries` and `exercises`. You should see your food and your lifts.

The sheet's one calorie goal is stored from your first logged day, so older days still have a target. To change the goal later, add a new `macro_targets` row with a new effective date. Days on or after that date use the new goal.

Weight on a day is replaced when you log it again. Water is added to that day's total. That matches the Quick add buttons (Log weight, Add water).

## 8. Sign in on the phone

The connect screen is email and password. It does not ask for the project URL or the publishable key. The URL is built in. The publishable key is either stamped into the app (see `.env.example`) or already saved on a phone that connected before (`jim_supabase_anon_key`). Signing in uses that account’s id. Row Level Security then returns that person’s rows. The existing account signs in. It does not sign up again.

The Google Sheet form is not on the screen. A phone that had saved `jim_data_backend=sheet` moves to Supabase and keeps the old sheet link in storage. Demo mode is unchanged.

### Free-plan email settings

Do this in the Supabase dashboard for project `qrvreqperijwgxvltaoz`. Stay on the Free plan. Do not turn on custom SMTP.

1. Open **Authentication → Sign In / Providers → Email**. Leave Email enabled.
2. For sign-up inside the iPhone app, turn **Confirm email** off. The app then opens as soon as the account is created. The built-in free email is rate-limited and is not required for that path.
3. If you leave **Confirm email** on, the app says to confirm the email and then sign in. The link opens the Site URL in Safari. Safari does not share its sign-in with the app.
4. Open **Authentication → URL Configuration**.
   - Site URL: `https://jaylennunnally.github.io/Jim-fitness-pwa/`
   - Add these redirect URLs: `https://jaylennunnally.github.io/Jim-fitness-pwa/**`, `http://localhost:5173/**`, and `capacitor://localhost/**`
5. **Authentication → Users** should already list `jaylennunnally@gmail.com`. Do not add a second user with that email. Sign in with the existing password. That session is the existing user, so the existing rows load.

Password reset sends a link to the Site URL above. Set the new password on that page, then sign in on the phone. No paid add-on is required.

## Free plan limits

These are the Free plan numbers from the pages linked at the top, as of 2 December 2026. Check those pages again before you rely on a number. Supabase has changed them before.

| Limit | Free plan |
| --- | --- |
| Price | $0. A card is for paid plans. |
| Active projects | 2. Paused projects do not count. |
| Database | 500 MB per project, shared CPU, 500 MB RAM |
| Egress | 5 GB per month, plus 5 GB cached egress |
| File storage | 1 GB |
| Monthly active users | 50,000 |
| API requests | Unlimited |
| Edge Functions | 500,000 invocations / month |
| Realtime | 2 million messages / month, 200 peak connections |
| Automatic backups | Not included |

A free project **pauses after about a week** without enough database activity. Supabase emails a warning about a week before, then a confirmation when it pauses. A few real database requests a day over that week are usually enough to keep it awake. Opening the project in the dashboard also counts as activity.

A paused project can be restored for **up to a year**: open it and choose **Resume project**. The data comes back. There are no automatic backups on Free, so keep the Google Sheet until you have used Supabase for a while and you trust it.

One person, or a small App Store launch, stays inside these limits. If the dashboard shows a quota warning, stop and read it before you upgrade.

## 9. Add Food search (free sources only)

Recent foods and My Foods work as soon as 0004 has been run and the phone is on `?backend=supabase`. Search across other food databases needs one Edge Function. You deploy it. The keys stay in the Supabase dashboard. They do not go in this repo, in `.env`, or on the phone.

Checked against the source sites on 2 December 2026:

- Open Food Facts search needs no key. The function sends a User-Agent that names this app.
- [USDA FoodData Central API key signup](https://fdc.nal.usda.gov/api-key-signup) is free. No card.
- [fatsecret Platform API](https://platform.fatsecret.com/api-editions) Basic edition is free, self sign-up, 5,000 calls a day, US foods only. [Register](https://platform.fatsecret.com/register) and create an application to get a client id and client secret. Do not turn on a paid Premier plan. The function only asks for the free `basic` scope and the US region.
- [fatsecret attribution](https://platform.fatsecret.com/attribution) is required. Anywhere a fatsecret food is on screen, including after you save it, the app shows **Powered by fatsecret Platform API** and links to [their terms](https://platform.fatsecret.com/terms). Open Food Facts rows are labeled and link back to Open Food Facts. USDA rows are labeled USDA FoodData Central. A Verified badge is only for USDA Foundation and SR Legacy foods, or a fatsecret row the API itself marks verified.

fatsecret’s terms say the only values from a search that you may store indefinitely are `food_id` and `serving_id`. Other nutrition text from that search is supposed to be refreshed within about 24 hours, unless they mark it as storable. This app does not save search result pages. When you tap Add, it stores one food you chose (including those two ids) and the meal log, and it keeps the attribution on that food. If you would rather not keep fatsecret numbers in My Foods, leave the fatsecret secrets unset. Search still uses Open Food Facts, and USDA if that key is set.

### Secrets (dashboard, not the repo)

1. In the Supabase project, open **Edge Functions**.
2. Open **Secrets** (on some screens this is **Project Settings → Edge Functions → Secrets**, or a **Manage secrets** button on the Edge Functions page).
3. Add these three names. Paste each value once. Do not put them in GitHub, in chat, or in `.env`.

| Secret name | Where the value comes from |
| --- | --- |
| `USDA_API_KEY` | The key from the USDA signup page |
| `FATSECRET_CLIENT_ID` | fatsecret application client id |
| `FATSECRET_CLIENT_SECRET` | fatsecret application client secret |

Leave a row out to skip that source. Open Food Facts has no secret. `SUPABASE_URL` and `SUPABASE_ANON_KEY` are already provided to Edge Functions by Supabase. You do not paste those.

### Deploy the function

The function is more than one file (`supabase/functions/food-search/` plus `src/data/foodSearch.js`). Pasting only `index.js` into the dashboard editor will not see the other files. Use the CLI from this project folder so the files stay together.

1. Install the CLI if you do not have it: `npm install -g supabase` (or use `npx supabase`, which does not need a global install).
2. `npx supabase login` and finish the browser sign-in.
3. Project ref: it is the letters before `.supabase.co` in your project URL. For `https://abcdefgh.supabase.co` the ref is `abcdefgh`.
4. `npx supabase link --project-ref abcdefgh`
5. `npx supabase functions deploy food-search`

Do not pass the USDA or fatsecret keys on the command line. The deploy command reads them from the secrets you saved in the dashboard. The function refuses a call that is not signed in.

You do not need Docker. If the CLI warns that Docker is not running, that warning is harmless. Without Docker it bundles the function on Supabase’s servers. The upload is `index.js`, `providers.js`, and `src/data/foodSearch.js`. `supabase/config.toml` sets the entrypoint to `./functions/food-search/index.js` so the CLI does not look for `index.ts` and stop.

After it deploys, on the phone open `?backend=supabase`, pick a meal, tap **Add food**, type a name, and tap **Search**. Each result shows its source. If a secret is missing, that source is skipped and the screen says so. The other sources still show.

### Merge duplicate foods

If the same food was saved more than once, Nutrition shows **Duplicate foods**. Tap it, read the list (the one that will be kept, and the ones that will be archived), uncheck any you want to leave, then **Merge selected**. Logged calories do not change. The extra rows stay in the database. **Undo last merge** puts the links and the archived rows back. Nothing in that step deletes a food.

## Not in this change

- Sign in with Apple is not turned on.
- The reminder card is a table (`reminders`) only. The screen does not show it yet.
- An MCP connector for Claude, ChatGPT, Grok, or Copilot is not built yet. Direct logging uses the SQL functions in `docs/JIM_LOGGING.md`.
- Delete account needs migration 0005. The privacy policy is `privacy.html`.
- Nothing here was run against a live Supabase project. The SQL was checked for the tables and policies, and the import was checked with sample JSON and CSV only.
