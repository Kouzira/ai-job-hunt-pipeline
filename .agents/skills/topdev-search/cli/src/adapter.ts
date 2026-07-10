// TopDev.vn portal adapter — the ~10% that is genuinely TopDev-specific.
// Everything universal (flag parsing, age filter, render, retry, error handling)
// lives in _scraper-core and is driven by `runMain(topdevAdapter)` in cli.ts.
//
// Two search strategies, tried in order:
//   1. The JSON API behind TopDev's own frontend (api.topdev.vn/td/v2/jobs).
//      Not an official public API; override with --endpoint or TOPDEV_ENDPOINT.
//   2. Fallback: fetch the server-rendered Next.js search page and deep-scan the
//      embedded __NEXT_DATA__ JSON for the job array, so the parser survives
//      internal path renames.
// Detail pages are parsed via schema.org JSON-LD JobPosting.

import {
  asDict,
  deepString,
  pick,
  normalizeDate,
  formatSalaryRange,
  deepScan,
  extractJsonLdJobPosting,
  ldLocationToString,
  decodeHtmlEntities,
  cleanBlock,
} from "../../../_scraper-core/src/index.js"
import type {
  JobRecord,
  JobDetailRecord,
  SearchOpts,
  PortalAdapter,
  SearchOutcome,
  DetailUrlOutcome,
  Http,
  Column,
  Dict,
} from "../../../_scraper-core/src/index.js"

export const DEFAULT_API = "https://api.topdev.vn/td/v2/jobs"
export const SITE_URL = "https://topdev.vn"
export const HTML_SEARCH_URL = "https://topdev.vn/viec-lam-it"

// ---------------------------------------------------------------------------
// Field extractors (TopDev's raw job shape → canonical card fields)
// ---------------------------------------------------------------------------

function skillsFrom(d: Dict): string[] {
  const out: string[] = []
  const push = (s: string): void => {
    const t = s.trim()
    if (t && !out.includes(t)) out.push(t)
  }
  const raw = d["skills_str"] ?? d["skills"] ?? d["extra_skills"] ?? d["skills_arr"]
  if (typeof raw === "string") raw.split(",").forEach(push)
  else if (Array.isArray(raw)) {
    for (const item of raw) {
      const s = deepString(item)
      if (s) push(s)
    }
  }
  return out
}

function locationFrom(d: Dict): string | null {
  const addr = d["addresses"] ?? d["address"] ?? d["locations"] ?? d["working_locations"]
  const direct = deepString(addr)
  if (direct) return direct
  const ad = asDict(addr)
  if (ad) {
    const s = pick(ad, ["sorting_address", "address_region_list_str", "full_addresses_str", "address"])
    if (s) return s
    for (const v of Object.values(ad)) {
      if (Array.isArray(v)) {
        const parts = v.map(deepString).filter((x): x is string => x !== null)
        if (parts.length > 0) return [...new Set(parts)].join(" - ")
      }
    }
  }
  if (Array.isArray(addr)) {
    const parts = addr.map(deepString).filter((x): x is string => x !== null)
    if (parts.length > 0) return [...new Set(parts)].join(" - ")
  }
  return null
}

function salaryFrom(d: Dict): string | null {
  const raw = d["salary"] ?? d["salary_str"] ?? d["pretty_salary"]
  const direct = deepString(raw)
  if (direct) return direct
  const sd = asDict(raw)
  if (sd) {
    const val = deepString(sd["value"]) ?? deepString(sd["text"])
    if (val) return val
    const formatted = formatSalaryRange(sd["min"], sd["max"], deepString(sd["currency"]) ?? "")
    if (formatted) return formatted
    if (sd["is_negotiable"] === true) return "Thỏa thuận (negotiable)"
  }
  return null
}

function dateFrom(d: Dict): string | null {
  const raw = pick(d, ["refreshed", "published", "posted_at", "published_at", "created_at", "updated_at", "onlineOn"])
  return normalizeDate(raw)
}

/** Map one raw TopDev job (API item or __NEXT_DATA__ item) to a canonical card. */
export function mapItem(raw: unknown): JobRecord | null {
  const d = asDict(raw)
  if (!d) return null
  const title = pick(d, ["title", "job_title", "jobTitle", "name"])
  if (!title) return null
  const id = pick(d, ["id", "job_id", "slug"]) ?? title
  let url = pick(d, ["detail_url", "url", "link", "job_url"]) ?? ""
  if (!url) {
    const slug = pick(d, ["slug"])
    if (slug) url = `${SITE_URL}/viec-lam/${slug}`
  }
  if (url && url.startsWith("/")) url = SITE_URL + url
  const company = asDict(d["company"])
  return {
    id,
    title,
    company: company
      ? pick(company, ["display_name", "name", "company_name"])
      : pick(d, ["company_str", "company_name", "companyName"]),
    companyUrl: null,
    location: locationFrom(d),
    salary: salaryFrom(d),
    workModel: null,
    skills: skillsFrom(d),
    date: dateFrom(d),
    postedAgo: null,
    url: url || SITE_URL,
    source: "topdev",
  }
}

