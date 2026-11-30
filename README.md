<p align="right"><sub><b>🇬🇧 English</b> · <a href="README.de.md">🇦🇹 Deutsch</a></sub></p>

<p align="center">
  <img src="docs/assets/banner.svg" alt="campus a Payouts: monthly payout claims for a student newspaper" width="100%">
</p>

<p align="center">
  <a href="https://puffybooy.github.io/campus-a-honorarnoten/"><img src="https://img.shields.io/badge/Try_the-live_demo-ff7a59?style=for-the-badge&logo=githubpages&logoColor=white" alt="Live demo"></a>
  <img src="https://img.shields.io/badge/PHP-8.1+-0f1b33?style=for-the-badge&logo=php&logoColor=white" alt="PHP 8.1+">
  <img src="https://img.shields.io/badge/No_framework-no_build_step-0f1b33?style=for-the-badge&logo=javascript&logoColor=white" alt="No framework, no build step">
</p>

A web app that handles the **reward payouts** for the authors of **campus a college** (an Austrian student newspaper) and **campus a** (a student magazine). Authors log each article once it is published and submit **one claim per month**. The editorial team reviews it, and accounting downloads every approved claim of the week as **a single PDF** or a **SEPA file**, pays, and marks the week as paid.

It runs on ordinary shared hosting, with no server to maintain and no build step.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/editor-review.jpg" alt="Editorial review screen with a claim, checkboxes per item and automatic hints"></td>
<td width="50%"><img src="docs/screenshots/accounting.jpg" alt="Accounting screen with open total, weekly batch, PDF and SEPA export"></td>
</tr>
<tr>
<td align="center"><sub>Editorial review: every item checked, with automatic hints</sub></td>
<td align="center"><sub>Accounting: weekly batch as PDF or SEPA transfer file</sub></td>
</tr>
</table>

<sub>The interface is in German, since it is used by an Austrian newsroom.</sub>

## 🔁 How it works

```mermaid
flowchart LR
    A["✍️ Author<br/>logs articles"] --> B["📤 Monthly claim<br/>per publication"]
    B --> C{"🧐 Editors<br/>review"}
    C -- approve --> D["💶 Accounting<br/>weekly PDF + SEPA"]
    C -- return --> A
    D --> E["✅ Paid"]
```

<table>
<tr>
<td width="50%" valign="top">

### ✍️ Authors
- Request access, then set up the account in one go: password, address, bank details and a profile link
- **Import your own articles** straight from campus-a-college.at and campus-a.at with title, date and section
- Amounts pre-filled from the reward rate per publication, each article can only be claimed once
- Submit one claim per publication per month, follow its status, withdraw it while it's still under review
- Generator for invoices to **other clients** (Word or PDF)

</td>
<td width="50%" valign="top">

### 🧐 Editors
- Inbox with status tabs, filters, search and keyboard shortcuts
- Large review view: tick each item, open the article, see hints like "amount above rate" or "already claimed elsewhere"
- Change amounts (with a required note), internal comments, history, bulk approve
- Bank details and addresses are **never sent** to the editors' browsers

</td>
</tr>
<tr>
<td valign="top">

### 💶 Accounting
- Open total, paid this year, payout account
- Approved claims grouped by **calendar week**
- One PDF per week in the layout of the official template, or emailed to yourself
- **SEPA bulk transfer file** (pain.001.001.09, validated against the official schema) for online banking

</td>
<td valign="top">

### 🛠️ Admins
- Approve access requests, invite links with fixed roles, manage accounts and roles
- Reward rates per publication, payout account, operator details for imprint and privacy policy
- Dashboard with to-dos and system health, audit log with CSV export
- Daily automatic backups, data export, branded HTML emails with retry queue

</td>
</tr>
</table>

## 🧱 How it's built

| Part | Details |
|---|---|
| Frontend | Plain JavaScript modules, no framework and no build step; works as a PWA |
| Backend | PHP 8.1+ on Apache, runs on standard shared hosting (World4You) |
| Database | MySQL or a single SQLite file; tables are created and migrated automatically |
| Documents | Word claims generated from the official `.docx` template in the browser (JSZip), PDFs with [pdf-lib](https://pdf-lib.js.org) |
| Articles | No API exists, so the server reads the public TYPO3 profile and article pages and caches them |
| Two modes | **Demo** on GitHub Pages (data only in the browser) and **server mode** (shared database, permissions enforced on the server); same code |
| CI/CD | GitHub Actions runs the tests, publishes the demo and deploys to the web host over SSH, with a database backup first |
| Shared rules | IBAN checks, numbering and rates exist in JavaScript and PHP; a test makes sure both calculate the same |

## 🔒 Security

- All permissions are checked on the server; editors never receive IBANs or addresses, not even in emails
- bcrypt password hashes, mandatory password change after the first login, one-time login links
- Session cookie `HttpOnly`, `Secure`, `SameSite=Strict`, stored only as a hash
- CSRF protection, login rate limiting, strict Content Security Policy, HTTPS with HSTS
- Code, database and backups are locked away from the web via `.htaccess`
- Cookie consent with "necessary only" by default; no ads, tracking or analytics

## ⚡ Performance

A load test fills an empty database with about **190 accounts, 10,000 claims, 30,000 items and 50,000 log entries**. Every function responds in **under 100 ms** (MariaDB, one core); the editors' list went from over 600 ms and 18 MB of JSON to 15 ms and about 180 KB.

```bash
npm run lasttest
```

## 🚀 Try it

**Online:** open the [demo](https://puffybooy.github.io/campus-a-honorarnoten/) and pick a demo account. Password for all of them: `demo1234`.

| Role | Account | What you see |
|---|---|---|
| First login | `neu@demo.at` | account setup with a start password |
| Author | `maria@demo.at` | my month, my claims, profile |
| Editors | `redaktion@demo.at` | review screen |
| Accounting | `buchhaltung@demo.at` | payout screen |
| Admin | `admin@demo.at` | admin screen and everything else |

> [!TIP]
> Log in as an author in one tab and as the editors in another. Changes show up in the other tab automatically.

**Locally:**

```bash
npm run dev          # demo on http://localhost:5173
npm run dev:server   # server mode on http://127.0.0.1:3000 (needs PHP 8.1+)
npm test             # all tests: helpers, permissions, workflows, protection, emails
npm run paket        # build the package for the web host
```

Installing on a web host, automatic deployment, emails, backups and everything else is documented step by step in the **[German README](README.de.md)**.

## 📄 License

All rights reserved. The source code is public so it can be viewed, but it may not be used, copied, modified or distributed without my written permission. The campus a logos and the payout template belong to campus a Medien GmbH; the bundled libraries are MIT licensed. Details: [LICENSE](LICENSE).


---

<p align="center"><sub>Built by <a href="https://github.com/PuffyBooy">Alexander Höbe</a> in Vienna</sub></p>
