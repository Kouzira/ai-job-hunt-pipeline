// LinkedIn portal adapter — the LinkedIn-specific ~10%. Universal CLI flow
// (flag parsing, render, retry, error handling) lives in _scraper-core and is
// driven by `runMain(linkedinAdapter)` in cli.ts.
//
// Data source: LinkedIn public "jobs-guest" endpoints (no auth). Search returns
// an HTML list of job cards; detail returns one job's HTML. Both are parsed with
// regex (shallow, stable markup). LinkedIn filters by age SERVER-side via the
// f_TPR query param, so the client-side age filter is disabled for this portal.

import {
  clean,
  decodeHtmlEntities,
  stripTags,
  normalizeDate,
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
} from "../../../_scraper-core/src/index.js"

export const SEARCH_URL = "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search"
export const DETAIL_URL = "https://www.linkedin.com/jobs-guest/jobs/api/jobPosting"

/** LinkedIn detail carries fields beyond the canonical record. */
export interface LinkedinDetail extends JobDetailRecord {
  seniority: string | null
  jobFunction: string | null
  industries: string | null
  applyUrl: string | null
}

// ---------------------------------------------------------------------------
// Search / detail URL knobs
// ---------------------------------------------------------------------------

/** Convert a job-age in days to LinkedIn's f_TPR seconds value. */
export function jobageToTPR(days: number): string | null {
  if (!days || days <= 0 || days >= 9999) return null
  return `r${days * 86400}`
}

/** Workplace-type flag: on-site=1, remote=2, hybrid=3. */
export function workTypeFlag(mode: string | undefined): string | null {
  switch ((mode || "").toLowerCase()) {
    case "remote":
      return "2"
    case "hybrid":
      return "3"
    case "onsite":
    case "on-site":
      return "1"
    default:
      return null
  }
}

/** Accept a raw job ID, a job-view URL, or a job URN. Returns the numeric id. */
export function normalizeId(input: string): string | null {
  const urn = input.match(/urn:li:jobPosting:(\d+)/)
  if (urn) return urn[1]
  const url = input.match(/-(\d{6,})(?:\?|$)/) || input.match(/\/(\d{6,})(?:\?|$)/)
  if (url) return url[1]
  const bare = input.match(/^\d{6,}$/)
  if (bare) return input
  return null
}

export function buildUrl(opts: SearchOpts): string {
  const params = new URLSearchParams()
  if (opts.query) params.set("keywords", opts.query)
  if (opts.location) params.set("location", opts.location)
  const tpr = jobageToTPR(opts.jobage)
  if (tpr) params.set("f_TPR", tpr)
  const wt = workTypeFlag(opts.remote)
  if (wt) params.set("f_WT", wt)
  params.set("start", String((opts.page - 1) * 10))
  return `${SEARCH_URL}?${params.toString()}`
}

// ---------------------------------------------------------------------------
// Search-card parsing
// ---------------------------------------------------------------------------

/**
 * Parse the search response: a flat list of <li> job cards. We split on the
 * job-posting URN and parse each chunk independently so one malformed card
 * cannot break the rest.
 */
