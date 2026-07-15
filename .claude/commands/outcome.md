# /outcome - Archive an Application for Calibration

**Live application status is owned by the job-tracker app, not by this command.** The tracker (`http://127.0.0.1:4321`) is the single source of truth for where an application stands in the funnel (applied → screening → interview → … → offer / rejected), fed by the outbox "Đã nộp" flow and Gmail auto-updates. Do **not** use `/outcome` to log day-to-day status changes — update those in the tracker.

What `/outcome` still owns is what the tracker does **not** capture: the **per-application archive and the calibration feed for `/setup`**. It records:

- `search/documents/applications/<company>_<role>/` - the per-application archive (posting, submitted drafts, `outcome.md` with interview stages reached and feedback) that `/setup` Path A mines to calibrate `04-job-evaluation.md` and surface STAR candidates. **This is the reason to run this command.**
- `search/job_search_tracker.csv` - the **pre-submit worklist**. Its `status` column is only a coarse open/closed marker so `/scrape` and `/rank` stop re-surfacing a job you have already dealt with. It is a dedup/exclusion list, **not** a live status mirror of the tracker.

`/outcome` writes the archive; `/setup` interprets it. This command never edits the evaluation framework or profile files itself.

Run it when there is something worth archiving for calibration: an interview happened (capture the feedback), or the application reached a final result (hired / rejected / no response / etc.).

Follow these steps **in order**.

---

## Step 0: Parse Input

`$ARGUMENTS` may contain:

- Nothing → list open applications and ask which one to update
- A company name (optionally with a role), e.g. `/outcome acme` or `/outcome acme ml engineer` → target that application

---

## Step 1: Load State and Identify the Application

1. Read `search/job_search_tracker.csv`. If it does not exist, create it with the standard header:
   ```
   date,company,sector,role,role_type,channel,status,contact_person,fit_rating,notes,cv_file,cover_letter_file,source
   ```
2. **With an argument:** match rows case-insensitively on company (and role, if given). One match → proceed. Several → list them and ask. None → the application was made outside the workflow; collect company, role, date applied, channel, and posting URL from the user and add a tracker row.
3. **Without an argument:** list all rows still open (CSV `status` not `closed`) as a numbered table (company, role, date applied) and ask which to archive. If every row is `closed`, say so and stop. (For live funnel status, point the user to the tracker app — the CSV intentionally does not carry it.)
4. Derive the archive folder name: `search/documents/applications/<company>_<role>/` - lowercase, underscores for spaces (the convention documented in `search/documents/README.md`). Check whether the folder and an `outcome.md` already exist - if so, you are updating, not creating.

---

## Step 2: Collect What Happened

Ask the user what happened, then classify:

**Progress updates** (application still open):
- Interview invitation / stage scheduled or completed (phone screen, technical, case, final round)
- Offer received (not yet accepted or declined)

**Resolutions** (application closed) - these map to the status enum in `search/documents/README.md` that `/setup` parses:
- `hired` - accepted an offer
- `offer_declined` - received an offer, turned it down
- `rejected` - explicit rejection at any stage
- `no_response` - no reply; if the user is unsure whether to call it, note how long it has been since the last contact and let them decide - do not impose a cutoff
- `interview_only` - reached interviews but the process stalled or was abandoned without an explicit rejection

Also collect, without interrogating - one or two open questions are enough:
- Dates for the stages reached
- Any feedback received, verbatim where the user remembers it
- What they'd do differently, and any signal about what the company valued (these feed `/setup`'s calibration and STAR-candidate mining, so concrete beats polished)

---

## Step 3: Archive the Application Materials

Create or update `search/documents/applications/<company>_<role>/`. All content here is personal data - the folder is already gitignored (`search/documents/applications/**`), so nothing needs redacting.

1. **`cv_draft.tex` and `cover_letter.tex`** - copy (never move) the submitted files. Locate them via the tracker row's `cv_file`/`cover_letter_file` columns; if those are empty, look for `cv/main_<company>.tex` and `search/cover_letters/cover_<company>_*.tex`. If a file already exists in the archive, leave it - the archived version is what was actually submitted. If no draft files exist (application made outside `/apply`), skip with a note.
2. **`job_posting.md`** - if it already exists, leave it. Otherwise try WebFetch on the tracker row's `source` URL and save the posting text. If the URL is dead (postings expire fast - this is exactly why the archive matters), ask the user to paste the posting, or write a stub noting the posting is unavailable. **Never reconstruct a posting from memory.**
3. **`outcome.md`** - write or update it in exactly the format documented in `search/documents/README.md`, so `/setup` Path A parses it without special cases:

