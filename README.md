TuitionOS helps a learning centre keep class hours and monthly pay in one place. Teachers log their sessions; the centre reviews those hours before they are used in payroll.

### What it does

- **For teachers:** run a class timer, enter a missed start or end time, see whether a session is awaiting review, and request a correction when something needs fixing.
- **For admins:** approve or return submitted sessions, manage teacher access, set pay details, and prepare and approve monthly payroll.
- **For the team:** view and print salary slips, open a UPI payment link, mark a payment as paid, and export payroll and session records to Excel. If the spreadsheet library cannot load, the app offers a CSV export.

There’s an interactive preview with sample teacher and admin workspaces. It runs in the browser and does not save real staff records. Sign-in and persistent centre data require connecting Firebase Authentication and Cloud Firestore. The Firestore rules limit record access by role, including teachers’ access to their own sessions and payslips.

**Built with:** JavaScript · Firebase Authentication · Cloud Firestore · HTML/CSS · PWA
