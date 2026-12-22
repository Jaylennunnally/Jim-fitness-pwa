# JIM Fitness – PWA
Standalone home-screen app (dark navy / baby blue). Opens instantly from cache, refreshes data in the background.

Live: **https://jaylennunnally.github.io/Jim-fitness-pwa/** (GitHub Pages paths are case-sensitive – keep the capital **J**.)

The phone signs in with email and password. Supabase is the only choice on the connect screen. The project URL is built in. A publishable key is public and may be stamped into the app; a secret key is not. The Google Sheet client is still in the code for demo mode and `?backend=sheet`, and it is not shown in Settings.

## Setup (one person)
1. Apps Script: replace Code.gs with Code.v2 (from JIM). In `setupToken()` replace `CHANGE-ME-...` with your own long random phrase, Save, choose **setupToken** in the Run menu, click **Run**. Then paste `apps-script/split.gs` at the bottom of Code.gs and add the one hook described under **My Split** below.
2. Deploy → Manage deployments → pencil → Version: New version, **Who has access: Anyone** → Deploy. (Same /exec link.)
3. GitHub: Settings → Pages → Deploy from a branch → main / (root) → Save.
4. On the phone, open JIM and sign in with your email and password. Create an account only if you do not already have one.

## Adding another person
Each person uses the same app and their own email. Signing in loads only that account’s rows.

1. In Supabase, **Authentication → Users → Add user**, and turn on **Auto Confirm**, or they tap **Create an account** on the phone.
2. They sign in with that email and password.
3. **Profile → Sign out** asks for the password again next time.

## My Split
Tap **Workout** on the bottom bar. It opens on today’s weekday. Tap another day to switch. **Semester** / **Break** is remembered on this phone. Each exercise shows sets x reps, rest, and notes. Tap the row to check it off. That writes the Done box back to the sheet. If the save fails, the check goes back. Abs and the other extras for that day sit underneath.

My Split reads the sheet live through the same Apps Script web app as the rest of JIM (`jim_url` and `jim_key` already on the phone). Edits in the sheet show up when you open Workout or tap refresh.

### One-time: redeploy Apps Script
The phone cannot see the split until the web app is redeployed. The /exec link stays the same. Nothing in this repo contains a token or that link.

1. Open the tracker’s Apps Script (Extensions → Apps Script).
2. Paste `apps-script/split.gs` at the bottom of Code.gs. Leave `JIM_SPREADSHEET_ID` blank if the script is bound to the sheet. If Code.gs already opens the tracker with `openById`, paste that same id into `JIM_SPREADSHEET_ID` and do not commit it.
3. Inside `doGet`, after the token check and next to the `action=add` branch, add:

```javascript
var splitResponse = jimSplitHandle_(e);
if (splitResponse) return splitResponse;
```

4. Save. Deploy → Manage deployments → pencil on the **existing** web app → Version: **New version** → Deploy. Do not create a second deployment. Who has access stays **Anyone**.
5. On the phone, open JIM and tap **Workout**. If it says the web app needs a new version, the old deployment is still serving. Repeat step 4.

Demo mode never calls the sheet. Checks there stay in the preview only.

## Demo mode
Open `demo.html` (e.g. https://jaylennunnally.github.io/Jim-fitness-pwa/demo.html) to see the dashboard filled with fictional sample data from `demo.js`, including a sample split. Demo mode never contacts a sheet and never saves anything. Useful for screenshots.

`demo.html` is its own address so a phone that still has the older saved app (`jim-shell-v1`) does not open that saved copy when you ask for the sample view. That older copy treated `?demo=1` as the normal tracker and could log into the connected sheet.

Locally: `python3 -m http.server 8080` in this folder, then open http://localhost:8080/demo.html.

## Updating
When you change any app file, bump the cache name in `sw.js` (`jim-shell-vN`) so installed phones pick up the new version.

JIM can log a meal into the same Supabase tables the phone reads. Run migration 0005, then follow `docs/JIM_LOGGING.md`. Profile has Delete account and a Privacy policy link. The same policy is `privacy.html`.
