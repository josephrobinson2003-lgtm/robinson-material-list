# Set up the private Robinson Electrical backend

Do these steps in the company Google account, RobinsonElectricalLlc@gmail.com.
Nothing in this folder is deployed by itself. The phone stays disconnected until
you paste the web app address and a token into that phone.

Do not put the admin key, employee tokens, Microsoft client secret, or refresh
token in git.

## 1. Create the Apps Script

1. Sign in to Google as RobinsonElectricalLlc@gmail.com.
2. Open https://script.google.com and create a project named Robinson Electrical backend.
3. Project Settings, check "Show appsscript.json".
4. Either paste the files in `backend/apps-script/` over the default files, or use clasp:
   - `npm install -g @google/clasp`
   - `clasp login` as that Google account
   - Put the script ID from Project Settings into `backend/apps-script/.clasp.json`, replacing `REPLACE_WITH_SCRIPT_ID`
   - From `backend/apps-script`, run `clasp push`
5. In the Apps Script library dialog, add the OAuth2 library with ID
   `1B7FSrk5Zi6L1rSxxTDgDEUsPzlukDsi4KGuTMorsTQHhGBzBkMun4iDF`, identifier `OAuth2`.
   Use the latest version the dialog offers if version 43 is not listed. The
   `appsscript.json` in this folder already names version 43.

## 2. Script Properties

Project Settings, Script properties. Add:

| Property | Value |
| --- | --- |
| ADMIN_KEY | A long random string you invent. This opens only the Microsoft authorization page. |
| MS_CLIENT_ID | From the Microsoft app in step 5. Leave blank until then. |
| MS_CLIENT_SECRET | From that same Microsoft app. Leave blank until then. |

Do not add employee tokens here. The script stores only hashes after step 4.

## 3. Deploy the web app

1. Deploy, New deployment, type Web app.
2. Execute as: Me (RobinsonElectricalLlc@gmail.com).
3. Who has access: Anyone. Employees do not have company Google accounts. The script still rejects calls that lack a valid employee token.
4. Copy the web app URL. It ends in `/exec`. That URL is what each phone saves. It is not a secret by itself, but do not publish it.

## 4. Sheet, Sunday trigger, and Jarred

1. In the editor, select `ensureCompanySheet` and Run. Approve the spreadsheet permission. The sheet is created in this Google account. Copy is not required. The script saves the spreadsheet id.
2. Select `installSundayTrigger` and Run. Approve the trigger permission. This schedules `sendWeeklyReports` for Sunday around 8:00 America/Chicago. Google can start weekly triggers a little late. The subject line is `Robinson Electrical Weekly Timecards YYYY-MM-DD to YYYY-MM-DD`.
3. Select the function `addJarred` and Run. Open Executions, or View > Execution log. The log prints `NEW TOKEN for Jarred (copy now, shown only once):` and the web app address. Copy the token into a password note and give it to Jarred. The script stores only a hash. For another person, edit `NEW_EMPLOYEE_NAME`, `NEW_EMPLOYEE_START_DATE`, `NEW_EMPLOYEE_VACATION_HOURS`, and `NEW_EMPLOYEE_HOLIDAY_HOURS` at the top of `Code.js`, then Run `adminAddNewEmployee`. Do not paste the token into git.
4. To see people, Run `adminListEmployees` or `showPtoPolicy`. To revoke someone, put their name or employee id in `EMPLOYEE_TO_REVOKE` and Run `adminRevokeEmployee`. The log does not show tokens.

## 5. Microsoft app for Job Photos

Employees never sign in to Microsoft. This registration is for Joe, once.

1. Open https://entra.microsoft.com or https://portal.azure.com with the personal Microsoft account that owns the Job Photos folder.
2. App registrations, New registration. Supported account types: personal Microsoft accounts.
3. Redirect URI, platform Web: `https://script.google.com/macros/d/SCRIPT_ID/usercallback`. SCRIPT_ID is the Apps Script project id from Project Settings, not the web app deployment id.
4. Certificates and secrets, New client secret. Put the client id and secret in the Script Properties from step 2. Do not commit them.
5. API permissions, Microsoft Graph, delegated `Files.ReadWrite` and `offline_access`. Grant admin consent if the portal offers it.
6. A personal Microsoft account cannot limit `Files.ReadWrite` to one folder in the portal. The script still refuses every path that is not a job photo path, and it refuses delete and rename. New photos must be under `Desktop/Robinson Electrical/Jobs/<contractor>/<job>/Photos`. Reads may also use the old `Job Photos` folder. Accounting stays blocked. That path check is the guard.
7. Open `WEB_APP_URL?adminKey=YOUR_ADMIN_KEY` while signed in to the company Google account. Choose "Authorize Microsoft once" and sign in as the Microsoft account that owns Job Photos.
8. The page should say Microsoft connected. The refresh token is stored by the OAuth2 library in Script Properties.

## 6. Phones

