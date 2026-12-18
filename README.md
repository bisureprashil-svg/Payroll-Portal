# Payroll Update Request Portal

A static website (GitHub Pages) backed by the free Firebase plan (Firestore database + Authentication).
Emails open pre-filled in each person's own email app.

| Page | Address | Who | Password |
|---|---|---|---|
| Request form | `https://<you>.github.io/<repo>/` | Employees (open link) | none |
| Dashboard | `…/#/dashboard` | Supervisors and Payroll Admin | `2027` |
| Main Admin | `…/#/admin` | Main Admin | `1996` |

## How it works

1. **Employee** fills in Company, Department, Employee #, name, email, reason and details, and submits.
   The request gets a reference (e.g. `PR-261217-N3PT`) and is logged in the current **pay period**
   (the biweekly period whose 14 days include the submission date). Their email app then opens with a message to their supervisor / Payroll, ready to send.
2. **Routing**
   - *Time card issue* and *OT approval* → the **supervisor(s)** of that department approve or reject.
     On approval the request goes to Payroll, and the approval email copies Payroll Admin.
   - *Vacation request* and *Sick Call Request* → go straight to **Payroll Admin**.
   - Which reasons need a supervisor is a tick box on the Admin page.
3. **Payroll Admin** sees every request, approves (if needed) and clicks **Mark as processed** once it is entered
   in the payroll system. Payroll can also move a request to another pay period.
4. **Rejecting** always requires a reason; the employee receives it by email.
5. Emails to the employee: **approved → processed**, or **not approved + reason** (sent by the person who clicks).

**KPI and Reports tab** (Payroll Admin and Main Admin only): totals, processed %, rejection rate,
requests past their processing date, average turnaround, average supervisor response time, charts by
pay period / reason / department / status / company, **pay period report (CSV, opens in Excel)** and a
**full backup** (JSON + CSV of everything).

**Admin settings tab** (Main Admin only): companies, departments, supervisors (name, email, departments),
Payroll Admin emails, request reasons, portal web address, and the pay period
schedule. **Save and publish** makes the changes live for everyone immediately.

**Pay periods**: 2026 is copied exactly from your payroll schedule (PP1 ending 2025‑12‑28 … PP27 ending
2026‑12‑27). After PP27 the next period is **2027 PP1** (ending 2027‑01‑10, pay date 2027‑01‑15). 2027 is
generated every 14 days (processing = Tuesday after period end, pay = Friday). Fix any holiday dates on the
Admin page; "+ Add 2028" generates the next year.

---

## Try it right now (demo mode)

Push the folder to GitHub and turn on Pages (step 1 below) without filling in Firebase. The site runs in
**demo mode**: data stays in that browser only.

## Go live — step by step

### 1. GitHub Pages
1. Create a repository (e.g. `payroll-portal`) and upload everything in this folder.
2. Repository → **Settings → Pages** → Source: *Deploy from a branch*, branch `main`, folder `/ (root)`.
3. Your link will be `https://<github-user>.github.io/payroll-portal/`.
4. Add the logos to `assets/` (see `assets/README.txt`).

### 2. Firebase project
1. https://console.firebase.google.com → **Add project**.
2. **Build → Firestore Database → Create database** (production mode, a region near you, e.g. `northamerica-northeast2`).
3. **Firestore → Rules**: paste the contents of `firestore.rules` and **Publish**.
4. **Build → Authentication → Get started → Email/Password → Enable**.
5. **Authentication → Users → Add user** twice:
   - `dashboard@payroll-portal.app` with password `2027-payroll`
   - `admin@payroll-portal.app` with password `1996-payroll`

   (People only type `2027` / `1996`; the site adds `-payroll` because Firebase needs 6+ characters.
   To change a password later, change it here — e.g. `5555-payroll` means people type `5555`.)
6. **Authentication → Settings → Authorized domains → Add** `<github-user>.github.io`.
7. **Project settings (gear) → Your apps → Web `</>`** → register the app, copy the `firebaseConfig`
   values into `js/config.js`, commit. The demo banner disappears and the site is live.
8. Sign in at `…/#/admin`, add supervisors + Payroll Admin emails, set the portal web address, **Save and publish**.

### 3. Emails — no email service needed

Nothing is sent automatically, and there is nothing to set up or pay for. After someone clicks
**Submit, Approve, Mark as processed or Reject**, the portal opens **their own email app** (Outlook, Gmail, Apple Mail…)
with a new email already filled in: recipient, subject and all the request details. They check it and press **Send**.

| When | Who sends | To | CC |
|---|---|---|---|
| Employee submits | Employee | Supervisor(s) of that department (Time card / OT) or Payroll Admin emails (Vacation / Sick Call) | the employee |
| Approved | Supervisor or Payroll | Employee | Payroll Admin emails (when a supervisor approves) |
| Processed | Payroll Admin | Employee | — |
| Rejected | Supervisor or Payroll | Employee (includes the reason) | — |

The email window also has **Outlook on the web** and **Gmail** buttons for people who use email in the browser rather
than an app, plus **Copy text** as a backup. Supervisor and Payroll emails come from the Admin settings page, so add
them there. Very long details are shortened in the email (the full text is always in the portal).


---

## Security notes (please read)
- Request data is protected by Firebase rules: anyone with the link can **submit** a request, but only
  someone signed in with the dashboard or admin password can **read** or change requests, and only the
  Main Admin can change settings or delete requests.
- Supervisors and Payroll Admin share one password (`2027`) as you asked, and pick their role after signing in,
  so a supervisor *could* choose "Payroll Admin". If that matters, ask for separate passwords per role.
- 4‑digit passwords are easy to guess. Firebase slows down repeated wrong attempts, but consider longer
  passwords once everyone is used to the system.

## Files
```
index.html            page shell
css/styles.css        styling
js/config.js          ← your Firebase / email settings
js/app.js             form, dashboards, KPI, reports, admin
js/store.js           Firebase / demo data layer
js/payperiods.js      pay period schedule
js/emails.js          email wording (edit here to change the text)
assets/               logos
firestore.rules       database security rules
```
