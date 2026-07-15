# Scraper Pipeline Redesign — Plan & Status

> **TRẠNG THÁI (2026-07-10):** Thiết kế XONG, **chưa** implement. Người dùng chọn *"dừng hôm nay, mai làm tiếp"*.
> **BƯỚC TIẾP THEO khi quay lại:** bắt đầu **Phase 0** (dựng `_scraper-core`) rồi **Phase 1** (TopDev), verify test, DỪNG cho user xem, rồi chạy tiếp.
> **LƯU Ý:** repo này KHÔNG phải git → không có undo. Làm **từng phase**, chạy `bun test` + typecheck sau mỗi bước, đỏ là dừng.
> **Cách triển khai đã chốt:** làm theo phase, có checkpoint sau Phase 0+1.

This document captures a code review (10 findings) and an architecture redesign of the
four Vietnamese job-portal scraper CLIs, produced by the Code Reviewer and Software
Architect agents. It is self-contained: you can execute the migration from this file
without re-running the agents.

---

## 1. The 10 findings to fix (from Code Reviewer)

### 🔴 Correctness / Security
1. **`tools/security_guards.py:61-81`** — `check_permissions` validates only `permissions.allow`;
   ignores the `hooks` block (arbitrary shell exec on Claude Code events), `permissions.defaultMode`
   (e.g. `bypassPermissions`), `env`, and `enableAllProjectMcpServers` in `.claude/settings.json`.
   Code-execution blind spot. (Python — independent of the TS refactor.)
2. **All 4 scrapers' retry loop** (`*/cli/src/helpers.ts`: topdev`:26`, vnw`:30`, itviec`:28`, linkedin`:24`)
   retries only HTTP 429/5xx; a **thrown** fetch error (DNS/ECONNRESET/TLS/timeout) skips backoff and hard-fails.
3. **`itviec/commands/search.ts:54-59`** + **`itviec/helpers.ts:135-153,280`** — `--jobage` filter keeps
   null-age cards AND the "N ago" parser can't handle **"30+ days ago"**, so old jobs leak through.
4. **`vietnamworks/helpers.ts:229,236`** + **`search.ts:36-41`** — date handling assumes ISO strings
   (`slice(0,10)`); epoch-ms input yields garbage dates and defeats age filtering.
   **`topdev/helpers.ts:213-223` does it correctly** → share ONE date parser.
5. **`itviec/helpers.ts:201,414`** — `decodeURIComponent` on a scraped slug can throw `URIError` and
   abort the whole per-card parse loop (one bad card kills the page).
6. **`vietnamworks/helpers.ts:214-216`** + **`topdev/helpers.ts:205-207`** — one-sided salary ranges
   render as `"X–0 VND"` / `"X–? VND"`. Plus all `cli.ts` `parseFlags` treat `--jobage -1` as boolean `true`.

### 🟡 Maintainability
- **M1** — ~90% copy-paste across the 4 CLIs (parseFlags, retry/fetch, HTML-entity decode, JSON-LD
  extraction, writeError, renderTable/withinAge, cli.ts skeleton). Every bug above needs fixing in 4 places.
  **Highest-leverage; this IS the redesign.**
- **M2** — dead code `idFromUrl` in `linkedin/helpers.ts:101-105` (never called). Delete.
- **M3** — `topdev/commands/search.ts:70-131` `runSearch` lacks the outer try/catch the other three have;
  `main().then()` has no `.catch` → unhandled rejection.
- **M4** — `topdev/helpers.ts:290-308` `deepScanJobs` uses `queue.shift()` (O(n²)) and `push(...array)`
  (spread `RangeError` risk). Use an index cursor + element-wise push.

---

## 2. Chosen architecture

**Single vendored core library** `.agents/skills/_scraper-core/`, imported by relative filesystem path.
Each portal shrinks to a thin **adapter** + a **`helpers.ts` barrel** that re-exports core + adapter under
the **old symbol names** — so the existing `tests/*.test.ts` need **zero edits** in the first pass.

**Zero-install preserved:** core is plain `.ts` in the same repo tree; Bun runs it directly; no npm, no
`node_modules`, `dependencies:{}` everywhere. The security guard's `.agents/**/package.json` glob picks up
core's manifest automatically.