export function parseJobCards(html: string): JobRecord[] {
  const results: JobRecord[] = []
  const chunks = html.split(/data-entity-urn="urn:li:jobPosting:/).slice(1)

  for (const chunk of chunks) {
    const idMatch = chunk.match(/^(\d+)/)
    if (!idMatch) continue
    const id = idMatch[1]

    const linkMatch = chunk.match(/class="base-card__full-link[^"]*"[^>]*href="([^"]+)"/i)
    const url = linkMatch ? decodeHtmlEntities(linkMatch[1]).split("?")[0] : ""

    let title: string | null = null
    const h3 = chunk.match(/class="base-search-card__title"[^>]*>([\s\S]*?)<\/h3>/i)
    if (h3) title = clean(h3[1])
    if (!title) {
      const sr = chunk.match(/class="sr-only"[^>]*>([\s\S]*?)<\/span>/i)
      if (sr) title = clean(sr[1])
    }
    if (!title) continue

    let company: string | null = null
    let companyUrl: string | null = null
    const sub = chunk.match(/class="base-search-card__subtitle"[^>]*>([\s\S]*?)<\/h4>/i)
    if (sub) {
      const a = sub[1].match(/href="([^"]+)"/i)
      if (a) companyUrl = decodeHtmlEntities(a[1]).split("?")[0]
      company = clean(sub[1]) || null
    }

    const loc = chunk.match(/class="job-search-card__location"[^>]*>([\s\S]*?)<\/span>/i)
    const location = loc ? clean(loc[1]) || null : null
    const dt = chunk.match(/class="job-search-card__listdate[^"]*"[^>]*datetime="([^"]+)"/i)
    const date = dt ? normalizeDate(dt[1]) : null

    results.push({
      id,
      title,
      company,
      companyUrl,
      location,
      salary: null,
      workModel: null,
      skills: [],
      date,
      postedAgo: null,
      url: url || `https://www.linkedin.com/jobs/view/${id}`,
      source: "linkedin",
    })
  }

  return results
}

// ---------------------------------------------------------------------------
// Detail-page parsing
// ---------------------------------------------------------------------------

export function parseJobDetail(html: string, id: string): LinkedinDetail {
  const title = html.match(
    /class="(?:top-card-layout__title|topcard__title)[^"]*"[^>]*>([\s\S]*?)<\/h[12]>/i,
  )?.[1]
  const orgMatch = html.match(
    /class="topcard__org-name-link[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i,
  )
  const company = orgMatch ? clean(orgMatch[2]) || null : null
  const companyUrl = orgMatch ? decodeHtmlEntities(orgMatch[1]).split("?")[0] : null

  const locMatch = html.match(/class="topcard__flavor topcard__flavor--bullet"[^>]*>([\s\S]*?)<\/span>/i)
  const location = locMatch ? clean(locMatch[1]) || null : null

  // Rich description block. Keep paragraph/line breaks as newlines.
  let description: string | null = null
  const desc = html.match(
    /class="(?:show-more-less-html__markup|description__text[^"]*)"[^>]*>([\s\S]*?)<\/div>/i,
  )
  if (desc) {
    const withBreaks = desc[1].replace(/<\s*br\s*\/?>/gi, "\n").replace(/<\/(p|li|ul|ol|div|h\d)>/gi, "\n")
    description = decodeHtmlEntities(stripTags(withBreaks)).replace(/\n{3,}/g, "\n\n").trim() || null
  }

  // Job-criteria items: subheader label -> text value.
  const criteria: Record<string, string> = {}
  const itemRe =
    /class="description__job-criteria-subheader"[^>]*>([\s\S]*?)<\/h3>[\s\S]*?class="description__job-criteria-text[^"]*"[^>]*>([\s\S]*?)<\/span>/gi
  let cm: RegExpExecArray | null
  while ((cm = itemRe.exec(html)) !== null) {
    criteria[clean(cm[1]).toLowerCase()] = clean(cm[2])
  }

  const applyMatch = html.match(/class="topcard__link[^"]*"[^>]*href="([^"]+)"/i)
  const applyUrl = applyMatch ? decodeHtmlEntities(applyMatch[1]).split("?")[0] : null

  return {
    id,
    title: title ? clean(title) : "(untitled)",
    company,
    companyUrl,
    location,
    salary: null,
    workModel: null,
    skills: [],
    date: null,
    postedAgo: null,
    url: `https://www.linkedin.com/jobs/view/${id}`,
    source: "linkedin",
    description,
    employmentType: criteria["employment type"] ?? null,
    seniority: criteria["seniority level"] ?? null,
    jobFunction: criteria["job function"] ?? null,
    industries: criteria["industries"] ?? null,
    applyUrl,
  }
}

// ---------------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------------

