// ITviec.com portal adapter — the ITviec-specific ~10%. Universal CLI flow
// (flag parsing, age filter, render, retry, error handling) lives in
// _scraper-core and is driven by `runMain(itviecAdapter)` in cli.ts.
//
// Data source: ITviec public search pages (server-rendered Rails app, no auth,
// no JS challenge). Each search card carries one "Sign in to view salary" link
// with the job slug (`/sign_in?job=<slug>&job_index=<n>`), the most stable
// per-card anchor in the logged-out markup. We window the HTML around each slug
// anchor and parse every card independently, so one malformed card cannot break
// the rest. Detail pages are JSON-LD-first with an HTML-section fallback.

import {
  clean,
  cleanBlock,
  decodeHtmlEntities,
  stripDiacritics,
  safeDecodeURIComponent,
  relativeAgoToDays,
  daysAgoToISO,
  extractJsonLdJobPosting,
  ldLocationToString,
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

export const BASE_URL = "https://itviec.com"

/** Re-exported under its historical name for the barrel/tests. */
export const agoToDays = relativeAgoToDays

// ---------------------------------------------------------------------------
// Slug helpers
// ---------------------------------------------------------------------------

/** Build an ITviec keyword path segment: "AI Engineer" -> "ai-engineer".
 *  Keeps "+" and "." because ITviec uses them ("c++", ".net"). */
export function keywordSlug(query: string): string {
  return stripDiacritics(query)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9+.\s-]/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "")
}

/** Map free-form city input to ITviec's city path segment. */
export function citySlug(input: string | undefined): string | null {
  if (!input) return null
  const norm = stripDiacritics(input).toLowerCase().replace(/[^a-z]/g, "")
  if (["hcm", "hcmc", "hochiminh", "hochiminhcity", "saigon", "sgn", "tphcm"].includes(norm))
    return "ho-chi-minh-hcm"
  if (["hanoi", "hn"].includes(norm)) return "ha-noi"
  if (["danang", "dn"].includes(norm)) return "da-nang"
  if (norm === "others" || norm === "other") return "others"
  // Any other province: slugify directly (e.g. "Can Tho" -> "can-tho").
  return keywordSlug(input)
}

/** Normalize a detail argument (slug or full URL) to a slug. */
export function normalizeJobId(input: string): string {
  let s = input.trim()
  const urlMatch = s.match(/itviec\.com\/(?:it-jobs|viec-lam-it)\/([A-Za-z0-9%._+-]+)/)
  if (urlMatch) s = urlMatch[1]
  return safeDecodeURIComponent(s.split("?")[0])
}

// ---------------------------------------------------------------------------
// Search-page parsing (windowed per-card)
// ---------------------------------------------------------------------------

interface Anchor {
  slug: string
  pos: number
}

/** Known ITviec location strings (subset; used to pick the location line). */
const CITY_RE =
  /(Ho Chi Minh|Ha Noi|Da Nang|Can Tho|Hai Phong|Hue|Khanh Hoa|Dong Nai|Binh Duong|Bac Ninh|Nghe An|Thanh Hoa|Lam Dong|Quang Ninh|An Giang|Gia Lai|Tay Ninh|Hung Yen|Ninh Binh|Phu Tho|Thai Nguyen|Vinh Long|Dak Lak|Dong Thap|International|Others)((\s*-\s*(Ho Chi Minh|Ha Noi|Da Nang|Can Tho|Hai Phong|Hue|Khanh Hoa|Dong Nai|Binh Duong|Bac Ninh|Others))*)/