**Stack (confirmed from source):** Bun + TypeScript, ESM (`"type":"module"`), `moduleResolution:"bundler"`,
`allowImportingTsExtensions`, `.js`-specifier-for-`.ts` imports. Tests import **named exports** from
`../src/helpers.js` and drive the CLI via `bun run src/cli.ts`.

### Public interface that must NOT break
- Invocation: `bun run <skill>/cli/src/cli.ts search|detail …` with today's flags
  (`-q/--query`, `-l/--city|--location`, `--jobage`, `--page`, `-n/--limit`, `--format`, `--endpoint`,
  `--no-fallback`, `--remote`).
- Test contract — named symbols each `tests/*.test.ts` imports from `../src/helpers.js`:
  `parseJobCards`, `mapItem`, `agoToDays`, `keywordSlug`, `citySlug`, `extractJsonLdJobPosting`,
  `parseJobDetail`, `buildSearchBody`, `cityToLocationId`, `extractItems`, `extractApiItems`,
  `extractNextData`, `deepScanJobs`. (Barrel must keep exporting these.)
- Error contract: `{error, code}` JSON on stderr; codes `NO_QUERY`, `NO_LOCATION`, `NO_ID`, `NEED_URL`,
  `BAD_ARG`, `BAD_CMD`, `SCHEMA_MISMATCH`, `SEARCH_FAILED`, `DETAIL_FAILED`, `NOT_FOUND`.

---

## 3. Target layout

```
.agents/skills/
├── _scraper-core/                      ← NEW shared library
│   ├── package.json                    {"name":"scraper-core","type":"module","dependencies":{}}
│   ├── tsconfig.json                   (same compilerOptions as the skills)
│   ├── src/
│   │   ├── index.ts                    barrel: re-exports everything below
│   │   ├── http.ts                     makeHttp(): getText/getJson/postJson over ONE backoffFetch  → #2
│   │   ├── text.ts                     numericEntity, decodeHtmlEntities, stripTags, clean,
│   │   │                                cleanBlock, safeDecodeURIComponent                          → #5
│   │   ├── json-access.ts              asDict, deepString, pickString, pick
│   │   ├── jsonld.ts                   isJobPosting, extractJsonLdJobPosting, ldLocationToString
│   │   ├── dates.ts                    normalizeDate, relativeAgoToDays, daysAgoToISO             → #3,#4
│   │   ├── salary.ts                   formatSalaryRange                                          → #6a
│   │   ├── scan.ts                     deepScan (index-cursor BFS, loop-push)                     → M4
│   │   ├── record.ts                   JobRecord, JobDetailRecord, SearchOpts, DetailOpts
│   │   ├── render.ts                   renderTable(columns), renderPlain, renderJson
│   │   ├── cli.ts                      parseFlags(neg-aware), intFlag, writeError, runMain()      → #6b,M3
│   │   └── pipeline.ts                 PortalAdapter<Card,Detail> + runSearch/runDetail
│   └── tests/                          core unit tests (dates, salary, retry, flags, scan, decode)
│
├── {topdev,vietnamworks,itviec,linkedin}-search/cli/
│   ├── src/
│   │   ├── cli.ts                      ~15 lines: import { runMain } from core; runMain(<portal>Adapter)
│   │   ├── adapter.ts                  NEW: transport + toCard + toDetail + columns (the real ~10%)
│   │   └── helpers.ts                  BARREL: export * from core + adapter, under OLD names
│   └── tests/                          UNCHANGED
```

Import from a portal's `cli/src/cli.ts`:
```ts
import { runMain } from "../../../_scraper-core/src/index.js"
import { topdevAdapter } from "./adapter.js"
```