const HELP = `linkedin-cli — search jobs on LinkedIn (any country/region, plus remote)

USAGE
  bun run src/cli.ts search --location "<place>" [flags]
  bun run src/cli.ts detail <id|url> [--format json|plain]

SEARCH FLAGS
  --location, -l <text>   Location to search. REQUIRED. e.g. "Mumbai, Maharashtra, India",
                          "Berlin, Germany", "London, United Kingdom", or "Remote".
  --query, -q <text>      Keywords (job title, skill, or role). Recommended.
  --jobage <days>         Posted within N days: 1, 7, 14, 30. Default: all.
  --remote <mode>         remote | hybrid | onsite. Filter by workplace type.
  --page <n>              1-indexed page (10 results/page). Default 1.
  --limit, -n <n>         Cap results emitted (client-side).
  --format <fmt>          json (default) | table | plain.

EXAMPLES
  bun run src/cli.ts search -q "data engineer" -l "Bengaluru, Karnataka, India" --jobage 30 --format table
  bun run src/cli.ts search -q "product manager" -l "Berlin, Germany" --remote remote --format table
  bun run src/cli.ts search -q "paralegal" -l "Remote" --format table
  bun run src/cli.ts detail 4300011451 --format plain

Personal use only — uses LinkedIn's public pages; keep volume low (LinkedIn ToS).
`

const columns: Column<JobRecord>[] = [
  { header: "ID", width: 11, get: (c) => c.id },
  { header: "TITLE", width: 42, get: (c) => c.title || "" },
  { header: "COMPANY", width: 26, get: (c) => c.company || "—" },
  { header: "LOCATION", width: 24, get: (c) => c.location || "—" },
  { header: "DATE", width: 0, get: (c) => c.date || "—" },
]

export const linkedinAdapter: PortalAdapter<JobRecord, LinkedinDetail> = {
  id: "linkedin",
  help: HELP,
  aliases: { q: "query", l: "location", n: "limit" },
  requiredFlag: "location",
  requiredFlagMessage:
    'the --location/-l flag is required (e.g. -l "Mumbai, Maharashtra, India", -l "Berlin, Germany", or -l "Remote")',
  serverSideAgeFilter: true, // f_TPR filters by age on the server
  httpConfig: {
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    acceptLanguage: "en-US,en;q=0.9",
    extraHeaders: { "X-Requested-With": "XMLHttpRequest" },
  },

  async search(opts: SearchOpts, http: Http): Promise<SearchOutcome> {
    const html = await http.getText(buildUrl(opts))
    return { units: parseJobCards(html) }
  },

  // parseJobCards already yields canonical records; toCard just carries them.
  toCard: (u) => u as JobRecord,
  columns,
  plainLine: (c) =>
    `${c.title}\n  ${c.company || "—"} · ${c.location || "—"} · ${c.date || "—"}\n  id: ${c.id}\n  ${c.url}`,

  resolveDetailUrl(idOrUrl: string): DetailUrlOutcome {
    const id = normalizeId(idOrUrl)
    if (!id) return { error: `Could not parse a job ID from "${idOrUrl}"`, code: "BAD_ID" }
    return { url: `${DETAIL_URL}/${id}` }
  },
  toDetail: (html, url) => parseJobDetail(html, normalizeId(url) ?? url),
  detailPlain: (d) =>
    [
      d.title,
      `${d.company || "—"} · ${d.location || "—"}`,
      "",
      d.seniority ? `Seniority: ${d.seniority}` : "",
      d.employmentType ? `Employment: ${d.employmentType}` : "",
      d.jobFunction ? `Function: ${d.jobFunction}` : "",
      d.industries ? `Industries: ${d.industries}` : "",
      "",
      d.description || "(no description)",
      "",
      `URL: ${d.url}`,
      d.applyUrl ? `Apply: ${d.applyUrl}` : "",
    ]
      .filter((l) => l !== "")
      .join("\n"),
}