/** Parse an ITviec search-results page into canonical job cards. */
export function parseJobCards(html: string): JobRecord[] {
  const anchors: Anchor[] = []
  const seen = new Set<string>()
  const anchorRe = /sign_in\?job=([A-Za-z0-9%._+-]+)(?:&amp;|&)job_index=\d+/g
  let m: RegExpExecArray | null
  while ((m = anchorRe.exec(html)) !== null) {
    const slug = safeDecodeURIComponent(m[1]) // #5: a malformed % must not abort the loop
    if (seen.has(slug)) continue
    seen.add(slug)
    anchors.push({ slug, pos: m.index })
  }
  if (anchors.length === 0) return []

  // Per-card regions relative to the card's slug anchor: header fields render
  // above the anchor, work-model/location/skills below it. The back region runs
  // to the midpoint toward the previous anchor; the forward region to the next
  // card's anchor. Single-occurrence fields search both regions closest-first,
  // so template reshuffles degrade gracefully instead of breaking.
  const WINDOW = 8000
  const results: JobRecord[] = []

  for (let i = 0; i < anchors.length; i++) {
    const backStart =
      i === 0 ? Math.max(0, anchors[i].pos - WINDOW) : Math.floor((anchors[i - 1].pos + anchors[i].pos) / 2)
    const fwdEnd =
      i === anchors.length - 1 ? Math.min(html.length, anchors[i].pos + WINDOW) : anchors[i + 1].pos
    const back = html.slice(backStart, anchors[i].pos)
    const fwd = html.slice(anchors[i].pos, fwdEnd)

    /** Run a global regex over both regions; return matches with distance to
     *  the anchor (back matches measured from their end). */
    const collect = (re: RegExp): { m: RegExpExecArray; dist: number; inFwd: boolean }[] => {
      const out: { m: RegExpExecArray; dist: number; inFwd: boolean }[] = []
      let x: RegExpExecArray | null
      re.lastIndex = 0
      while ((x = re.exec(back)) !== null) out.push({ m: x, dist: back.length - x.index, inFwd: false })
      re.lastIndex = 0
      while ((x = re.exec(fwd)) !== null) out.push({ m: x, dist: x.index, inFwd: true })
      return out
    }

    // --- Title: the <h3> closest to the anchor across both regions. ---
    let title: string | null = null
    let bestDist = Infinity
    for (const c of collect(/<h3[^>]*>([\s\S]*?)<\/h3>/gi)) {
      const text = clean(c.m[1])
      if (!text || text.length < 3) continue
      if (c.dist < bestDist) {
        bestDist = c.dist
        title = text
      }
    }
    if (!title) continue

    // --- Company: closest /companies/<slug> link, excluding spotlight/branding. ---
    let company: string | null = null
    let companyUrl: string | null = null
    bestDist = Infinity
    for (const c of collect(/<a[^>]*href="([^"]*\/companies\/[a-z0-9._-]+[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const href = decodeHtmlEntities(c.m[1])
      if (/company_spotlight|Click\+Branding|track_action/i.test(href)) continue
      const text = clean(c.m[2])
      if (!text) continue
      if (c.dist < bestDist) {
        bestDist = c.dist
        company = text
        companyUrl = href.split("?")[0]
        if (companyUrl.startsWith("/")) companyUrl = BASE_URL + companyUrl
      }
    }

    // --- Posted date: expected above the anchor; fall back to below. ---
    const postedRe = /Posted\s*(?:<[^>]*>\s*)*([\w\s]{2,25}?ago)/i
    const postedMatch = back.match(postedRe) ?? fwd.match(postedRe)
    const postedAgo = postedMatch ? clean(postedMatch[1]) : null
    const ageDays = relativeAgoToDays(postedAgo) // #3: parses "30+ days ago"
    const date = ageDays === null ? null : daysAgoToISO(ageDays)

    // --- Working model + location: expected below the anchor; fall back above. ---
    const wmRe = />\s*(At office|Hybrid|Remote)\s*</
    let zone = fwd
    let wmMatch = fwd.match(wmRe)
    if (!wmMatch) {
      wmMatch = back.match(wmRe)
      zone = back
    }
    const workModel = wmMatch ? wmMatch[1] : null
    let location: string | null = null
    const searchZone = wmMatch ? zone.slice(wmMatch.index!, Math.min(zone.length, wmMatch.index! + 600)) : fwd
    const locMatch = searchZone.match(CITY_RE)
    if (locMatch) location = clean(locMatch[0])

    // --- Skill tags: below the anchor only. ---
    const skills: string[] = []
    const skillRe = /\?click_source=Skill\+tag[^>]*>([\s\S]*?)<\/a>/gi
    let sm: RegExpExecArray | null
    while ((sm = skillRe.exec(fwd)) !== null) {
      const s = clean(sm[1])
      if (s && !skills.includes(s)) skills.push(s)
    }

    results.push({
      id: anchors[i].slug,
      title,
      company,
      companyUrl,
      location,
      salary: null, // ITviec hides salary behind sign-in; never fabricate it.
      workModel,
      skills,
      date,
      postedAgo,
      url: `${BASE_URL}/it-jobs/${anchors[i].slug}`,
      source: "itviec",
    })
  }

  return results
}

// ---------------------------------------------------------------------------
// Detail-page parsing (JSON-LD first, HTML sections fallback)
// ---------------------------------------------------------------------------

export function parseJobDetail(html: string, slug: string): JobDetailRecord {
  const url = `${BASE_URL}/it-jobs/${slug}`
  const ld = extractJsonLdJobPosting(html)

  // Skills tags appear on detail pages with the same click_source anchor.
  const skills: string[] = []
  const skillRe = /\?click_source=Skill\+tag[^>]*>([\s\S]*?)<\/a>/gi
  let sm: RegExpExecArray | null
  while ((sm = skillRe.exec(html)) !== null) {
    const s = clean(sm[1])
    if (s && !skills.includes(s)) skills.push(s)
  }
  if (skills.length === 0 && ld?.skills) {
    const raw = Array.isArray(ld.skills) ? ld.skills : [ld.skills]
    for (const s of raw) if (typeof s === "string" && s.trim()) skills.push(s.trim())
  }

  const baseRecord = {
    id: slug,
    companyUrl: null as string | null,
    workModel: null,
    salary: null, // ITviec hides salary behind sign-in; never fabricate it.
    postedAgo: null,
    url,
    source: "itviec",
  }

  if (ld) {
    const et = ld.employmentType
    return {
      ...baseRecord,
      title: ld.title ? clean(ld.title) : "(untitled)",
      company: ld.hiringOrganization?.name ? clean(ld.hiringOrganization.name) : null,
      companyUrl: ld.hiringOrganization?.sameAs ?? ld.hiringOrganization?.url ?? null,
      location: ldLocationToString(ld.jobLocation),
      skills,
      date: ld.datePosted ? ld.datePosted.slice(0, 10) : null,
      employmentType: Array.isArray(et) ? et.join(", ") : (et ?? null),
      description: ld.description ? cleanBlock(ld.description) : null,
    }
  }

  // --- HTML fallback: h1 + first company link + main content sections. ---
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)
  const co = html.match(/<a[^>]*href="([^"]*\/companies\/[a-z0-9._-]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/i)
  const sections: string[] = []
  const h2Re = /<h2[^>]*>([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2[^>]*>|<footer|$)/gi
  let hm: RegExpExecArray | null
  while ((hm = h2Re.exec(html)) !== null) {
    const heading = clean(hm[1])
    if (!/job description|skills and experience|love working here|mô tả|yêu cầu|kỹ năng|tại sao/i.test(heading))
      continue
    const body = cleanBlock(hm[2])
    if (body) sections.push(`## ${heading}\n${body}`)
  }
  return {
    ...baseRecord,
    title: h1 ? clean(h1[1]) : "(untitled)",
    company: co ? clean(co[2]) || null : null,
    companyUrl: co ? BASE_URL + decodeHtmlEntities(co[1]) : null,
    location: null,
    skills,
    date: null,
    employmentType: null,
    description: sections.length > 0 ? sections.join("\n\n") : null,
  }
}