### Canonical record + adapter interface (implementation-critical)
```ts
export interface JobRecord {
  id: string; title: string; company: string | null; companyUrl: string | null
  location: string | null; salary: string | null; workModel: string | null
  skills: string[]; date: string | null /* CANONICAL yyyy-mm-dd */; postedAgo: string | null
  url: string; source: string /* provenance: "topdev"|"itviec"|"vietnamworks"|"linkedin" */
}
export interface JobDetailRecord extends JobRecord { employmentType: string | null; description: string | null }
// LinkedIn extends JobDetailRecord with { seniority, jobFunction, industries, applyUrl }

export interface PortalAdapter<Card extends JobRecord = JobRecord,
                               Detail extends JobDetailRecord = JobDetailRecord> {
  readonly id: string; readonly siteUrl: string
  readonly serverSideAgeFilter: boolean          // LinkedIn=true (f_TPR); others=false → drives #3
  readonly requiredSearchFlag: "query" | "location"
  readonly endpointEnvVar?: string; readonly help: string
  search(opts, http): Promise<{ units: unknown[]; note?: string } | { error; code }>   // FETCH+EXTRACT
  toCard(unit: unknown): Card | null                                                   // NORMALIZE
  resolveDetailUrl(idOrUrl): { url } | { error; code }
  toDetail(html, url): Detail | null
  columns: Column<Card>[]; plainLine?(c: Card): string
}
```
The **runner** `runMain(adapter)` owns everything universal: parseFlags → validate → dispatch →
`adapter.search` → `map(toCard)` → `filterByAge` → limit → render → try/catch + `main().catch` + exit.
That single place collapses M3, #6b, and the render/flag duplication.

```ts
// core/pipeline.ts — #3 second half
export function filterByAge(cards: JobRecord[], jobage: number, serverSide: boolean): JobRecord[] {
  if (serverSide || jobage >= 9999) return cards
  return cards.filter(c => c.date !== null &&
    (Date.now() - Date.parse(c.date)) / 86_400_000 <= jobage)   // DROP null-age when filtering
}
```

### Per-portal adapter surface (the ~10%)
| Portal | search() transport | Card unit | date input → normalizeDate | salary | serverSideAgeFilter | detail extras |
|---|---|---|---|---|---|---|
| topdev | GET API + `__NEXT_DATA__` fallback (deepScan) | JSON obj | `dd/mm/yyyy`, ISO | formatSalaryRange + is_negotiable | false | — |
| vietnamworks | POST JSON + location-retry | JSON obj | `approvedOn` ISO **or epoch-ms** | prettySalary → formatSalaryRange | false | — |
| itviec | GET HTML | anchor-windowed string | relative `"N days ago"` / `"30+ days ago"` | forced `null` | false | HTML-section fallback |
| linkedin | GET HTML | URN-split string | `datetime=` attr (ISO) | — | **true** (f_TPR) | seniority/jobFunction/industries/applyUrl |

---

## 4. Findings → fix mapping
| # | Fixed in | Why once-only now |
|---|---|---|
| 1 | `security_guards.py` `check_settings()` rewrite (§6) | single guard chokepoint |
| 2 | `core/http.ts` `backoffFetch` try/catch on thrown errors | one retry loop, 3 copies deleted |
| 3 | `core/dates.ts relativeAgoToDays` ("30+") + `filterByAge` (drop null-age) | both halves shared |
| 4 | `core/dates.ts normalizeDate` (ISO/epoch-s/epoch-ms/dd-mm-yyyy) | one date normalizer; TopDev logic = baseline |
| 5 | `core/text.ts safeDecodeURIComponent` (raw on URIError) | shared decode helper |
| 6 | `core/salary.ts formatSalaryRange` + neg-aware `parseFlags`/`intFlag` | formatter+parser exist once |
| M1 | `_scraper-core` + adapters + barrels | the redesign itself |
| M2 | delete `linkedin/helpers.ts:101-105 idFromUrl` | removed |
| M3 | `runMain()` wraps commands + installs `main().catch` | single entrypoint |
| M4 | `core/scan.ts deepScan` index-cursor + loop-push | one shared scanner |

---

## 5. Migration plan (verification gate every phase: `tsc --noEmit` + `bun test` + before/after JSON byte-diff)

- **Phase 0 — Stand up core (additive, zero risk).** Create `_scraper-core/` with all modules + tests.
  Port TopDev's correct `dateFrom` into `normalizeDate`; write `formatSalaryRange`,
  `safeDecodeURIComponent`, neg-aware `parseFlags`, `deepScan`, `backoffFetch`-with-catch, `filterByAge`.
  Nothing imports core yet → all 4 CLIs untouched and green. Confirm `security_guards.py` still passes.
