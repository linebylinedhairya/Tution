# TuitionOS

## Put it online with GitHub (quickest path)

1. **Extract the ZIP.** Open the `TuitionOS-Firebase` folder. Drag **all the files inside it** into a new **public** GitHub repository (Add file → Upload files). `index.html` must be at the top level of the repo, not inside another folder.
2. In the repo go to **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `(root)` → Save.** After a minute or two your link is `https://YOURNAME.github.io/REPONAME/`.
3. Do the **Firebase setup** below (accounts, database, rules, and pasting your web config into `firebase-config.js`), then upload the edited `firebase-config.js` to GitHub again (Add file → Upload files replaces it).
4. In Firebase → Authentication → Settings → **Authorized domains**, add `YOURNAME.github.io`.

The Firebase web config is not secret; the security rules protect the data. Never upload real salary sheets or Excel backups to the public repo.

## What's new in this version

- **Matches the centre's salary-slip workbook:** the printed slip and the Excel download use the same layout as `Integrity_Center_for_Learning_Salary_Slip_Editable.xlsx` (`Sheet1` with the same 18 columns and formulas, plus one slip sheet per teacher). Extra-class pay is included in *Other Earnings*, as in your sheet. Address, phone and email on the slip are editable under Settings.
- Teacher form now has **Employee ID, Designation and Date of joining**.
- The preview opens instantly (Firebase only downloads when it is connected).
- **Admin can close a forgotten timer** (Overview → Classes in progress → Close timer). It goes to Approvals marked "closed by admin".
- **Teacher reminders:** "haven't logged today's class" and "your timer has been running longer than usual".
- **Forms instead of pop-up boxes** for approving teachers and editing rate, usual hours, start time, teaching days and UPI ID.
- **Approvals:** hours over the usual are flagged; extra classes are labelled; one tap approves all regular sessions within usual hours, or everything.
- **Backup nudge** if no Excel backup was downloaded in 30 days. Backups now include an "All sessions" sheet, and fall back to a CSV file if the Excel library cannot load.
- **Slow-connection helpers:** a "Working…" bar while saving (double taps are ignored), an offline warning, and a saved copy of the app so it still opens on weak signal.
- **Publish the updated `firestore.rules`** (they now allow the admin to close a forgotten timer).

TuitionOS is a shared, phone-friendly hours and payroll app for a small tuition centre. Teachers start and stop a class timer, submit regular or extra-class time, and cannot edit submitted history. The admin reviews every session, manages teacher access and hourly rates, prepares salary slips, exports a monthly Excel workbook, and tracks UPI payments.

The app is designed to run as a static site on GitHub Pages or Firebase Hosting, with Firebase Authentication and Cloud Firestore on the no-cost Spark plan. It does not need a computer at the centre to stay on, and it does not include paid Cloud Functions or a payment gateway.

## What is included

- Separate-looking Teacher and Admin sign-in screens on one shared app.
- Teacher access requests. New accounts remain pending until the admin approves them.
- Server-timestamped **I’m in class now** and **I’ve left class** actions, one running timer per teacher, and locked submissions.
- Separate regular and extra-class hours; an extra class requires a short note.
- Admin approval or rejection, normal-hours context, and correction requests.
- Per-teacher hourly rate (₹150 default), usual hours, start time, weekdays, department, employee ID and UPI ID.
- Payroll totals based only on admin-approved hours, with editable incentives and deductions before final approval.
- Payslip print layout with salary in words; use the browser’s **Save as PDF** option.
- One Excel workbook with a `Sheet1` monthly summary and one salary-slip sheet per teacher.
- Admin-only UPI handoff. It opens a compatible UPI app when available; TuitionOS never asks for a UPI PIN and does not verify bank completion. The admin records the result and optional transaction reference.
- A local interactive preview with fake sample data.

## Preview it

Open `index.html` through a local web server or publish the project as a static site, then choose **Preview the app**. Demo records stay in that browser and never connect to Firebase.

## Connect Firebase on the free plan

Firebase setup is a one-time step for the centre owner. Keep the project on **Spark** and do not add a billing account. Firebase may pause a feature when a free quota is reached; it does not automatically bill a Spark project for over-quota usage. Firebase can change its free plan over time, so download monthly Excel backups.

1. Create a Firebase project and register a **Web app** in Project settings.
2. In **Authentication → Sign-in method**, enable **Email/Password**.
3. In **Firestore Database**, create a database. Open **Rules**, paste the contents of `firestore.rules`, and publish them.
4. Copy the Firebase web configuration into `firebase-config.js`. The web configuration identifies your project; it is not an admin secret. Do not add a Firebase Admin SDK key to this website.
5. Create the first owner account in **Authentication → Users → Add user**. Then create a Firestore document at `users/{that-user-uid}` with fields:
   - `uid` (string): the Auth user UID
   - `name` (string): owner’s name
   - `email` (string): owner’s sign-in email
   - `role` (string): `admin`
   - `active` (boolean): `true`
   - `createdAt` (timestamp): current time
6. Create `settings/centre` if you want to set a centre name and `defaultRate` (number, start with `150`). This is optional; TuitionOS has sensible defaults.
7. Publish the static files. For GitHub Pages, place these app files at the published site root so `index.html` is the page that opens. In **Settings → Pages**, publish the repository branch/folder that contains `index.html`.
8. In Firebase **Authentication → Settings → Authorized domains**, add the GitHub Pages hostname (for example, `your-name.github.io`).
9. The owner signs in using **Admin**. Teachers open **Teacher → Request teacher access**, then the owner approves the request and sets the rate, usual hours, workdays and UPI ID.

There is deliberately no public admin sign-up. The first admin is created in the Firebase console so a visitor cannot claim the owner account. No Firebase Cloud Function is required for the app’s normal flow.

## UPI and salary notes

The UPI shortcut is a handoff from the website to an installed UPI app. It pre-fills the teacher’s UPI ID, approved amount and salary note when the app supports that link. The payer must check the name and amount and confirm inside their own UPI app. TuitionOS never stores or sees a UPI PIN, and it cannot independently confirm a transfer without a payment-provider integration.

Regular pay = approved regular hours × that teacher’s hourly rate. Extra-class earnings = approved extra-class hours × that rate. Incentives and other earnings are added; leave-without-pay and other deductions are subtracted. Values are rounded to whole rupees. A final admin approval locks the saved payroll record.

## Tests

Requires Node.js 18 or newer. Run `npm test` for payroll, time-zone, rounding, number-to-words and UPI-link tests. The Firebase security rules are included for publishing to the Firestore project; this ZIP is not connected to a live Firebase account yet.

## Backups

Download the monthly Excel workbook after payroll is approved and keep it somewhere private. Firebase Spark does not include paid Firestore backup and restore features. The project’s records contain staff and salary data; restrict repository access if you later add real employee information to files.
## Open it on Windows

1. Extract the ZIP first.
2. In the `TuitionOS-Firebase` folder, double-click `Start-TuitionOS.bat`.
3. It opens `http://127.0.0.1:8000` in your regular browser. Keep the small server window open while you use it; close that window to stop the local preview.

Opening `index.html` directly as a `file://` address can leave the page on its loading screen because browser modules require a local web address. ChatGPT's built-in browser cannot read files from your computer. A shareable online link also requires publishing the app and connecting the centre's Firebase project as described below.