// ---------------------------------------------------------------------------
// Search URL
// ---------------------------------------------------------------------------

export function buildUrl(opts: SearchOpts): string {
  const kw = keywordSlug(opts.query ?? "")
  const city = citySlug(opts.city)
  let path = `/it-jobs/${kw}`
  if (city) path += `/${city}`
  const params = new URLSearchParams()
  if (opts.page > 1) {
    params.set("page", String(opts.page))
    params.set("source", "search_job")
  }
  const qs = params.toString()
  return `${BASE_URL}${path}${qs ? `?${qs}` : ""}`
}

// ---------------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------------

const HELP = `itviec-cli — search IT jobs on ITviec.com (Vietnam)

USAGE
  bun run src/cli.ts search --query "<keywords>" [flags]
  bun run src/cli.ts detail <slug|url> [--format json|plain]

SEARCH FLAGS
  --query, -q <text>      Keywords (job title, skill, or role), e.g. "ai engineer",
                          "computer vision". Vietnamese input is slugified too.
  --city, -l <text>       City filter: "Ho Chi Minh" / "hcm", "Ha Noi", "Da Nang",
                          or any province name. Omit for all of Vietnam.
  --jobage <days>         Only postings from the last N days (client-side,
                          derived from "Posted N days ago"). Default: all.
  --page <n>              1-indexed page (~20 results/page). Default 1.
  --limit, -n <n>         Cap results emitted (client-side).
  --format <fmt>          json (default) | table | plain.

EXAMPLES
  bun run src/cli.ts search -q "ai engineer" -l "Ho Chi Minh" --jobage 14 --format table
  bun run src/cli.ts search -q "computer vision" --format table
  bun run src/cli.ts search -q "machine learning" -l hcm --page 2
  bun run src/cli.ts detail senior-ai-engineer-python-for-game-development-gameloft-3643 --format plain

NOTES
  Salary is hidden behind sign-in on ITviec and is always reported as null.
  Personal use only — keep volume low; respect ITviec's terms.
`

