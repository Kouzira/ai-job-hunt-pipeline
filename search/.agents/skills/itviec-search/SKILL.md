---
name: itviec-search
version: 1.0.0
description: >
  Use this skill to search IT jobs in Vietnam on ITviec.com — the largest
  IT-only job board in the Vietnamese market (Ho Chi Minh City, Ha Noi,
  Da Nang, remote). Invoke for developer, AI/ML, data, QA, DevOps and other
  tech openings in Vietnam. Trigger phrases: find IT jobs Vietnam, ITviec,
  việc làm IT, tìm việc IT, tuyển dụng lập trình viên, việc làm AI,
  kỹ sư AI, tìm việc ở Hồ Chí Minh / Hà Nội / Đà Nẵng, IT jobs in
  Ho Chi Minh, AI engineer jobs Vietnam.
context: fork
allowed-tools: Bash(bun run .agents/skills/itviec-search/cli/src/cli.ts *)
---

# ITviec Search Skill

Search live job listings from **ITviec.com**, Vietnam's largest IT-focused job
board. Pages are server-rendered and public — no authentication, no JS
challenge, and **zero runtime dependencies** (plain `bun`).

## ⚠️ Personal use only

This reads ITviec's public search pages. Keep volume low, do not use it
commercially or for bulk data collection, and respect ITviec's terms of
service. Run it on your own responsibility.

## When to use this skill

- Search IT/tech openings across Vietnam or in one city
- Filter by recency ("Posted N days ago") client-side
- Get the full description of a specific posting (JSON-LD parsed)

## Commands

### Search job listings

```bash
bun run .agents/skills/itviec-search/cli/src/cli.ts search -q "<keywords>" [flags]
```

Key flags:
- `--query <text>` / `-q <text>` — **required.** Keywords, e.g. `"ai engineer"`, `"computer vision"`, `"python"`.
- `--city <text>` / `-l <text>` — `"Ho Chi Minh"`/`"hcm"`, `"Ha Noi"`, `"Da Nang"`, or any province. Omit for all of Vietnam.
- `--jobage <days>` — only postings from the last N days (client-side from "Posted N days ago").
- `--page <n>` — 1-indexed page (~20 results per page).
- `--limit <n>` / `-n <n>` — cap total results emitted.
- `--format json|table|plain` — default `json`.

### Fetch full job detail

```bash
bun run .agents/skills/itviec-search/cli/src/cli.ts detail <slug|url> [--format json|plain]
```

`slug` is the `id` field from `search` results (e.g.
`ai-engineer-cong-ty-co-phan-yootek-2245`). Full `itviec.com/it-jobs/...` or
`/viec-lam-it/...` URLs are also accepted.

## Usage examples

```bash
# AI engineer roles in Ho Chi Minh City, last 14 days
bun run .agents/skills/itviec-search/cli/src/cli.ts search -q "ai engineer" -l "Ho Chi Minh" --jobage 14 --format table

# Computer vision roles nationwide
bun run .agents/skills/itviec-search/cli/src/cli.ts search -q "computer vision" --format table

# Machine learning, HCMC, page 2
bun run .agents/skills/itviec-search/cli/src/cli.ts search -q "machine learning" -l hcm --page 2

# Full details for a posting from search results
bun run .agents/skills/itviec-search/cli/src/cli.ts detail <id-from-search> --format plain
```

## Output formats

| Format | Best for |
|--------|----------|
| `json` | Default — programmatic use, passing ids to `detail` |
| `table` | Quick human-readable scanning |
| `plain` | Reading a single job's full detail (`detail` command) |

All errors are written to **stderr** as `{ "error": "...", "code": "..." }` and the process exits with code `1`.

## Notes

- **Salary is hidden behind sign-in on ITviec** and is always reported as
  `null`. Never fabricate it; VietnamWorks/TopDev often show ranges instead.
- `id` is the full ITviec job slug (there is no separate numeric id in
  logged-out markup).
- Extra per-card fields beyond the portal contract: `workModel`
  ("At office" | "Hybrid" | "Remote"), `skills` (tag list), `postedAgo` (raw
  relative string backing the derived `date`).
- Cards are parsed independently around a per-card anchor, so one malformed
  card cannot break the rest. Parsing anchors are documented in
  `url-reference.md` — start there if fields come back null after a site
  redesign.
