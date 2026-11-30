# JIM Fitness – PWA
Standalone home-screen app (dark navy / baby blue). Opens instantly from cache, refreshes data in the background.

Live: **https://jaylennunnally.github.io/Jim-fitness-pwa/** (GitHub Pages paths are case-sensitive – keep the capital **J**.)

No personal data, token, or spreadsheet id lives in this repo: the /exec link and token are typed on the phone and stored only in that phone's localStorage.

## Setup (one person)
1. Apps Script: replace Code.gs with Code.v2 (from JIM). In `setupToken()` replace `CHANGE-ME-...` with your own long random phrase, Save, choose **setupToken** in the Run menu, click **Run**. Then paste `apps-script/split.gs` at the bottom of Code.gs and add the one hook described under **My Split** below.
2. Deploy → Manage deployments → pencil → Version: New version, **Who has access: Anyone** → Deploy. (Same /exec link.)
3. GitHub: Settings → Pages → Deploy from a branch → main / (root) → Save.
4. iPhone Safari: open https://jaylennunnally.github.io/Jim-fitness-pwa/ → Share → **Add to Home Screen** → open JIM from the icon → paste /exec link + token → Connect.

## Adding another person
Everyone uses the same app link, but each person gets their **own** tracker sheet, Apps Script deployment, and token. Never share one person's /exec link or token with someone else – it would show and edit that person's data.

Do **not** use File → Make a copy on an existing person's tracker. That would copy their food and weight data, and the script is tied to a specific spreadsheet id, so a copy can still point at the original sheet.

1. Create a new empty spreadsheet with the same tabs and headers (This Week, Food Log, Daily Log, Semester Split, Break Split, Abs & Extras). Leave the logs empty. The split tabs use Day, Focus, #, Exercise, Sets x Reps, Rest, Notes, Done. A day’s later rows can leave Day and Focus blank. Abs & Extras is a stack of small tables: a title row, a header row, then the items. Weekday columns (Mon, Wed, …) are the checkboxes.
2. Attach a fresh Apps Script pointed at **that new spreadsheet id**. Set a **new** token in `setupToken()` and run it, then Deploy → New deployment → Web app, access **Anyone**. This gives a new /exec link.
3. On their iPhone, open the app link above in Safari → Add to Home Screen → paste **their** /exec link + token → Connect.
4. To switch a phone to a different sheet, tap **Change connection** at the bottom of the dashboard. Connecting a new link clears the old cached data on that phone. Another open tab on that phone reloads onto the new sheet.

## My Split
On the dashboard, tap **My Split**. It opens on today’s weekday. Tap another day to switch. **Semester** / **Break** is remembered on this phone. Each exercise shows sets x reps, rest, and notes. Tap the row to check it off. That writes the Done box back to the sheet. If the save fails, the check goes back. Abs and the other extras for that day sit underneath.

My Split reads the sheet live through the same Apps Script web app as the rest of JIM (`jim_url` and `jim_key` already on the phone). Edits in the sheet show up when you open the tab or tap refresh.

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
5. On the phone, open JIM and tap **My Split**. If it says the web app needs a new version, the old deployment is still serving. Repeat step 4.

Demo mode never calls the sheet. Checks there stay in the preview only.

## Demo mode
Open `demo.html` (e.g. https://jaylennunnally.github.io/Jim-fitness-pwa/demo.html) to see the dashboard filled with fictional sample data from `demo.js`, including a sample split. Demo mode never contacts a sheet and never saves anything. Useful for screenshots.

`demo.html` is its own address so a phone that still has the older saved app (`jim-shell-v1`) does not open that saved copy when you ask for the sample view. That older copy treated `?demo=1` as the normal tracker and could log into the connected sheet.

Locally: `python3 -m http.server 8080` in this folder, then open http://localhost:8080/demo.html.

## Updating
When you change any app file, bump the cache name in `sw.js` (`jim-shell-vN`) so installed phones pick up the new version.
