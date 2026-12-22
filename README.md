# FOD Monitoring Dashboard

A static web dashboard for the Field Operations Division monitoring sheet. No build step and no dependencies.

## Run it

```
python -m http.server 8080
```
Then open http://localhost:8080. (Opening `index.html` directly may also work, but a local server is more reliable.)
To share it, host the folder on any static host (an internal server, GitHub Pages, Netlify and so on).

## Where the data comes from

`assets/js/config.js` → `sheetCsvUrl`: the monitoring tab, published to the web as CSV
(Google Sheet → File → Share → Publish to web). Google refreshes the published copy about every 5 minutes.
The dashboard fetches it on load, on **Refresh data**, and automatically every 10 minutes while the page is open (`settings.autoRefreshMinutes` in `config.js`; paused while the tab is hidden). If the sheet can't be reached, it shows the last copy loaded in that browser.

Columns are read **by position** (see `columns` in `config.js`), because the last column (MACHINERIES / INFRA) has no header.
If columns are inserted or moved in the sheet, update those numbers.

The tab is in "long" format: every row is either a **TARGET** or an **ACCOMPLISHMENT** (column REPORT TYPE) with its own
quantity, amount, beneficiaries (male/female), groups and month.

## How the figures are computed

- All TARGET and ACCOMPLISHMENT rows with the same **program + MFO + province + municipality + activity** are combined into one
  **activity line**, and their quantities, amounts, beneficiaries and groups are summed (`aggregate()` in `assets/js/data-source.js`).
- Completion level of each activity line (Kankanaey, with English; names, colours and ranges in `levels` in `config.js`,
  thresholds in `statusOf()` in `data-source.js`):
  - **Nakdeng** (Completed): 100% of target or more
  - **Makmakdeng** (Nearly completed): 90–99%
  - **Daan makdeng** (Partially completed): 50–89%
  - **Manrugi pay lang** (Not yet completed): 0–49%
  - **No target set**: accomplishment with no matching TARGET row (usually a spelling or location mismatch between the two rows)
- **Completion rate** = lines that are Nakdeng, Makmakdeng or Daan makdeng (50% or more of target) ÷ lines with a target.
  The same rule is used in the summary, the program cards and every chart. Percentages are rounded down, so 99.6% shows as 99%.
- **Period** filters the rows *before* they are combined, so "2nd quarter" compares Q2 targets with Q2 accomplishments.
  An accomplishment reported in Q2 against a target scheduled in another quarter therefore shows as "No target set" in the Q2 view.
  Rows without a month appear only in the whole-year view.
- Units are mixed (hectares, bags, units…). The completion rate counts activity lines. The monthly quantity chart adds quantities, so pick a unit in that chart for an exact comparison.
- The AMOUNT column is entered in **thousands of pesos**; the dashboard multiplies it by 1,000 (`amountMultiplier` in `config.js`) and shows full pesos (₱).

## Using the dashboard

Filters are in the left side bar (a **Filters** button on narrow screens). Click **User guide** in the header (it also opens automatically on a person's first visit). The **Showing** bar, and the tag on each chart, always state which period, program, province and other filters are applied. Programs have checkboxes, so several can be viewed together (tick Corn and Rice, for example); **Show all** clears them. Clicking a bar in *Status by program* also ticks or unticks that program.

## Settings (admins)

Roles in `config.auth.users`: `"superadmin"` (Settings and Accounts), `"admin"` (Settings) and `"viewer"` (dashboard only).
Super admins and admins see a **Settings** button. It controls:

- which programs and provinces are included (unticked ones are left out of every number, chart, table and export,
  and the Showing bar lists them as "Not included");
- whether "No target set" lines are shown;
- which levels count toward the completion rate (default: Nakdeng, Makmakdeng, Daan makdeng);
- auto-refresh interval, activities per page and the default Monitoring details view.

The site has no server, so **Save** applies the settings in that browser only. To apply them for everyone, click
**Copy settings for everyone**, replace the `settings: { … },` block in `assets/js/config.js` with the copied text,
raise the `?v=` number in `index.html`, and push. Like the login, this is a convenience, not access control.

Super admins also get **Accounts** in Settings: add viewer, admin or super admin accounts (the password is hashed in the
browser) and remove accounts. Changes are kept as a draft in that browser and take effect once the super admin clicks
**Copy accounts for everyone**, replaces the `users: [ … ],` list in `config.js` with it, raises `?v=` and pushes.

## Login

The dashboard opens with a sign-in screen (`assets/js/auth.js`). Accounts are listed in `config.js` under `auth.users`
as a salted PBKDF2 hash, never the password itself.

- **Add a user / change a password:** open `tools/make-user.html` in a browser, fill in the form, paste the generated line
  into `auth.users`, bump `?v=` in `index.html`, commit and push.
- **Remove a user:** delete their line. Anyone signed in with that account is signed out on their next visit.
- Sessions last 12 hours, or 7 days with "Keep me signed in".

**Limits:** this is a convenience gate, not real security. The site's files, including the published sheet link, can still be
read by someone who looks at the page source. Use real server-side accounts when data entry moves into our own system.

## Moving to our own system later

Only `assets/js/data-source.js` touches the source. Replace `fetchRaw()`/`normalize()` with a call to the new API
that returns records of the same shape (documented at the top of that file). Charts, filters and table stay unchanged.

## Logos

The DA and DA-CAR logos are one image: `assets/img/da-da-car-logo.png`. To change it, replace that file (keep the name).

## Publishing an update

After changing any CSS/JS file, bump the `?v=` number on the `<link>`/`<script>` tags in `index.html` so browsers load the new files instead of cached ones.

## Files

- `index.html`: layout
- `assets/js/config.js`: data URL, column map, page size
- `assets/js/csv.js`: CSV parser
- `assets/js/data-source.js`: fetch, clean (place codes, month names, activity codes/units), combine into activity lines
- `assets/js/charts.js`: dependency-free bar/column/ring charts, crop icons and tooltips
- `assets/js/app.js`: side-bar filters, KPIs, charts, monitoring details (grouped table / cards, search, sort, fullscreen), CSV export
