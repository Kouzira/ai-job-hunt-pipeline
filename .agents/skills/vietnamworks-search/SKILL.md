---
name: vietnamworks-search
version: 1.0.0
description: >
  Use this skill to search jobs in Vietnam on VietnamWorks — one of the
  largest general job boards in the Vietnamese market, with strong IT and
  AI/data coverage and public salary ranges on many postings. Trigger
  phrases: VietnamWorks, tìm việc làm, việc làm tại Việt Nam, tuyển dụng,
  việc làm lương cao, jobs in Vietnam, Vietnam job search, việc làm
  Hồ Chí Minh / Hà Nội / Đà Nẵng.
context: fork
allowed-tools: Bash(bun run .agents/skills/vietnamworks-search/cli/src/cli.ts *)
---

# VietnamWorks Search Skill

Search live job listings from **VietnamWorks** via the JSON endpoint behind
its own frontend (the site itself is client-rendered React and not parseable
as HTML). **Zero runtime dependencies** (plain `bun`).

## ⚠️ Personal use only — unofficial endpoint

This uses the XHR endpoint VietnamWorks' own site calls; it is **not an
official public API** and can change or be restricted at any time. Keep
volume low, no commercial or bulk use, respect VietnamWorks' terms. Run on
your own responsibility.

> **Verify once before relying on it:** run the live smoke test (`bun test`)
> on your machine. If it fails with `SCHEMA_MISMATCH`, re-discover the
> endpoint per `url-reference.md` and pass it via `--endpoint` or the
> `VNW_ENDPOINT` env var.

## Commands

### Search job listings

```bash
bun run .agents/skills/vietnamworks-search/cli/src/cli.ts search -q "<keywords>" [flags]
```

Key flags:
- `--query <text>` / `-q <text>` — **required.** Keywords, e.g. `"ai engineer"`.
- `--city <text>` / `-l <text>` — `"Ho Chi Minh"`/`"hcm"`, `"Ha Noi"`, `"Da Nang"`. Uses the endpoint's location filter; if it returns 0 results the CLI retries once without the filter and says so in `meta.note`.
- `--jobage <days>` — only postings from the last N days (client-side on the posting date).
- `--page <n>` — 1-indexed page.
- `--limit <n>` / `-n <n>` — cap results (default 20/page).
- `--format json|table|plain` — default `json`.
- `--endpoint <url>` — override the search endpoint (or set `VNW_ENDPOINT`).

### Fetch full job detail

```bash
bun run .agents/skills/vietnamworks-search/cli/src/cli.ts detail "<job-url>" [--format json|plain]
```

`detail` takes the **job page URL** from search results (the `url` field) and
parses the page's schema.org JSON-LD JobPosting — description, salary,
employment type, skills.

## Usage examples

```bash
# AI engineer roles in HCMC, last 14 days
bun run .agents/skills/vietnamworks-search/cli/src/cli.ts search -q "ai engineer" -l "Ho Chi Minh" --jobage 14 --format table

# Computer vision, nationwide
bun run .agents/skills/vietnamworks-search/cli/src/cli.ts search -q "computer vision" --format table

# Full posting detail
bun run .agents/skills/vietnamworks-search/cli/src/cli.ts detail "<url-from-search>" --format plain
```

## Output formats

| Format | Best for |
|--------|----------|
| `json` | Default — programmatic use |
| `table` | Quick scanning (includes salary column) |
| `plain` | Reading a single posting (`detail`) |

All errors go to **stderr** as `{ "error": "...", "code": "..." }`, exit code `1`.

## Notes

- Many VietnamWorks postings show **public salary ranges** — useful since
  ITviec hides salary.
- Field mapping is defensive (several candidate key names per field); if the
  response stops looking like a job list the CLI fails loudly with
  `SCHEMA_MISMATCH` instead of emitting garbage.
- `workingLocationIds` city codes are best-known values — see
  `url-reference.md` to verify or update them.