On each phone, open Robinson Electrical, Timecards, Server. Paste the `/exec` URL and that person's token. Save. The page should say the server answered. Until this is saved, time, material copies, and photos stay on the phone.

Confirming a day sends only confirmed intervals. The phone still keeps the day if the server is down. Sending a material list still opens the existing email share, and also stores a copy without the $100/$85 fields when the server is configured.

Job photos stay "not connected" until step 5 is finished. After that, any employee token can browse Job Photos. Timecards and material lists stay limited to the employee whose token was used.

## 7. Smoke test

Replace the URL and token. Do not paste a real token into a ticket or into git.

```bash
curl -s -X POST "https://script.google.com/macros/s/DEPLOYMENT_ID/exec?path=/api/health" \
  -H "content-type: text/plain;charset=utf-8" \
  -d '{"path":"/api/health"}'
```

Expect `"ok": true` and `"photos": false` before Microsoft is authorized, then `"photos": true` after.

```bash
curl -s -X POST "https://script.google.com/macros/s/DEPLOYMENT_ID/exec?path=/api/timecards" \
  -H "content-type: text/plain;charset=utf-8" \
  -d '{"path":"/api/timecards","token":"TOKEN_FROM_addEmployee"}'
```

Expect `"entries": []` the first time. A second person's token must not return the first person's rows.

A path such as `Accounting` or `Job Photos/../Accounting` must come back as an error and must not create a file.

## 8. Bid scopes

See `backend/SCOPE.md`. To load a price-free task list, post to `/api/scope/upsert` with the admin key. The proposal text may still contain prices; the script removes them before saving. Redeploy the web app after replacing `Logic.js` and `Code.js`. The first geocode may ask you to approve the script again. No new OAuth scope was added. Maps uses the external-request scope already in `appsscript.json`.

The phone posts JSON with header `content-type: text/plain;charset=utf-8`. Apps Script still reads `e.postData.contents`. A JSON content type makes the phone send a CORS preflight, which the web app does not answer.

## 9. PTO

Vacation time is separate from paid holiday hours. Each employee's allowance, holiday hours, and anniversary are stored on that employee's record. They are not Script Properties, and a new employee does not inherit Jarred's dates. `PTO_RENEWAL_DATE`, `PTO_ALLOWANCE_HOURS`, and `PTO_HOLIDAY_HOURS` are ignored.

Jarred's record, if he was added before this change, does not get those numbers by itself. In the Apps Script editor run `setJarredPtoPolicy`, or `setEmployeePtoPolicy("Jarred", "2025-10-27", 120, 56)`. `addJarred` sets the same policy when it creates his token. For anyone else, run `setEmployeePtoPolicy(name or employeeId, "YYYY-MM-DD", allowanceHours, holidayHours)`. Until that runs, their phone says PTO is not set up yet. `showPtoPolicy` lists each person and does not include tokens.

A revoked or unknown token is rejected on timecards, materials, photos, and PTO. The phone signs out and clears the cached hours and PTO. The PTO rows stay in the Pto sheet.

Run `installPtoReminderTrigger` once. It emails RobinsonElectricalLlc@gmail.com each morning when an approved day off is 14 days away, and also if an approval inside that window was not already announced. A request starts as pending. It is not on the calendar and it is not taken out of the balance. On the PTO tab, a token with role owner or admin (`setEmployeeRole`) sees Approve and Deny. Approving stores the row as scheduled, writes the event on Joe's calendar (`JOB_CALENDAR_ID`, the same calendar as job events), and the balance then includes those hours. Vacation hours and paid-holiday hours are separate. A request is vacation unless the phone marks it Paid holiday. The Pto sheet gains a `kind` column; a blank kind stays vacation. Denying stores denied and leaves both balances unchanged. A request already stored as scheduled stays booked. Approving with less than 14 days' notice emails immediately. Cancelling a future approved day deletes that event from Joe's calendar. If the calendar id is missing or the calendar is not shared, the approval still saves and the phone says the calendar did not update. The Sunday timecard email also lists pending requests, approved days in the next 14 days, and each person's vacation and holiday balances. The allowance is the full year amount from each person's start date. There is no monthly accrual until Joe sets a rate.

Redeploy after pasting `Logic.js`, `Code.js`, and `Store.js`. Approve the calendar permission when Apps Script asks. `ensureCompanySheet` adds a Pto tab.

## 10. Holiday logo

Script property `THEME_OVERRIDE` is optional. Leave it blank or set `auto` and the phone picks the mark from the Chicago date. Set `off` for the plain logo. Set one theme name to force it without a new app build: `new-year`, `mlk`, `groundhog`, `valentines`, `presidents`, `st-patricks`, `easter`, `arbor-day`, `earth-day`, `mothers-day`, `memorial-day`, `fathers-day`, `juneteenth`, `july-4`, `labor-day`, `columbus`, `halloween`, `veterans`, `thanksgiving`, `christmas`, `fall`, `winter`, `happy-holidays`. A `subtle-` name such as `subtle-easter` forces that holiday's quiet lead-in.