// ---------------------------------------------------------------------------
// Response extraction (API list + __NEXT_DATA__ fallback)
// ---------------------------------------------------------------------------

export function extractApiItems(response: unknown): unknown[] | null {
  const d = asDict(response)
  if (!d) return null
  for (const key of ["data", "jobs", "results", "items"]) {
    const v = d[key]
    if (Array.isArray(v)) return v
    const nested = asDict(v)
    if (nested) {
      for (const k2 of ["data", "jobs", "results", "items"]) {
        const v2 = nested[k2]
        if (Array.isArray(v2)) return v2
      }
    }
  }
  return null
}

export function extractNextData(html: string): unknown | null {
  const m = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i)
  if (!m) return null
  try {
    return JSON.parse(m[1])
  } catch {
    return null
  }
}

function looksLikeJob(v: unknown): boolean {
  const d = asDict(v)
  if (!d) return false
  const hasTitle = ["title", "job_title", "jobTitle"].some((k) => k in d)
  const hasCompany = ["company", "company_str", "company_name", "companyName"].some((k) => k in d)
  return hasTitle && hasCompany
}

/** Walk the whole JSON tree and return the longest array of job-like objects. */
export function deepScanJobs(root: unknown): unknown[] | null {
  return deepScan(root, looksLikeJob)
}

// ---------------------------------------------------------------------------
// Detail (JSON-LD JobPosting)
// ---------------------------------------------------------------------------

export function parseJobDetail(html: string, url: string): JobDetailRecord | null {
  const ld = extractJsonLdJobPosting(html)
  if (!ld) return null
  const et = ld.employmentType
  const skills: string[] = []
  if (ld.skills) {
    const raw = Array.isArray(ld.skills) ? ld.skills : [ld.skills]
    for (const s of raw) {
      if (typeof s !== "string") continue
      for (const piece of s.split(",")) {
        const p = piece.trim()
        if (p && !skills.includes(p)) skills.push(p)
      }
    }
  }
  let salary: string | null = null
  const base = asDict(ld.baseSalary)
  if (base) {
    const cur = deepString(base["currency"]) ?? ""
    const val = asDict(base["value"])
    if (val) salary = formatSalaryRange(val["minValue"], val["maxValue"], cur)
  }
  return {
    id: url,
    title: ld.title ? decodeHtmlEntities(ld.title.replace(/<[^>]+>/g, " ")).trim() : "(untitled)",
    company: ld.hiringOrganization?.name ?? null,
    companyUrl: null,
    location: ldLocationToString(ld.jobLocation),
    salary,
    workModel: null,
    skills,
    date: normalizeDate(ld.datePosted),
    postedAgo: null,
    url,
    source: "topdev",
    employmentType: Array.isArray(et) ? et.join(", ") : (et ?? null),
    description: ld.description ? cleanBlock(ld.description) : null,
  }
}

// ---------------------------------------------------------------------------
// Search URLs
// ---------------------------------------------------------------------------

export function buildApiUrl(opts: SearchOpts): string {
  const endpoint = opts.endpoint || DEFAULT_API
  const params = new URLSearchParams()
  params.set(
    "fields[job]",
    "id,title,slug,salary,company,skills_str,addresses,job_types_str,job_levels_str,published,refreshed,detail_url",
  )
  params.set("locale", "vi_VN")
  params.set("ordering", "jobs_new")
  params.set("page_size", String(Math.min(Math.max(opts.limit ?? 20, 1), 50)))
  params.set("page", String(opts.page))
  const kw = opts.city ? `${opts.query ?? ""} ${opts.city}` : (opts.query ?? "")
  params.set("keyword", kw)
  return `${endpoint}?${params.toString()}`
}

export function buildHtmlUrl(opts: SearchOpts): string {
  const params = new URLSearchParams()
  const kw = opts.city ? `${opts.query ?? ""} ${opts.city}` : (opts.query ?? "")
  params.set("keyword", kw)
  if (opts.page > 1) params.set("page", String(opts.page))
  return `${HTML_SEARCH_URL}?${params.toString()}`
}

// ---------------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------------