```markdown
# Outcome: <Company> — <Role>

**Status:** in_progress | hired | offer_declined | rejected | no_response | interview_only

**Date resolved:** YYYY-MM-DD   <- only when resolved; omit while in_progress

## Interview stages reached
- [x] Phone screen (YYYY-MM-DD)
- [ ] Technical interview
- [ ] Case interview
- [ ] Final round
- [ ] Offer received

## Notes
<feedback received, what to do differently, signals about what they valued -
appended per update with a date, never overwritten>
```

Update rules: tick stage checkboxes as they are reached (add the date in parentheses), append dated entries to Notes, and only change `Status` from `in_progress` to a final value on resolution. Re-running `/outcome` on the same application is idempotent - it appends new information, never duplicates or rewrites history.

---

## Step 4: Update the CSV Worklist (coarse dedup marker only)

The CSV is the pre-submit worklist, not the live tracker — so keep its `status` column **coarse**, just enough for `/scrape` and `/rank` to exclude this job from future results:

- Still open (interview scheduled, offer pending, awaiting reply) → leave it as `applied` (or set it to `applied` if it was earlier).
- Reached a final result (hired / rejected / no response / offer declined / withdrawn) → set `status` to `closed` and put the specific outcome in the `notes` column.

Append a short dated note to `notes`. Never restructure the CSV, reorder rows, or touch other rows.

**Do not mirror the tracker's funnel stages here** (no `screening` / `interview` / `offer` progression in the CSV) — that lives in the tracker app. The archived `outcome.md` (Step 3) already holds the detailed stages and feedback for `/setup`.

---

## Step 5: Calibration Handoff

Count the `outcome.md` files under `search/documents/applications/` with a **final** status (not `in_progress`).

- If 3 or more are resolved (or 2+ share a pattern - same role type rejected twice, same sector going silent), suggest:
  > "You now have <N> resolved applications on record. Run `/setup` (Path A) to fold them into your evaluation framework - it calibrates fit scoring from what actually got interviews, and mines your interview feedback for STAR examples."
- Do **not** write anything into `04-job-evaluation.md` or other skill files yourself. `/setup` Path A owns that merge - it is read-before-write and idempotent, and duplicating its logic here would race it.

---

## Step 6: Confirm

Summarize what was recorded:

> **Outcome recorded for <Role> at <Company>.**
>
> - `search/documents/applications/<company>_<role>/outcome.md` - status: <status>, <what changed>
> - Archived: <which of cv_draft.tex / cover_letter.tex / job_posting.md were copied or fetched, and which were skipped and why>
> - Tracker: status → <new status>
>
> [Calibration suggestion from Step 5, if triggered]

If the update recorded an upcoming or newly scheduled interview stage, also suggest:

> "Interview coming up? `/interview <company>` builds a prep pack for that stage from this application's archive - the posting, the documents you submitted, and any feedback recorded from earlier rounds."

---

## Important Rules

1. **Live status belongs to the tracker, not here.** The job-tracker app owns where an application sits in the funnel. `/outcome` exists for the archive and the `/setup` calibration feed — never treat the CSV as a live status mirror or re-implement funnel tracking in it.
2. **Write data, don't interpret it.** The archive and CSV are the outputs; calibration belongs to `/setup`. This command never edits profile or framework files.
3. **The archived version is the submitted version.** Existing files in the application folder are never overwritten by fresher drafts.
4. **Never fabricate.** A dead posting URL gets a user-pasted copy or an explicit "unavailable" stub, not a reconstruction. Feedback is recorded as the user reports it.
5. **Stay schema-compatible.** `outcome.md` follows the format in `search/documents/README.md` exactly (`in_progress` is the one addition, for open applications); the CSV keeps its columns.
6. **Idempotent updates.** Re-running on the same application appends new stages and notes; it never duplicates folders, rows, or history.