- **Phase 1 — TopDev** (#2,#4,#6,M3,M4). `cli.ts` → `runMain(topdevAdapter)`; move transport/mapItem/
  dateFrom/salaryFrom/deepScanJobs/detail into `adapter.ts` on core primitives. `helpers.ts` → barrel
  re-exporting old names (`mapItem`, `extractApiItems`, `extractNextData`, `deepScanJobs`, `parseJobDetail`).
  Verify `mapping.test.ts` green; `25–40 triệu` + `2026-07-05` preserved; forced network error now retries.
- **Phase 2 — VietnamWorks** (#4 epoch, #6a). Keep `buildSearchBody`/`cityToLocationId`/`extractItems`/
  location-retry; route `approvedOn` through `normalizeDate`, salary through `formatSalaryRange`.
  Verify `mapping.test.ts` (incl. `800–1500 USD`, `1000–1800 USD`).
- **Phase 3 — ITviec** (#3, #5). Windowed `parseJobCards` stays in adapter, calls `safeDecodeURIComponent`;
  `toCard` sets `date = daysAgoToISO(relativeAgoToDays(postedAgo))`; `serverSideAgeFilter:false`.
  Add core tests for `"30+ days ago"` and a malformed-`%`-slug card. Verify `parsing.test.ts`.
- **Phase 4 — LinkedIn** (M2). Keep URN-split parser, `jobageToTPR`, `workTypeFlag`;
  `serverSideAgeFilter:true`; **delete dead `idFromUrl`**. Verify `parsing.test.ts` + `cli-flag-validation.test.ts`
  (neg-aware parseFlags still yields `BAD_ARG` for `--jobage foo`, exit 1 for bare `--jobage`, accepts `0`/`7.5`).
- **Phase 5 — Consolidate.** Delete orphaned duplication; update `/add-portal` scaffold to emit an
  adapter-against-core instead of a standalone `helpers.ts`.
- **Phase 6 — Python guard (independent, any time).** Ship `check_settings()` for finding #1.

**Rollback:** each phase touches one skill; revert = restore that skill's `helpers.ts`/`cli.ts`. Phases 1–4 independent.

---

## 6. Finding #1 — Python guard design
Replace `check_permissions()` with `check_settings()` over **both** `.claude/settings.json` and
`.claude/settings.local.json` (today they contain only `permissions.allow`):
```python
SENSITIVE = {
    "hooks":                       lambda v: not v,          # ANY hook = arbitrary shell exec
    "env":                         lambda v: not v,          # injected into every Bash run
    "enableAllProjectMcpServers":  lambda v: v in (None, False),
    "permissions.defaultMode":     lambda v: v in (None, "default"),   # flag bypassPermissions/acceptEdits
    "permissions.additionalDirectories": lambda v: not v,
    "permissions.deny":            None,   # informational
}
```
- For each key assert predicate else append a LOUD error naming the key ("update SENSITIVE in this PR").
- Keep the existing exact-allowlist check for `permissions.allow`.
- Assert **no unknown top-level keys** (deny-by-surprise) so a future code-exec setting can't slip in unmodeled.
- Unit cases: baseline passes; injected `hooks`/`env`/`defaultMode:"bypassPermissions"`/
  `enableAllProjectMcpServers:true`/unknown-key each fail.

---

## 7. Trade-offs
- **Chosen: vendored core, relative import, no build step.** Simplest that fixes each bug once.
  Downside: a portal folder no longer runs if copied away from `_scraper-core/` (they already co-locate).
- **Alt A (escape hatch): codegen/`sync`** — canonical core copied into each skill + `sync --check` drift
  guard. Restores per-folder isolation if ever required. Same "make divergence LOUD" philosophy as the guard.
- **Alt B: bundler inlining** — rejected: introduces a build toolchain + generated files, contradicts the
  "Bun runs `.ts` directly, no build" ethos.
- Additive JSON field `source` is non-breaking (existing tests are field-level, never whole-object `toEqual`).