const HELP = `topdev-cli — search IT jobs on TopDev.vn (Vietnam)

USAGE
  bun run src/cli.ts search --query "<keywords>" [flags]
  bun run src/cli.ts detail <job-url> [--format json|plain]

SEARCH FLAGS
  --query, -q <text>      Keywords (title, skill, role). REQUIRED.
  --city, -l <text>       City name — appended to the keyword search
                          (TopDev region ids are not mapped; see url-reference.md).
  --jobage <days>         Only postings from the last N days (client-side).
  --page <n>              1-indexed page. Default 1.
  --limit, -n <n>         Cap results emitted (default 20).
  --format <fmt>          json (default) | table | plain.
  --endpoint <url>        Override the jobs API endpoint (or TOPDEV_ENDPOINT).
  --no-fallback           Fail instead of falling back to __NEXT_DATA__ parsing.

EXAMPLES
  bun run src/cli.ts search -q "ai engineer" -l "Ho Chi Minh" --format table
  bun run src/cli.ts search -q "computer vision" --jobage 14
  bun run src/cli.ts detail "https://topdev.vn/viec-lam/<slug>" --format plain

NOTES
  detail takes the job page URL from search results (the url field).
  Personal use only — unofficial endpoints; keep volume low.
`

const columns: Column<JobRecord>[] = [
  { header: "TITLE", width: 42, get: (c) => c.title || "" },
  { header: "COMPANY", width: 24, get: (c) => c.company || "—" },
  { header: "LOCATION", width: 18, get: (c) => c.location || "—" },
  { header: "SALARY", width: 18, get: (c) => c.salary || "—" },
  { header: "DATE", width: 0, get: (c) => c.date || "—" },
]

export const topdevAdapter: PortalAdapter = {
  id: "topdev",
  help: HELP,
  aliases: { q: "query", l: "city", n: "limit" },
  requiredFlag: "query",
  requiredFlagMessage: 'the --query/-q flag is required (e.g. -q "ai engineer")',
  serverSideAgeFilter: false,
  endpointEnvVar: "TOPDEV_ENDPOINT",
  httpConfig: { siteUrl: SITE_URL, acceptLanguage: "vi,en-US;q=0.9,en;q=0.8" },

  async search(opts: SearchOpts, http: Http): Promise<SearchOutcome> {
    let items: unknown[] | null = null
    let note: string | undefined

    // Strategy 1: JSON API.
    try {
      const response = await http.getJson(buildApiUrl(opts))
      items = extractApiItems(response)
      if (items === null) note = "API response had no recognizable job list"
    } catch (e) {
      note = `API request failed (${e instanceof Error ? e.message : String(e)})`
    }

    // Strategy 2: __NEXT_DATA__ from the search page.
    if ((items === null || items.length === 0) && opts.allowFallback) {
      try {
        const html = await http.getText(buildHtmlUrl(opts))
        const nextData = extractNextData(html)
        const scanned = nextData ? deepScanJobs(nextData) : null
        if (scanned && scanned.length > 0) {
          items = scanned
          note = note ? `${note}; fell back to __NEXT_DATA__ parsing` : "used __NEXT_DATA__ fallback"
        }
      } catch (e) {
        note = `${note ?? "API unusable"}; HTML fallback also failed (${e instanceof Error ? e.message : String(e)})`
      }
    }

    if (items === null) {
      return {
        error: `${note ?? "No data source succeeded"} — re-discover the endpoint per url-reference.md and pass it with --endpoint or TOPDEV_ENDPOINT.`,
        code: "SCHEMA_MISMATCH",
      }
    }
    return { units: items, note }
  },

  toCard: mapItem,
  columns,
  plainLine: (c) =>
    `${c.title}\n  ${c.company || "—"} · ${c.location || "—"} · ${c.salary || "—"} · ${c.date || "—"}\n  skills: ${c.skills.join(", ") || "—"}\n  ${c.url}`,

  resolveDetailUrl(idOrUrl: string): DetailUrlOutcome {
    let url = idOrUrl.trim()
    if (!/^https?:\/\//.test(url)) {
      if (url.startsWith("/")) {
        url = SITE_URL + url
      } else {
        return {
          error:
            "detail expects the job page URL from search results (the url field) — bare ids cannot be resolved reliably.",
          code: "NEED_URL",
        }
      }
    }
    return { url }
  },

  toDetail: parseJobDetail,
  detailPlain: (d) =>
    [
      d.title,
      `${d.company || "—"} · ${d.location || "—"} · ${d.employmentType || "—"}`,
      `posted: ${d.date || "—"} · salary: ${d.salary || "—"}`,
      `skills: ${d.skills.join(", ") || "—"}`,
      d.url,
      "",
      d.description || "(no description in JSON-LD)",
    ].join("\n"),
}