const columns: Column<JobRecord>[] = [
  { header: "TITLE", width: 44, get: (c) => c.title || "" },
  { header: "COMPANY", width: 26, get: (c) => c.company || "—" },
  { header: "LOCATION", width: 20, get: (c) => c.location || "—" },
  { header: "MODEL", width: 9, get: (c) => c.workModel || "—" },
  { header: "POSTED", width: 0, get: (c) => c.postedAgo || "—" },
]

export const itviecAdapter: PortalAdapter = {
  id: "itviec",
  help: HELP,
  aliases: { q: "query", l: "city", n: "limit" },
  requiredFlag: "query",
  requiredFlagMessage: 'the --query/-q flag is required (e.g. -q "ai engineer")',
  serverSideAgeFilter: false,
  httpConfig: { acceptLanguage: "en-US,en;q=0.9,vi;q=0.8" },

  async search(opts: SearchOpts, http: Http): Promise<SearchOutcome> {
    const html = await http.getText(buildUrl(opts))
    return { units: parseJobCards(html) }
  },

  // parseJobCards already yields canonical records; toCard just carries them.
  toCard: (u) => u as JobRecord,
  columns,
  plainLine: (c) =>
    `${c.title}\n  ${c.company || "—"} · ${c.location || "—"} · ${c.workModel || "—"} · ${c.postedAgo || "—"}\n  skills: ${c.skills.join(", ") || "—"}\n  id: ${c.id}\n  ${c.url}`,

  // ITviec detail accepts a bare slug OR a URL — never NEED_URL.
  resolveDetailUrl(idOrUrl: string): DetailUrlOutcome {
    return { url: `${BASE_URL}/it-jobs/${normalizeJobId(idOrUrl)}` }
  },
  toDetail: (html, url) => parseJobDetail(html, normalizeJobId(url)),
  detailPlain: (d) =>
    [
      d.title,
      `${d.company || "—"} · ${d.location || "—"} · ${d.employmentType || "—"}`,
      `posted: ${d.date || "—"} · salary: ${d.salary || "hidden (sign-in required)"}`,
      `skills: ${d.skills.join(", ") || "—"}`,
      d.url,
      "",
      d.description || "(no description parsed — see url-reference.md)",
    ].join("\n"),
}
