---
name: topdev-search
version: 1.0.0
description: >
  Use this skill to search IT and developer jobs in Vietnam on TopDev.vn —
  an IT-specialist Vietnamese job board with public salary info on many
  postings. Trigger phrases: TopDev, việc làm IT TopDev, tuyển dụng
  developer, việc làm lập trình, IT jobs Vietnam, developer jobs
  Ho Chi Minh / Ha Noi, việc làm công nghệ thông tin.
context: fork
allowed-tools: Bash(bun run .agents/skills/topdev-search/cli/src/cli.ts *)
---

# TopDev Search Skill

Search live job listings from **TopDev.vn** with a two-strategy pipeline:
the JSON API behind TopDev's own frontend first, then a fallback that parses
the `__NEXT_DATA__` state blob embedded in the server-rendered search page.
**Zero runtime dependencies** (plain `bun`).

## ⚠️ Personal use only — unofficial endpoints

Neither data path is an official public API; both can change. Keep volume
low, no commercial or bulk use, respect TopDev's terms. Run on your own
responsibility.

> **Verify once before relying on it:** run the live smoke test (`bun test`)
> on your machine. If both strategies fail (`SCHEMA_MISMATCH`), re-discover
> per `url-reference.md` and pass `--endpoint` / `TOPDEV_ENDPOINT`.

## Commands

### Search job listings

```bash
bun run .agents/skills/topdev-search/cli/src/cli.ts search -q "<keywords>" [flags]
```

Key flags:
- `--query <text>` / `-q <text>` — **required.**
- `--city <text>` / `-l <text>` — appended to the keyword search (region ids are not mapped).
- `--jobage <days>` — only postings from the last N days (client-side).
- `--page <n>` — 1-indexed page.
- `--limit <n>` / `-n <n>` — cap results (default 20).
- `--format json|table|plain` — default `json`.
- `--endpoint <url>` — override the jobs API (or `TOPDEV_ENDPOINT`).
- `--no-fallback` — fail instead of falling back to `__NEXT_DATA__`.

### Fetch full job detail

```bash
bun run .agents/skills/topdev-search/cli/src/cli.ts detail "<job-url>" [--format json|plain]
```

`detail` takes the job page URL from search results (the `url` field) and
parses the page's schema.org JSON-LD JobPosting.

## Usage examples

```bash
# AI engineer roles, HCMC
bun run .agents/skills/topdev-search/cli/src/cli.ts search -q "ai engineer" -l "Ho Chi Minh" --format table

# Computer vision, last 14 days
bun run .agents/skills/topdev-search/cli/src/cli.ts search -q "computer vision" --jobage 14

# Full posting detail
bun run .agents/skills/topdev-search/cli/src/cli.ts detail "<url-from-search>" --format plain
```

## Output formats

| Format | Best for |
|--------|----------|
| `json` | Default — programmatic use (`meta.note` records which strategy served the data) |
| `table` | Quick scanning (includes salary column) |
| `plain` | Reading a single posting (`detail`) |

All errors go to **stderr** as `{ "error": "...", "code": "..." }`, exit code `1`.

## Notes

- Many TopDev postings show salary or "Thỏa thuận" (negotiable) publicly.
- The `__NEXT_DATA__` fallback **deep-scans** the page state for the job
  array instead of hard-coding a JSON path, so it survives internal renames.
- Field mapping is defensive (localized `{vi,en}` objects, nested company
  objects, several address shapes all handled).