`GET /api/theme` and `/api/health` return that value and nothing else from Script Properties. Health does not require an employee token. An unknown name is treated as `auto`. The calendar scope is new for PTO events. Theme lookup itself adds no scope.

## 11. Shared jobs, material lists, and proposals

Paste the changed files, then deploy a new web app version. Do not deploy until you have read this section. Nothing in git turns the new trigger on.

Files to replace:

- `Logic.js`
- `Code.js`
- `Store.js`
- `Graph.js`

`appsscript.json` did not change. The calendar scope and `Files.ReadWrite` are already there. No new OAuth scope was added.

1. Run `ensureCompanySheet`. That adds a Jobs tab and a `listKind` column on Materials. Old material rows stay. A blank `listKind` means the regular materials list.
2. On the phone that should edit jobs, that person needs an employee token with role `owner` or `admin`. Run `setEmployeeRole("Joe", "owner")` after that token exists (`addEmployee` or `adminAddNewEmployee` if it does not). Crew tokens can read the list and cannot add, rename, or archive. To let every token edit, set script property `JOBS_CREW_EDIT` to `yes`. Leave it unset otherwise.
3. The materials form picks a job from that list and can mark the list `Trim`. Sending keeps `listId` and `jobId`. Any phone with a token can open the job on the Scope tab and see the materials list, the trim list, and proposal links. Renaming a job keeps its id, so existing lists stay on it.
4. Proposals are read-only. The script lists only these two folders on the Microsoft account that already authorized Job Photos:

   - `Desktop/Robinson Electrical/Accounting/.Proposals`
   - `Desktop/Robinson Electrical/Accounting/.Proposals/Job Proposals`

   A file is shown on a job only when the job's saved address appears in the file name. Other files are not sent to the phone. Their names are written to the Apps Script execution log. Bids, invoices, and the rest of Accounting stay blocked, and the script never writes in those folders. The link is the OneDrive `webUrl` for the account that authorized Microsoft. A phone that is not signed into that Microsoft account may be asked to sign in before the file opens. Confirm the folder path after deploy; a 404 leaves the job with no proposal link.

## 12. Job calendar

Joe's jobs live on his personal calendar, `josephrobinson2003@gmail.com`, in America/Chicago. The script runs as RobinsonElectricalLlc@gmail.com and cannot see that calendar until it is shared.

1. In Google Calendar, open that calendar's settings and copy the Calendar ID. It is often `josephrobinson2003@gmail.com`.
2. Share the calendar with RobinsonElectricalLlc@gmail.com and choose **Make changes to events**.
3. Script property `JOB_CALENDAR_ID` = that calendar id. Approved PTO uses this same id. It is not written to the company account's own calendar.
4. Run `installJobCalendarTrigger` once. It schedules `syncJobCalendar` every hour. Pasting the script does not create the trigger.
5. Until the share and the property are both in place, the phone says the calendar is not connected and the sync returns `calendar-id-missing` or `calendar-not-shared`. It does not write to the company calendar that PTO already uses.

An event is attached to a job only when its title or notes contain exactly one saved job address. If the same text also contains the word `trim`, the trim list is written into the event; otherwise the materials list is. The address has to match the saved spelling (`St` and `Street` are not treated as the same). Two addresses, or `trim` with no address, are flagged in the app and left unchanged. A personal event with neither an address nor `trim` is ignored.

PTO is unchanged: a request is still written straight onto the company calendar as scheduled. There is no pending or approval step.

## 13. Job photos inside each job folder

New photos are saved at:

`Desktop/Robinson Electrical/Jobs/<Contractor>/<Street, City>/Photos/<Rough-In|Trim|Finished>/<file>`

The subfolder name is `Photos`. The contractor folder is chosen from the Jobs sheet `client` column. A blank client uses `Homeowners`. `BluSky Restoration` uses the existing folder `BluSky`. Any other client must match a folder name exactly (ignoring capital letters). A client that does not match is not given a new contractor folder.

Paste these files over the ones in the Apps Script project, then deploy a new web app version:

- `Logic.js`
- `Code.js`
- `Graph.js`

`Store.js`, `MakeToken.js`, and `appsscript.json` do not change for this. No new OAuth scope was added. Do not run the migration as part of deploy.

Older photos under `Job Photos` still show. To move them, after the new version is deployed:

1. In the Apps Script editor, select `migrateJobPhotosDryRun` and Run.
2. Open Executions, or View > Execution log. It lists `MOVE`, `UNMATCHED`, and `AMBIGUOUS` lines. It does not move files.
3. Fix any unmatched client on the Jobs sheet, or leave those photos where they are. Do not guess a folder for them.
4. When the listing is right, select `migrateJobPhotosApply` and Run it with the argument `true` (`migrateJobPhotosApply(true)`). Running it with no argument only repeats the dry run.

The web app never calls either function.
