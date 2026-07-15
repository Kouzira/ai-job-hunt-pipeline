# ai-job-search-vn 🇻🇳

Fork of [MadsLorentzen/ai-job-search](https://github.com/MadsLorentzen/ai-job-search)
rebuilt for the **Vietnamese job market**. The upstream workflow —
`/setup` → `/scrape` → `/apply` with the drafter–reviewer pattern,
PDF verification loop, and anti-fabrication guardrails — is unchanged;
what's replaced is the portal layer and the market conventions.

## What changed vs upstream

| Area | Upstream | This fork |
|---|---|---|
| Portal skills | 4 Danish boards + LinkedIn | **itviec-search**, **vietnamworks-search**, **topdev-search** + LinkedIn (kept) |
| `search-queries.md` | Placeholder template | Pre-filled for an AI/CV engineer profile in HCMC — edit to taste |
| `CLAUDE.md` | Danish market assumptions | + **Vietnam Market Conventions**: bilingual VN↔EN skill matching, email-application mode, VND gross/net + 13th-month norms, ITviec hidden-salary rule |
| Tooling quirks | CVs must name a specific tool brand | Softened: name the tools you actually used, never fabricated ones |

Everything else (commands, LaTeX templates, profile skills, `/upskill`,
`/rank`, `/interview`, `/add-portal`) is upstream, untouched.

## Portal status

| Portal | Skill | Data path | Status |
|---|---|---|---|
| ITviec | `itviec-search` | server-rendered HTML (windowed card parsing) | ✅ structure verified against live pages 2026-07-09; run the live smoke test once |
| VietnamWorks | `vietnamworks-search` | JSON endpoint behind the site's own frontend | ⚠️ verify live (`bun test`); `--endpoint`/`VNW_ENDPOINT` override + guided re-discovery in `url-reference.md` |
| TopDev | `topdev-search` | JSON API → `__NEXT_DATA__` fallback | ⚠️ verify live (`bun test`); same override + re-discovery pattern |
| TopCV | — | Cloudflare-protected | WebSearch fallback only (see `search-queries.md`) |
| LinkedIn | `linkedin-search` (upstream) | public jobs-guest endpoints | ✅ works for VN via `-l "Ho Chi Minh City, Vietnam"` |

All three VN skills honor the upstream **portal-skill contract**: `search` +
`detail` commands, `--query/--jobage/--page/--limit/--format` flags, the
`{ meta, results[] }` JSON shape with `id/title/company/location/date/url`
(null, never omitted), JSON errors on stderr, exponential backoff, zero
runtime dependencies.

## Quickstart

```bash
# 0. Prerequisites: bun (https://bun.sh), and TeX Live/MiKTeX when you reach /apply

# 1. Install dev types + typecheck each skill (optional but recommended)
for s in itviec-search vietnamworks-search topdev-search; do
  (cd .agents/skills/$s/cli && bun install && bun run typecheck)
done

# 2. Verify the portals live — the mandatory smoke test
(cd .agents/skills/itviec-search/cli && bun test)
(cd .agents/skills/vietnamworks-search/cli && bun test)
(cd .agents/skills/topdev-search/cli && bun test)
# If vietnamworks/topdev fail with SCHEMA_MISMATCH, follow the 5-minute
# re-discovery steps in that skill's url-reference.md.

# 3. Try a search by hand
bun run .agents/skills/itviec-search/cli/src/cli.ts search -q "ai engineer" -l hcm --jobage 14 --format table

# 4. Then the normal upstream flow inside Claude Code
#    /setup   → build your profile from documents/
#    /scrape  → all four portals + WebSearch fallback, deduped
#    /apply <url-or-pasted-JD> → fit check → CV + cover letter/application email
```

## Personal use only

All three skills read endpoints/pages that back the portals' own frontends —
none is an official API. Keep volume low, no commercial or bulk use, respect
each site's terms. `OFFLINE=1 bun test` runs only the offline fixture tests.

## Credits & license

Built on [ai-job-search](https://github.com/MadsLorentzen/ai-job-search) by
Mads Lorentzen (MIT). This fork keeps the MIT license — see `LICENSE`.
Per upstream policy, market-specific portal skills live in forks like this
one rather than being PR'd upstream; the generator (`/add-portal`) is the
upstream feature.
