# FieldFit — project overview, status and system design

AceSolutions (UKM student team) × **TCP Red Bull Malaysia** (legal client: Yee Lee Marketing Sdn Bhd).
Front-line sales candidate assessment platform. 10-week client project, Nov 2026 – Jan 2027.

Last updated: 22 Dec 2026, evening (Week 8). Keep this file current after each weekly meeting.

| | |
|---|---|
| Repo | https://github.com/a209895-ukm/FieldFit (`main`) |
| Old browser demo (retired — don't share) | https://a209895-ukm.github.io/FieldFit/ — turn off in GitHub Settings → Pages |
| **Test version (use this for all testing)** | https://fieldfit-test-849807655150.asia-southeast1.run.app |
| Google Cloud project | `fieldfit-tcp-redbull` (Free Trial, expires **23 Mar 2027**) |
| Client meeting | Every Wednesday 4:00–4:30 PM, Microsoft Teams |
| Client IT | Lim Well Shen (IT Executive), Lim Chee Hang (IT Manager) |
| Reporting | Weekly log to supervisor (accomplished / next week / blockers) |

---

## 1. Ideal outcome (definition of done, Week 10)

1. HR, hiring managers and the master admin sign in with a one-time email code or their Microsoft account (invite-only) and share one workspace.
2. HR invites candidates by job role; each candidate gets a personal single-use link that works on any phone or laptop, no login.
3. The candidate takes the role's assessment (client question pool, timers, tab-switch lock, spoken task) and it is scored with the client's rules.
4. Results, recordings and integrity flags appear for HR and the assigned hiring manager; a person makes every hiring decision.
5. All data is stored permanently in Cloud SQL and Cloud Storage in Singapore; recordings and records are purged after 180 days (PDPA).
6. Running cost stays around **RM 64/month** for ~500 monthly active users.
7. The Google Cloud project, billing and documentation are handed over to the client's IT team before the trial ends.

---

## 2. Current status

Estimates as of 22 Dec 2026. Adjust after each meeting.

```
Overall                     ████████████████░░░░  ~80%

Requirements & client rules ████████████████████  100%
Staff / HR interface        ██████████████████░░   90%
Candidate interface         █████████████████░░░   85%
Question bank & import      ████████████████░░░░   80%
Cloud infrastructure        ██████████████████░░   90%
Server has client features  █████████████████░░░   85%   (booking journey still browser-only)
Staff sign-in & security    ████████████████░░░░   80%   (email codes, rate limits built; email sender + Microsoft app to set up)
Testing (devices, UAT)      ██████░░░░░░░░░░░░░░   30%
Handover & documentation    ████░░░░░░░░░░░░░░░░   20%
```

### Timeline

| Week | Focus | Status |
|---|---|---|
| 1 | Kick-off meeting with client | Done |
| 2 | Re-proposal; question-bank input form sent | Done |
| 3–4 | HR / admin interface | Done — accepted 2 Dec (time filter requested) |
| 5–6 | Candidate interface; full walkthrough shown | Done |
| 7 | Cloud setup proposal and cost estimate (RM 63.95/month) | Done |
| 8 | Deploy to Google Cloud, database linked, load test, client trial | **In progress** |
| 9 | Server catches up with client features; staff sign-in; testing | Planned |
| 10 | UAT fixes, handover to client IT, training | Planned |

---

## 3. Decisions log

| Date | Decision |
|---|---|
| Nov 2026 | Platform branded **TCP Red Bull Malaysia** (never show "Yee Lee") |
| Nov 2026 | Three staff roles: Master Admin, HR, Hiring Manager (sees only assigned candidates) |
| Nov 2026 | Client's IT first asked for SharePoint — **superseded** in Dec |
| Dec 2026 | Host on **Google Cloud**; no SharePoint embed; candidates open links without sign-in; invitations by email |
| Dec 2026 | **Option B**: AceSolutions creates and runs the Google Cloud project, adds client IT as owners and moves billing at handover |
| Dec 2026 | BM and Mandarin for candidates **on hold** (English first) |
| Dec 2026 | Client question bank imported from Excel; client documents redrawn as exhibits, never published |
| 16 Dec 2026 | **Basic (Micro) Cloud SQL plan**, Singapore region (KL region not available in the calculator) |
| 16 Dec 2026 | Staff access options presented: company-email sign-up or **invite-only (recommended)** |
| 22 Dec 2026 | Google Cloud Free Trial started (RM 1,235 credit) — covers the build; Kabel RM 200 fund no longer blocking |
| 22 Dec 2026 | Server switched to Cloud SQL (PostgreSQL) + Cloud Storage; load test passed |
| 22 Dec 2026 | Server now runs the same business logic as the browser demo (`lib/demo-api.ts`), so client rules exist in one place |
| 22 Dec 2026 | Interview booking: when a candidate confirms a slot, email a calendar invite (.ics) to the candidate and the interviewer; Microsoft preferred (send through Microsoft Graph from a company mailbox) |
| 22 Dec 2026 | Security for IT: email one-time codes, optional Microsoft sign-in, rate limits, demo accounts off, sign-in audit, HSTS. Only Master Admin for now: a209895@siswa.ukm.edu.my; client IT admins (cheehang.lim@ylm.com.my, wellshen.lim@ylm.com.my) to be added later |
| 22 Dec 2026 | Confirmed the client is on **Microsoft 365**: tenant "Yee Lee Marketing Sdn. Bhd." (`a4605400-0782-422a-82db-8a1a3666288a`). FieldFit app registered in Microsoft Entra (UKM tenant, multi-tenant, allowed tenants: UKM + Yee Lee) |
| 22 Dec 2026 | All testing uses the Cloud Run link only; the GitHub Pages demo is retired (it is public and shows client branding and sample questions) |
| 23 Dec 2026 | Candidates confirm their invited email with a 6-digit code before starting (only the invited person can take the test). Candidate text English only for now; BM and Mandarin in Week 9 |

---

## 4. System design

### Architecture

```mermaid
flowchart LR
  C[Candidate<br/>phone or laptop] -->|personal link /assess/token| R
  S[HR / Hiring Manager / Admin<br/>browser] -->|/employer| R
  R[Cloud Run: fieldfit-test<br/>Node 24 server<br/>serves React app + /api] -->|Unix socket, max 5 connections per copy| D[(Cloud SQL<br/>PostgreSQL 16, db-f1-micro<br/>daily backups)]
  R -->|recordings| B[(Cloud Storage<br/>fieldfit-recordings-tcp<br/>deleted after 180 days)]
  R -->|password| K[Secret Manager<br/>db-pass]
```

All in Google Cloud, region **asia-southeast1 (Singapore)**. No servers to manage: Google runs the machines, OS, patches and backups.

### Components

| Part | Technology | Where |
|---|---|---|
| Frontend | React 19, TypeScript, Vite 8, Tailwind 4, shadcn-style UI, recharts | `app/`, `components/` |
| Server | Node 24, plain `node:http`. Runs the shared business logic in `lib/demo-api.ts`, loading and saving only the records each request needs | `server/index.ts`, `server/http.ts`, `server/api.ts` |
| Staff sign-in | Email one-time code (6 digits, 10 min, 5 tries) or Microsoft sign-in (OpenID Connect + PKCE); invite-only; signed HttpOnly cookie (12 h); rate limits; sign-ins in the audit log | `server/auth.ts` |
| Candidate access | Hashed single-use invite token + one-browser session cookie | `server/api.ts` |
| Database layer | PostgreSQL when `DB_SOCKET`/`DB_HOST` is set, SQLite file otherwise | `server/database.ts`, `db/migrations/` |
| Recordings | Cloud Storage when `BUCKET` is set, local files otherwise | `server/audio.ts` |
| Browser demo | Whole API simulated in the browser + localStorage | `lib/demo-api.ts`, `lib/client-api.pages.ts` |

### Three ways the app runs

| Mode | Command | Data | Use |
|---|---|---|---|
| Browser demo (GitHub Pages) | `npm run dev:pages` / `npm run prepare:pages` | This browser only | Public demo, has **all client features** |
| Local server | `npm run dev` | SQLite in `.data/` | Development and tests |
| Cloud Run | `gcloud run deploy …` | Cloud SQL + Cloud Storage | Client trial and production |

### Data model (PostgreSQL)

| Table | Holds |
|---|---|
| `workspace_state` | One row (`main`): settings, rules, question bank and staff users, as JSON, with a version |
| `records` | One row per candidate: the full candidate document (role, level, manager, questions, answers, scores, flags, review, decision, outcomes) as JSON, plus token hash, session hash and a version |
| `audit` | Who did what and when, including every sign-in, failed code and unknown email (PDPA audit trail) |
| `login_codes` | One pending sign-in code per email (hashed), with expiry and attempt count |
| `rate_events` | Recent sign-in attempts per IP and email, for rate limits across instances |
| `workspaces`, `members`, `candidates` | Old tables from the first server version; no longer used |
| `_migrations` | Which migration files have run |

Dates are stored as ISO text. Migrations run automatically on start-up, guarded by an advisory lock. Every update checks the record's version, so two people saving the same record at once get "reload and try again" rather than overwriting each other.

### Security and privacy

- **Staff sign-in is invite-only.** Only emails a Master Admin added (or `ADMIN_EMAILS`) can sign in. Demo accounts are off on the server.
- **One-time email codes:** 6 digits, valid 10 minutes, 5 attempts, stored only as a hash. The sign-in page never says whether an email has an account.
- **Sign in with Microsoft** (optional): OpenID Connect with PKCE, state and nonce checks; only existing staff emails are accepted. Their Microsoft MFA policy then applies.
- **Rate limits:** 3 code requests per email and 10 per IP per 15 minutes; 20 code checks per IP per 15 minutes; about 1,200 API requests per IP per minute.
- **Sessions:** signed HttpOnly, SameSite cookie, 12 hours; removing a user ends their access immediately. Sign-ins, failed codes and unknown emails are written to the audit log.
- **Headers:** HSTS (HTTPS only), no framing, no MIME sniffing, no referrer, strict Content Security Policy for the app.
- **Only the invited person can start:** a candidate's link holds a random token stored only as a hash. To start, they enter a 6-digit code emailed to the invited address (3 codes per 15 minutes, 5 tries each), so a forwarded link is useless. Starting the test then binds it to one browser. Turn off with `CANDIDATE_EMAIL_CHECK=off` (e.g. during a load test).
- Writes are rejected unless they come from the site's own address (`PUBLIC_ORIGIN`).
- Database is not on the internet; only Cloud Run reaches it through the Cloud SQL connector. The password is in Secret Manager.
- Recordings bucket is private; uploads ≤ 6 MB (about two minutes); only staff of the owning workspace can play them.
- Records and recordings older than 180 days are purged (bucket lifecycle rule + admin purge).
- Scores inform the interview; a person always decides. Never auto-reject.

### Cloud Run settings

| Setting | Value | Why |
|---|---|---|
| `HOST` | `0.0.0.0` | Cloud Run must reach the server |
| `PUBLIC_ORIGIN` | `https://fieldfit-test-849807655150.asia-southeast1.run.app` | Origin check for saves; always use this address |
| `DB_SOCKET` | `/cloudsql/fieldfit-tcp-redbull:asia-southeast1:fieldfit-db` | Cloud SQL connection |
| `DB_NAME`, `DB_USER` | `fieldfit`, `fieldfit_app` | |
| `DB_PASS` | secret `db-pass` | |
| `BUCKET` | `fieldfit-recordings-tcp` | Recordings |
| `ADMIN_EMAILS` | `a209895@siswa.ukm.edu.my` | Bootstrap Master Admin(s); comma-separated |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `MAIL_FROM` | e.g. `smtp.gmail.com`, `587`, sender address | Sends sign-in codes |
| `SMTP_PASS` | secret `smtp-pass` | Mail password / app password |
| `SESSION_SECRET` | secret `session-secret` | Signs sign-in cookies |
| `MS_CLIENT_ID`, `MS_TENANT` | from the Entra app registration | Optional Microsoft sign-in |
| `MS_CLIENT_SECRET` | secret `ms-client-secret` | Optional Microsoft sign-in |
| max instances | 3 | 3 × 5 connections stays under the Micro plan's ~25 |
| min instances | 0 | Matches the cost estimate; first visit after idle takes a few seconds |

---

## 5. Cost

Google Cloud Pricing Calculator, MYR, 15 Dec 2026, ~500 monthly active users (candidates, HR and admin):

| Component | RM / month |
|---|---|
| Cloud Run (app + API, incl. ~8 GB bandwidth) | 6.86 |
| Cloud SQL PostgreSQL, Micro, 10 GB, daily backups | 56.26 |
| Cloud Storage (recordings, 180-day deletion) | 0.82 |
| **Total** | **63.95** |

- About 88% is the always-on database, so cost barely moves with users: ~RM 73/month at 1,000 users (approximation).
- Upgrade path if performance requires: dedicated core (1 vCPU, 3.75 GB) about RM 285/month for the database (estimate — confirm in the calculator).
- Budget alert: RM 80/month, emails at 50 / 90 / 100%, credits excluded so it tracks real usage.
- Free Trial credit RM 1,235 until 23 Mar 2027 covers the build. **Billing must move to the client before then.**

### Load test (22 Dec 2026, Cloud Run + Cloud SQL Micro)

`node scripts/load-test.mjs <url> 50` — 50 candidates at the same time, each: open → start → autosaves → 300 KB voice upload → submit.

| Step | Requests | Median | 95th pct | Slowest |
|---|---|---|---|---|
| Dashboard | 2 | 250 ms | 250 ms | 250 ms |
| Invite | 50 | 30 ms | 41 ms | 43 ms |
| Open test | 50 | 156 ms | 246 ms | 260 ms |
| Start | 50 | 290 ms | 302 ms | 312 ms |
| Autosave | 300 | 238 ms | 308 ms | 968 ms |
| Voice upload | 50 | 1,673 ms | 1,971 ms | 9,880 ms |
| Submit | 50 | 599 ms | 824 ms | 835 ms |

**Result: 50/50 completed, 0 failed requests, 11.8 s total.** Database actions stayed under 1 s; the slow voice uploads come from Cloud Run starting extra copies under a sudden burst and the upload size, not the database.

---

## 6. Step-by-step implementation

### Done

1. Requirements captured from the client's Question Bank Input Form (Final, 18 Nov 2026) and meetings — see `CLAUDE.md` for client rules.
2. HR / admin interface and candidate interface built; public browser demo on GitHub Pages.
3. Cloud setup proposed and priced (Week 7 deck: `..\FieldFit Week 7 update.pptx`).
4. Google Cloud project `fieldfit-tcp-redbull` created under the Free Trial; budget alert set.
5. Test deploy to Cloud Run; fixed `HOST`, `PUBLIC_ORIGIN` and the `/login` route.
6. Server switched to PostgreSQL + Cloud Storage (`server/database.ts`, `server/audio.ts`); all 34 API checks pass on both SQLite and PostgreSQL.
7. Cloud SQL Micro instance, recordings bucket (180-day rule), Secret Manager password and permissions created.
8. Redeployed with the database linked; load test passed (section 5).
9. Server rebuilt to run the browser demo's business logic: job roles and blueprints, role question pools, client scoring and integrity flags, staff roles and hiring-manager visibility, tab-switch and time-limit auto-submit, open-ended marking, reviews, decisions, export, users and purge. 57 server checks pass on SQLite and PostgreSQL (`npm run test:api`).

### Deployment runbook (Cloud Shell)

```bash
gcloud config set project fieldfit-tcp-redbull
gcloud services enable run.googleapis.com sqladmin.googleapis.com storage.googleapis.com \
  artifactregistry.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com

# Database (once)
gcloud sql instances create fieldfit-db --database-version=POSTGRES_16 --edition=ENTERPRISE \
  --tier=db-f1-micro --region=asia-southeast1 --storage-size=10GB --backup-start-time=18:00
gcloud sql databases create fieldfit --instance=fieldfit-db
gcloud sql users create fieldfit_app --instance=fieldfit-db --password='…'
printf '…' | gcloud secrets create db-pass --data-file=-

# Recordings bucket (once)
gcloud storage buckets create gs://fieldfit-recordings-tcp --location=asia-southeast1 \
  --uniform-bucket-level-access --public-access-prevention
echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":180}}]}' > lifecycle.json
gcloud storage buckets update gs://fieldfit-recordings-tcp --lifecycle-file=lifecycle.json

# Permissions for Cloud Run (once)
SA=$(gcloud projects describe fieldfit-tcp-redbull --format='value(projectNumber)')-compute@developer.gserviceaccount.com
gcloud projects add-iam-policy-binding fieldfit-tcp-redbull --member=serviceAccount:$SA --role=roles/cloudsql.client
gcloud projects add-iam-policy-binding fieldfit-tcp-redbull --member=serviceAccount:$SA --role=roles/secretmanager.secretAccessor
gcloud storage buckets add-iam-policy-binding gs://fieldfit-recordings-tcp --member=serviceAccount:$SA --role=roles/storage.objectAdmin

# Deploy (every release) — from the repo folder after git pull
gcloud run deploy fieldfit-test --source . --region=asia-southeast1 --allow-unauthenticated \
  --add-cloudsql-instances=fieldfit-tcp-redbull:asia-southeast1:fieldfit-db \
  --update-env-vars=HOST=0.0.0.0,PUBLIC_ORIGIN=https://fieldfit-test-849807655150.asia-southeast1.run.app,DB_SOCKET=/cloudsql/fieldfit-tcp-redbull:asia-southeast1:fieldfit-db,DB_NAME=fieldfit,DB_USER=fieldfit_app,BUCKET=fieldfit-recordings-tcp \
  --set-secrets=DB_PASS=db-pass:latest --max-instances=3 --min-instances=0

# Check
gcloud run services logs read fieldfit-test --region=asia-southeast1 --limit=20   # look for "database: postgres"
gcloud run services update fieldfit-test --region=asia-southeast1 --update-env-vars=CANDIDATE_EMAIL_CHECK=off   # load test only
STAFF_EMAIL=a209895@siswa.ukm.edu.my node scripts/load-test.mjs https://fieldfit-test-849807655150.asia-southeast1.run.app 50
gcloud run services update fieldfit-test --region=asia-southeast1 --update-env-vars=CANDIDATE_EMAIL_CHECK=on    # back on
```

Use `--update-env-vars`, never `--set-env-vars` (it wipes the others). Rollback: Cloud Run → service → Revisions → route traffic to the previous one.

### Remaining

| # | Task | Owner | Target |
|---|---|---|---|
| 1 | Move the interview-booking and approval journey (progression rules, interview slots, booking, confirmations — `app/journey-state.ts`) from browser storage to the server. On slot confirmation, email an Outlook calendar invite (.ics, METHOD:REQUEST) to the candidate and the interviewer through Microsoft Graph (needs IT: Entra app registration with Mail.Send limited to one sender mailbox) | Tan | Week 9 |
| 2 | Set up the code sender (SMTP) and, when IT agrees, the Microsoft app registration; then add the client's Master Admins (Lim Chee Hang, Lim Well Shen) | Tan | Week 8–9 |
| 3 | Invitation emails through Gmail; draft wording for client review | Team | Week 9 |
| 4 | Import the full question pools (`FieldFit_QuestionPools.xlsx`) on the server — never commit the file | Teammate A | Week 9 |
| 5 | Device tests: laptop, Android (mobile data), iPhone Safari, tablet; then client UAT with a feedback form | Team | Week 9–10 |
| 6 | Server redirects unknown paths to the app instead of a blank 404 | Tan | Week 9 |
| 9 | Default question counts are short until the client pools are imported (e.g. Entry 20 instead of 24) | Teammate A | Week 9 |
| 7 | Rename service `fieldfit-test` → `fieldfit` for production; optional company domain | Tan | Week 10 |
| 8 | Handover (section 8) | Team | Week 10 |

---

## 7. Open items and risks

| Item | Impact | Action |
|---|---|---|
| Interview booking and approval journey is still stored in each staff browser | Booking slots and approvals aren't shared between staff or devices | Remaining task 1 |
| Email codes go to whoever controls the mailbox | Mailbox security is the client's | Microsoft sign-in lets their MFA policy apply |
| Microsoft sign-in not yet tested against a real tenant | May need small fixes when IT registers the app | Test with IT once the app is registered |

| Free Trial ends 23 Mar 2027 | Project is shut down if billing isn't moved | Move to client billing at handover |
| Micro database has no uptime guarantee | IT concern about speed | Load test passed; upgrade path documented |
| Data in Singapore, client believed Malaysia | Residency question | Confirm with client; move to KL region when available |
| Kabel RM 200 fund / invoice | No longer blocking (trial credit) | Clarify whether still needed for after handover |
| Warranty / support after handover not agreed | Client expectation | Team to agree terms, put them in the handover doc |
| Windows checkout shows line-ending-only changes | Noisy commits | Commit specific files; keep LF endings |

---

## 8. Handover checklist

- [ ] Client IT added as **Owner** on `fieldfit-tcp-redbull` (add first, remove our accounts after)
- [ ] Billing moved to the client's billing account (before 23 Mar 2027)
- [ ] Budget alert recipients updated to client IT
- [ ] Master admin account created from the client's email
- [ ] Production service name and URL confirmed; `PUBLIC_ORIGIN` updated
- [ ] This document, the runbook and the cost estimate sent to IT
- [ ] Staff training session held
- [ ] Warranty / support terms agreed in writing
- [ ] Client IT grants admin consent for the FieldFit Microsoft app (if their tenant requires it)
- [ ] Client IT registers FieldFit in their own Microsoft Entra tenant; swap `MS_CLIENT_ID` / `ms-client-secret` in Cloud Run (the current registration belongs to UKM)
