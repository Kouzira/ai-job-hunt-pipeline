// VietnamWorks portal adapter — the VNW-specific ~10%. The universal CLI flow
// (flag parsing, age filter, render, retry, error handling) lives in
// _scraper-core and is driven by `runMain(vietnamworksAdapter)` in cli.ts.
//
// Data source: VietnamWorks' job-search JSON endpoint (the XHR behind the React
// frontend — the HTML pages are client-rendered and not parseable). Endpoint,
// request body, and field names are documented in url-reference.md and captured
// from the site's own traffic; NOT an official public API. Detail pages are
// parsed via schema.org JSON-LD JobPosting (stable, embedded for Google Jobs).

import {
  asDict,
  pickString,
  deepString,
  stripDiacritics,
  normalizeDate,
  formatSalaryRange,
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

export const DEFAULT_ENDPOINT = "https://ms.vietnamworks.com/job-search/v1.0/search"
export const SITE_URL = "https://www.vietnamworks.com"

// ---------------------------------------------------------------------------
// Request building
// ---------------------------------------------------------------------------

/** Best-known workingLocationIds (verify per url-reference.md if 0 results). */
export function cityToLocationId(input: string | undefined): number | null {
  if (!input) return null
  const norm = stripDiacritics(input).toLowerCase().replace(/[^a-z]/g, "")
  if (["hcm", "hcmc", "hochiminh", "hochiminhcity", "saigon", "tphcm"].includes(norm)) return 29
  if (["hanoi", "hn"].includes(norm)) return 24
  if (["danang", "dn"].includes(norm)) return 15
  return null
}

export function buildSearchBody(opts: {
  query: string
  locationId: number | null
  hitsPerPage: number
  page: number // 0-indexed for this endpoint
}): Record<string, unknown> {
  const filter: unknown[] = []
  if (opts.locationId !== null) {
    filter.push({ field: "workingLocationIds", value: `[${opts.locationId}]` })
  }
  return {
    userId: 0,
    query: opts.query,
    filter,
    ranges: [],
    order: [],
    hitsPerPage: opts.hitsPerPage,
    page: opts.page,
    retrieveFields: [
      "jobId",
      "jobTitle",
      "companyName",
      "jobUrl",
      "workingLocations",
      "prettySalary",
      "salaryMin",
      "salaryMax",
      "salaryCurrency",
      "approvedOn",
      "onlineOn",
      "expiredOn",
      "skills",
    ],
  }
}

// ---------------------------------------------------------------------------
// Field extractors
// ---------------------------------------------------------------------------

function locationsToString(v: unknown): string | null {
  if (!v) return null
  const parts: string[] = []
  const items = Array.isArray(v) ? v : [v]
  for (const item of items) {
    if (typeof item === "string" && item.trim()) parts.push(item.trim())
    else {
      const d = asDict(item)
      if (!d) continue
      const s = pickString(d, ["cityName", "cityNameVI", "cityNameEn", "address", "name"])
      if (s) parts.push(s)
    }
  }
  return parts.length > 0 ? [...new Set(parts)].join(" - ") : null
}

function salaryFrom(d: Dict): string | null {
  const pretty = pickString(d, ["prettySalary", "salary", "salaryText"])
  if (pretty) return pretty
  return formatSalaryRange(d["salaryMin"], d["salaryMax"], pickString(d, ["salaryCurrency"]) ?? "")
}

/** Map one raw endpoint item to a canonical card. */
export function mapItem(raw: unknown): JobRecord | null {
  const d = asDict(raw)
  if (!d) return null
  const title = pickString(d, ["jobTitle", "title", "name"])
  if (!title) return null
  const id = pickString(d, ["jobId", "id"]) ?? title
  let url = pickString(d, ["jobUrl", "url", "link"]) ?? ""
  if (url && url.startsWith("/")) url = SITE_URL + url
  return {
    id,
    title,
    company: pickString(d, ["companyName", "company"]),
    companyUrl: null,
    location: locationsToString(d["workingLocations"] ?? d["locations"] ?? d["workingLocation"]),
    salary: salaryFrom(d),
    workModel: null,
    skills: [],
    date: normalizeDate(pickString(d, ["approvedOn", "onlineOn", "publishedDate", "createdOn"])),
    postedAgo: null,
    url: url || SITE_URL,
    source: "vietnamworks",
  }
}

/** Pull the results array out of the endpoint response, tolerating renames. */
export function extractItems(response: unknown): unknown[] | null {
  const d = asDict(response)
  if (!d) return null
  for (const key of ["data", "hits", "results", "items", "jobs"]) {
    const v = d[key]
    if (Array.isArray(v)) return v
    const nested = asDict(v)
    if (nested) {
      for (const k2 of ["data", "hits", "results", "items", "jobs"]) {
        const v2 = nested[k2]
        if (Array.isArray(v2)) return v2
      }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Detail (JSON-LD JobPosting)
// ---------------------------------------------------------------------------

function ldSalaryToString(base: unknown): string | null {
  const d = asDict(base)
  if (!d) return null
  const cur = pickString(d, ["currency"]) ?? ""
  const val = asDict(d["value"])
  if (!val) return null
  const ranged = formatSalaryRange(val["minValue"], val["maxValue"], cur)
  if (ranged) return ranged
  if (typeof val["value"] === "number") return `${val["value"]} ${cur}`.trim()
  return null
}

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
  return {
    id: url,
    title: ld.title ? decodeHtmlEntities(ld.title.replace(/<[^>]+>/g, " ")).trim() : "(untitled)",
    company: ld.hiringOrganization?.name ?? null,
    companyUrl: null,
    location: ldLocationToString(ld.jobLocation),
    salary: ldSalaryToString(ld.baseSalary),
    workModel: null,
    skills,
    date: normalizeDate(ld.datePosted),
    postedAgo: null,
    url,
    source: "vietnamworks",
    employmentType: Array.isArray(et) ? et.join(", ") : (et ?? null),
    description: ld.description ? cleanBlock(ld.description) : null,
  }
}

// ---------------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------------

const HELP = `vietnamworks-cli — search jobs on VietnamWorks (Vietnam)

USAGE
  bun run src/cli.ts search --query "<keywords>" [flags]
  bun run src/cli.ts detail <job-url> [--format json|plain]

SEARCH FLAGS
  --query, -q <text>      Keywords (title, skill, role). REQUIRED.
  --city, -l <text>       "Ho Chi Minh"/"hcm", "Ha Noi", "Da Nang". Uses the
                          endpoint's location filter; if it returns 0 results
                          the CLI retries once without the filter and notes it.
  --jobage <days>         Only postings from the last N days (client-side).
  --page <n>              1-indexed page. Default 1.
  --limit, -n <n>         Cap results emitted (default 20 per page).
  --format <fmt>          json (default) | table | plain.
  --endpoint <url>        Override the search endpoint (or set VNW_ENDPOINT).

EXAMPLES
  bun run src/cli.ts search -q "ai engineer" -l "Ho Chi Minh" --jobage 14 --format table
  bun run src/cli.ts search -q "computer vision" --format table
  bun run src/cli.ts detail "https://www.vietnamworks.com/<job-page-url>" --format plain

NOTES
  detail takes the job page URL from search results (the url field).
  Personal use only — unofficial endpoint; keep volume low.
`

const columns: Column<JobRecord>[] = [
  { header: "TITLE", width: 42, get: (c) => c.title || "" },
  { header: "COMPANY", width: 24, get: (c) => c.company || "—" },
  { header: "LOCATION", width: 18, get: (c) => c.location || "—" },
  { header: "SALARY", width: 18, get: (c) => c.salary || "—" },
  { header: "DATE", width: 0, get: (c) => c.date || "—" },
]

export const vietnamworksAdapter: PortalAdapter = {
  id: "vietnamworks",
  help: HELP,
  aliases: { q: "query", l: "city", n: "limit" },
  requiredFlag: "query",
  requiredFlagMessage: 'the --query/-q flag is required (e.g. -q "ai engineer")',
  serverSideAgeFilter: false,
  endpointEnvVar: "VNW_ENDPOINT",
  httpConfig: { siteUrl: SITE_URL, acceptLanguage: "en-US,en;q=0.9,vi;q=0.8" },

  async search(opts: SearchOpts, http: Http): Promise<SearchOutcome> {
    const endpoint = opts.endpoint || DEFAULT_ENDPOINT
    const hitsPerPage = Math.min(Math.max(opts.limit ?? 20, 1), 50)
    const query = opts.query ?? ""

    let note: string | undefined
    let locationId = cityToLocationId(opts.city)
    if (opts.city && locationId === null) {
      note = `Unknown city "${opts.city}" — searched nationwide; filter by hand or update cityToLocationId (url-reference.md).`
    }

    let body = buildSearchBody({ query, locationId, hitsPerPage, page: opts.page - 1 })
    let response = await http.postJson(endpoint, body)
    let items = extractItems(response)

    if (items === null) {
      return {
        error:
          "Endpoint response did not contain a recognizable job list — the schema may have changed. " +
          "Re-discover the endpoint per url-reference.md and pass it with --endpoint or VNW_ENDPOINT.",
        code: "SCHEMA_MISMATCH",
      }
    }

    // Location filter can silently zero out results if the id map is stale —
    // retry once without it rather than reporting a false negative.
    if (items.length === 0 && locationId !== null) {
      locationId = null
      body = buildSearchBody({ query, locationId: null, hitsPerPage, page: opts.page - 1 })
      response = await http.postJson(endpoint, body)
      items = extractItems(response) ?? []
      note = `Location filter for "${opts.city}" returned 0 results and was dropped — verify workingLocationIds per url-reference.md.`
    }

    return { units: items, note }
  },

  toCard: mapItem,
  columns,
  plainLine: (c) =>
    `${c.title}\n  ${c.company || "—"} · ${c.location || "—"} · ${c.salary || "—"} · ${c.date || "—"}\n  ${c.url}`,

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
