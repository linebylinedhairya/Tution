Integrity Centre of Learning for Teachers helps a learning centre keep class hours and monthly pay in one place. Teachers log their sessions; the centre reviews those hours before they are used in payroll.

### What it does

- **For teachers:** run a class timer, enter a missed start or end time, see whether a session is awaiting review, and request a correction when something needs fixing.
- Teachers choose a class level from 1st through 12th class when starting or backfilling a regular class.
- Teachers and admins can request a password reset from the matching sign-in screen.
- Class names can be edited by an admin in Settings and are used in teacher session logs.
- **For admins:** approve or return submitted sessions, manage teacher access, set pay details, and prepare and approve monthly payroll.
- Session approvals, correction requests and payroll approvals use in-app forms. Payroll approval includes a final review list with flags for missing rates, empty hour totals, or sessions longer than 12 hours.
- Approving a class session or payroll requires a note. Session review notes appear in teacher history and payroll approval notes appear on the payslip.
- Teacher photos remain in the app profile and are not printed on salary slips.
- The dashboard and payroll sections use consistent coloured icons, including a green rupee mark for monthly payroll. Payroll exports offer a one-click monthly backup and include class levels and approval notes.
- **For the team:** view and print salary slips, open a UPI payment link, mark a payment as paid, and export payroll and session records to Excel. If the spreadsheet library cannot load, the app offers a CSV export.
- **Activity history:** teachers can review their own activity and admin changes affecting their records; admins and accountants can review centre history. Class submissions, reviews, teacher access and rate changes, payroll approvals, payment status changes, and monthly backup downloads are recorded in an append-only Firestore collection. Monthly downloads include an Activity history sheet.
- **After-login acknowledgment:** each active user must read and acknowledge the recordkeeping terms before using the app. The same terms and acknowledgment status are available under About & Terms. The acknowledgment documents app procedures and does not replace a signed appointment letter or applicable law.

There’s an interactive preview with sample teacher and admin workspaces. It runs in the browser and does not save real staff records. Sign-in and persistent centre data require connecting Firebase Authentication and Cloud Firestore. The Firestore rules limit record access by role, including teachers’ access to their own sessions and payslips.

**Deployment note:** publish the updated `firestore.rules` with Firebase CLI (`firebase deploy --only firestore:rules`) before using the new activity history and acknowledgment in a live centre. These rules make activity records readable only to the relevant roles and prevent app users from editing or deleting them. Keep regular exported monthly backups and signed staff documents with the centre’s records.

**Built with:** JavaScript · Firebase Authentication · Cloud Firestore · HTML/CSS · PWA
- **Teacher branding:** the teacher-team mark appears in the sign-in, workspace and installed-app icons. The full logo artwork is included as `integrity-teacher-logo.svg` and `integrity-teacher-logo.png` for larger placements.
- **Progressive web app:** the manifest includes an install description, language, education/business categories, desktop/mobile screenshots, and shortcuts for class review and payroll. Relative manifest paths keep the app working from GitHub Pages under `/Tution/`.
- PWA options that need a separately published native app, an assigned IARC rating, extra trusted domains, or server/device integrations (such as file/protocol handling, sharing, widgets, Edge side panel, background sync, and push notifications) are intentionally not declared until those capabilities are built and configured. Class-time and payroll actions remain explicit so attendance/pay records are not silently submitted in the background.
