# FieldFit — AceSolutions × TCP Red Bull Malaysia

Front-line sales candidate assessment MVP. Built by AceSolutions (UKM student team) for **TCP Red Bull Malaysia**
(legal client: Yee Lee Marketing Sdn Bhd; the platform must show the TCP Red Bull Malaysia name, never "Yee Lee").
Started as the Kabel DXP challenge entry; now a 10-week client project (Nov 2026 – Jan 2027).

- Live demo: https://a209895-ukm.github.io/FieldFit/ (GitHub Pages, `main` branch, repo root)
- Client meeting: every Wednesday 4:00–4:30 PM, Microsoft Teams. Weekly log due each week.
- Client source material (outside this repo, in `..\`): `FieldFit_Question_Bank_Input_Form (Final)_18.11.2026.xlsx`,
  meeting transcripts in `..\Meeting summary + transcript\`, proposal PDFs in `..\output\`.

## Current focus (from Week 4)

Progress on the clean-up (28 Nov): new sign-in, Dashboard, invite pop-up (manual or file upload), Interviews board,
Settings and Question bank are done. Start guide is hidden (`SHOW_GUIDE` in `app/main.tsx`). Run locally with `npm run dev:pages`.

Week 6 (9 Dec):
- Candidates page: invited-date range filter; export downloads only the people shown.
- Candidate side rebuilt in the staff style (`cx-` classes): welcome → rules and consent → practice round with a
  spotlight tour (`lib/practice.ts`, 3 unscored items with redrawn exhibits) → timed test → spoken task → review.
  Forward only; a question whose timer runs out is recorded in `timedOut` and counts as skipped.
- Tab switches: 3 warnings, the 4th switch locks and submits (`DEFAULT_MAX_WARNINGS = 3`).
- Question pools: Import Excel reads `FieldFit_QuestionPools.xlsx` (one sheet per job role, 42 items each) and
  tags items with `roles`; each role's test is drawn from its own pool. The pool file is the client's: import it,
  never commit it.
- Scenarios show as the document they refer to (`lib/exhibits.ts`, from "Related sample file"). Client documents
  are redrawn, never published.
- Bahasa Malaysia and Mandarin for candidates are **on hold**: `CANDIDATE_LANGUAGES_ON = false` hides the choice.
  Translations stay in `app/assess/[token]/copy.ts`.
- Still to do: candidate outcome / booking screens (`app/candidate-journey.tsx`) still use the older style.


**Clean up and simplify the prototype.** It has too many screens, buttons, banners and notices. It feels
complicated for HR staff and for candidates, many of whom take the test on a phone in Bahasa Malaysia.

- Aim for fewer screens, one obvious primary action per screen, and less explanatory text.
- Keep every client-agreed feature (list below). Merge or hide things; don't delete capability unless the team agrees.
- Areas that feel heaviest (check with the team before removing):
  - Overview, Candidates and the 5-step HR journey overlap.
  - The "Sample profiles / My candidates" switch.
  - Repeated pilot banners and notices.
  - Demo guide and walkthrough "Demo controls".
  - The Assessments info page.
  - The long profile sheet with three tabs.
- Ask Tan before making big layout decisions. He prefers to give raw input first, then have it polished.

## Agreed features by interface

**Candidate** (personal single-use link, no login)
- Invitation and accept
- Language (EN / BM / 中文, switchable any time), consent and rules
- Unscored practice set
- Assessment sized by job level:
  - Random questions with shuffled options
  - Open-ended questions for Senior
  - Per-question and overall timers
  - Calculator on numerical items
  - Autosave
- Spoken task: listen to a voicemail, record a reply (or type it)
- Tab/window-switch warnings (3), then the next switch locks and auto-submits
- After submitting:
  - Path A: book an interview slot (Outlook link / .ics) and confirm attendance
  - Path B: HR review
- Application status

**HR**
- Rules: manual/automatic progression, benchmark, minimum section, maximum gap, warning limit
- Interview slots (manual upload)
- Invite candidates: job role, hiring manager, language
- Invite benchmark employees
- Results:
  - Radar chart and weighted score
  - Integrity flags
  - Strengths, gaps and risks, with interview probes
- Exception review: approve, hold or decline
- Mark open-ended answers; manual rubric vs AI-suggested score for the spoken reply
- Compare up to 3; CSV export
- Question bank: add, edit, retire, Excel import
- Interview decision (Hire / Hold / Reject)
- 3- and 6-month follow-up

**Master Admin:** everything HR can do, plus user accounts and roles, purge after 180 days (PDPA) and the audit trail.

**Hiring Manager:**
- Sees only assigned candidates; reviews them, marks answers and records the decision.
- Cannot invite, change rules or edit the bank.

Not built yet:
- Second spoken task for Junior roles
- Official logo and brand colours (waiting on the client)
- Reviewed BM and Mandarin translations of client questions
- Live Outlook sync and Microsoft 365 sign-in (waiting on IT)

## Client rules (source: the Final input form, tab "1. About the Job Roles")

- Job roles (`lib/client-config.ts`):
  - Entry: DSR, ME
  - Junior: SE
  - Senior: Roving Team Supervisor, ASM, SM
- Test length:
  - Entry: ~30 min, 24 questions + 1 spoken task
  - Junior: ~40 min, 30 questions + 2 spoken tasks
  - Senior: ~50 min, 26 questions + 3 open-ended + 1 spoken task
- Capability weights (NUM / LOG / SJT / PS / SLR / DDL):
  - Entry: 15 / 10 / 25 / 10 / 25 / 15
  - Junior: 20 / 10 / 15 / 15 / 20 / 20
  - Senior: 20 / 15 / 15 / 20 / 10 / 20
- Scoring (stored ×100):
  - Single answer: 1 / 0
  - Weighted judgement: +1 / 0 / −0.5 / −1, and **−2 for fraud or falsifying data**
  - Any answer at −1 or below raises an integrity flag, and the candidate always goes to HR.
  - Open-ended: Full 100 / Partial 50 / No credit 0, marked by a reviewer.
- Time per question: 90 s for judgement, 150 s for calculation and data, 480 s for open-ended.
- Keep field terms in English inside BM and Mandarin text: OOS, FEFO, facing, Sub-D, CN, Perfect Store, hit rate.
- Question bank: teammate A is building the full bank. Only 8 sample client questions are in `lib/client-bank.ts`.
  The full bank is loaded through Administration → Question bank → Import Excel, using the layout of tab "4. Your Questions".

## Hosting (decided Dec 2026)

Full status, system design, costs and the deployment runbook are in **`docs/PROJECT.md`**. Read it first and keep it updated.

- Google Cloud, project `fieldfit-tcp-redbull`, region asia-southeast1 (Singapore). Option B: we run the project and
  hand ownership and billing to the client's IT at handover. Free Trial credit until **23 Mar 2027**.
- Cloud Run service `fieldfit-test` (Node server) + Cloud SQL PostgreSQL 16 `fieldfit-db` (Micro) + Cloud Storage
  bucket `fieldfit-recordings-tcp` (180-day deletion). Estimate ~RM 64/month for ~500 monthly active users.
- Always open https://fieldfit-test-849807655150.asia-southeast1.run.app (it is `PUBLIC_ORIGIN`; the other run.app
  address fails the origin check).
- SharePoint / Microsoft hosting is no longer the plan. Staff email may be Google or Microsoft: keep sign-in provider-neutral.

## Architecture

- **Stack:** React 19, TypeScript, Vite 8, Tailwind 4 and shadcn-style UI (`components/ui`), lucide icons, recharts.
- **Two builds:**
  - `vite --mode pages` = static demo. `lib/client-api.pages.ts` routes `/api/*` to `lib/demo-api.ts` in the browser.
  - The normal build has a Node server in `server/`: PostgreSQL when `DB_SOCKET`/`DB_HOST` is set (Cloud SQL),
    SQLite in `.data/` otherwise (`server/database.ts`); recordings in Cloud Storage when `BUCKET` is set, local files
    otherwise (`server/audio.ts`). This is what runs on Cloud Run.
  - The server runs the **same business logic** as the browser demo: `server/api.ts` loads the records a request
    needs (tables `records` and `workspace_state`), runs `createDemoTransport` from `lib/demo-api.ts` on them and
    writes back what changed with a version check. Change client rules in `lib/demo-api.ts` only; both builds follow.
    Server-only extras: hashed invite tokens, one-browser candidate session cookie, signed staff cookie from
    `/api/session`, recordings (`server/audio.ts`). `npm run test:api` runs 57 HTTP checks against a running server.
  - Still browser-only: the interview booking / approval journey (`app/journey-state.ts`, localStorage).
  - Staff sign-in on the server (`server/auth.ts`): email one-time code or Microsoft sign-in, invite-only, rate-limited,
    signed `ff_staff` cookie. Demo accounts are off unless `DEMO_ACCOUNTS=on`; `ADMIN_EMAILS` seeds Master Admins.
    All settings are listed at the top of `server/auth.ts` and in `docs/PROJECT.md`.
- **Routing:** hash routes in Pages mode.
  - `#/`: welcome
  - `#/login`: staff sign-in
  - `#/employer`: workspace
  - `#/employee`: candidate home
  - `#/assess/<token>`: assessment
  - `#/assess/demo`: practice

Key files:

| File | What |
| --- | --- |
| `app/main.tsx` | Router |
| `app/welcome.tsx`, `app/login.tsx` | Entry pages, staff sign-in, `BrandMark` |
| `app/workspace.tsx` | Staff shell: sidebar (Dashboard, Candidates, Interviews, Question bank, Settings), invite dialog, compare |
| `app/dashboard.tsx` | Dashboard: stats, latest candidates, by job role, hiring managers |
| `app/bulk-invite.tsx`, `lib/candidate-import.ts` | Invite by CSV/TXT upload |
| `app/interviews.tsx` | Interviews board: To review → Waiting to book → Scheduled → Decide |
| `app/settings.tsx`, `app/hiring-rules.tsx` | Settings tabs; hiring rules with flow preview and confirm-to-save |
| `app/question-bank.tsx` | Question bank list, side-panel editor, retire, Excel import + template (`public/question-bank-template.xlsx`) |
| `app/approvals.tsx` | Old 5-step HR journey; now only used for Settings → Interview availability |
| `app/panels.tsx` | Candidate profile sheet (`Detail`), `Benchmarks`, `Admin` (rules, question bank, privacy, audit) |
| `app/users.tsx` | Master Admin user management |
| `app/assess/[token]/runner.tsx`, `copy.ts` | Candidate flow: welcome, rules, practice + tour, timed test, tab-switch lock, review; EN/BM/中文 text |
| `lib/practice.ts`, `lib/exhibits.ts` | Practice round items; document labels and figure highlighting for scenarios |
| `app/candidate-journey.tsx` | Candidate inbox, next step, booking |
| `app/demo-guide*.tsx` | Guided client walkthrough (Pages only) |
| `lib/demo-api.ts` | In-browser API: roles, invitations, scoring, auto-submit, export |
| `lib/assessment.ts` | Question types, question selection, scoring, integrity flags |
| `lib/client-config.ts` | Brand, job roles, blueprints, weights, time limits |
| `lib/approval.ts`, `lib/journey.ts` | Routing rules (weighted average, flags), Outlook link / .ics, journey state |
| `lib/question-bank.ts`, `lib/client-bank.ts`, `lib/bank-import.ts` | General items, sample client items, Excel import |
| `lib/session.ts` | Demo staff accounts and session |

Demo staff accounts (no password): `admin@`, `hr@`, `gt.manager@` and `mt.manager@company.example`.

## Commands

Node 24 is expected. Node 22 works with an `EBADENGINE` warning.

```sh
npm install
npm run dev              # Node server version, http://127.0.0.1:5173
npm run check            # tsc
npm test                 # assessment checks
npm run test:pages       # Pages demo API flow
npm run test:client      # client rules: roles, blueprints, scoring, auto-submit, Excel import
npm run test:api         # server checks; start the server with FIELDFIT_TEST_CODES=/tmp/codes.txt DEMO_ACCOUNTS=on ADMIN_EMAILS=boss@example.test, run with the same FIELDFIT_TEST_CODES
STAFF_EMAIL=you@example.com node scripts/load-test.mjs <url> 50   # 50 candidates at once; asks for your sign-in code
node --experimental-strip-types scripts/test-approval.mjs
node --experimental-strip-types scripts/test-journey.mjs
npm run prepare:pages    # build the demo into index.html + site-assets/ at the repo root
```

**Deploy:**
1. Run `npm run prepare:pages`.
2. Commit the source together with the generated `index.html` and `site-assets/`.
3. Push `main`. Pages publishes from the repo root.

## Conventions

- Every candidate-facing string needs EN, BM and 中文 (see the `copy` / `extra` objects in `runner.tsx`).
- Assessment scores inform the interview; a person always makes the hiring decision. Never auto-reject.
- Use only fictional people and data in demos. Never commit real candidate data or the client's sample files.
- This checkout is on Windows. Write files with LF line endings, and don't commit line-ending-only changes.
- Keep commits focused. Run `check` and the tests before pushing.
