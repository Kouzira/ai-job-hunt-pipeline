// Data source: ITviec.com public search pages (server-rendered Rails app, no
// authentication and no JS challenge as of scaffold date). Search pages list
// ~20 job cards; each card contains exactly one "Sign in to view salary" link
// carrying the job slug (`/sign_in?job=<slug>&job_index=<n>`), which is the
// most stable per-card anchor in the logged-out markup. We window the HTML
// around each slug anchor and parse every card independently, so one
// malformed card cannot break the rest.
//
// Detail pages are parsed JSON-LD-first (`<script type="application/ld+json">`
// JobPosting, which ITviec embeds for Google Jobs indexing), with an HTML
// section fallback. See url-reference.md for endpoint documentation.

export const BASE_URL = "https://itviec.com"

export function writeError(error: string, code: string): void {
  process.stderr.write(JSON.stringify({ error, code }) + "\n")
}

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

/** Fetch HTML with exponential backoff on 429/5xx. Returns "" on a 404. */
export async function htmlFetch(url: string): Promise<string> {
  const maxRetries = 6
  let delay = 500
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const response = await fetch(url, {
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,vi;q=0.8",
      },
      redirect: "follow",
    })
    if (response.status === 429 || response.status >= 500) {
      if (attempt === maxRetries) {
        throw new Error(`Request failed: ${response.status} ${response.statusText}`)
      }
      const jitter = Math.floor(Math.random() * 500)
      await new Promise((r) => setTimeout(r, delay + jitter))
      delay = Math.min(delay * 2, 8000)
      continue
    }
    if (response.status === 404) return ""
    if (!response.ok) {
      throw new Error(`Request failed: ${response.status} ${response.statusText}`)
    }
    return response.text()
  }
  throw new Error("Request failed after max retries")
}

// ---------------------------------------------------------------------------
// Text utilities
// ---------------------------------------------------------------------------

function numericEntity(cp: number): string {
  return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => numericEntity(parseInt(dec, 10)))
    .replace(/&#[xX]([0-9a-fA-F]+);/g, (_, hex) => numericEntity(parseInt(hex, 16)))
    .replace(/&nbsp;/g, " ")
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
}

export function clean(html: string): string {
  return decodeHtmlEntities(stripTags(html))
}

/** Strip tags but keep paragraph/line breaks — for long descriptions. */
export function cleanBlock(html: string): string {
  const withBreaks = html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|li|ul|ol|div|h\d|tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
  return decodeHtmlEntities(withBreaks.replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** Strip Vietnamese diacritics for slug building ("Đà Nẵng" -> "Da Nang"). */
export function stripDiacritics(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
}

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

// ---------------------------------------------------------------------------
// Date helpers
// ---------------------------------------------------------------------------

/** Convert "18 hours ago" / "2 days ago" to age in days (hours -> 0). */
export function agoToDays(ago: string | null): number | null {
  if (!ago) return null
  const m = ago.match(/(\d+)\s*(minute|hour|day|week|month)/i)
  if (!m) return null
  const n = parseInt(m[1], 10)
  switch (m[2].toLowerCase()) {
    case "minute":
    case "hour":
      return 0
    case "day":
      return n
    case "week":
      return n * 7
    case "month":
      return n * 30
    default:
      return null
  }
}

/** ISO date (UTC) for a posting that is `days` days old. */
export function daysAgoToISO(days: number): string {
  const d = new Date(Date.now() - days * 86400_000)
  return d.toISOString().slice(0, 10)
}

// ---------------------------------------------------------------------------
// Search-page parsing
// ---------------------------------------------------------------------------

export interface JobCard {
  id: string // ITviec job slug, e.g. "senior-ai-engineer-gameloft-3643"
  title: string
  company: string | null
  companyUrl: string | null
  location: string | null
  workModel: string | null // "At office" | "Hybrid" | "Remote"
  skills: string[]
  date: string | null // ISO yyyy-mm-dd derived from "Posted N days ago"
  postedAgo: string | null // raw relative string
  url: string
}

interface Anchor {
  slug: string
  pos: number
}

/** Known ITviec location strings (subset; used to pick the location line). */
const CITY_RE =
  /(Ho Chi Minh|Ha Noi|Da Nang|Can Tho|Hai Phong|Hue|Khanh Hoa|Dong Nai|Binh Duong|Bac Ninh|Nghe An|Thanh Hoa|Lam Dong|Quang Ninh|An Giang|Gia Lai|Tay Ninh|Hung Yen|Ninh Binh|Phu Tho|Thai Nguyen|Vinh Long|Dak Lak|Dong Thap|International|Others)((\s*-\s*(Ho Chi Minh|Ha Noi|Da Nang|Can Tho|Hai Phong|Hue|Khanh Hoa|Dong Nai|Binh Duong|Bac Ninh|Others))*)/

/**
 * Parse an ITviec search-results page into job cards.
 *
 * Anchor: each card contains one `/sign_in?job=<slug>&job_index=<n>` link.
 * We window the raw HTML between the midpoints of consecutive anchors so the
 * window contains the card's markup whether a given field renders before or
 * after the anchor, then extract fields independently per window.
 */
export function parseJobCards(html: string): JobCard[] {
  const anchors: Anchor[] = []
  const seen = new Set<string>()
  const anchorRe = /sign_in\?job=([A-Za-z0-9%._+-]+)(?:&amp;|&)job_index=\d+/g
  let m: RegExpExecArray | null
  while ((m = anchorRe.exec(html)) !== null) {
    const slug = decodeURIComponent(m[1])
    if (seen.has(slug)) continue
    seen.add(slug)
    anchors.push({ slug, pos: m.index })
  }
  if (anchors.length === 0) return []

  // Per-card regions relative to the card's anchor, following the observed
  // template: badge/Posted/title/company render ABOVE the salary anchor;
  // work model/location/skill tags render BELOW it. The back region stops at
  // the midpoint toward the previous anchor; the forward region runs to the
  // next card's anchor (everything between two anchors below the first one
  // belongs to the first card — the next card's above-anchor header sits
  // after its own anchor... before it, which is exactly where the forward
  // region ends). Single-occurrence fields search both regions,
  // closest-to-anchor, so template reshuffles degrade gracefully instead of
  // breaking.
  const WINDOW = 8000
  const results: JobCard[] = []

  for (let i = 0; i < anchors.length; i++) {
    const backStart =
      i === 0
        ? Math.max(0, anchors[i].pos - WINDOW)
        : Math.floor((anchors[i - 1].pos + anchors[i].pos) / 2)
    const fwdEnd =
      i === anchors.length - 1
        ? Math.min(html.length, anchors[i].pos + WINDOW)
        : anchors[i + 1].pos
    const back = html.slice(backStart, anchors[i].pos)
    const fwd = html.slice(anchors[i].pos, fwdEnd)

    /** Run a global regex over both regions; return all matches with their
     *  distance to the anchor (back matches measured from their end). */
    const collect = (re: RegExp): { m: RegExpExecArray; dist: number; inFwd: boolean }[] => {
      const out: { m: RegExpExecArray; dist: number; inFwd: boolean }[] = []
      let x: RegExpExecArray | null
      re.lastIndex = 0
      while ((x = re.exec(back)) !== null) {
        out.push({ m: x, dist: back.length - x.index, inFwd: false })
      }
      re.lastIndex = 0
      while ((x = re.exec(fwd)) !== null) {
        out.push({ m: x, dist: x.index, inFwd: true })
      }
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
    const ageDays = agoToDays(postedAgo)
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
    const searchZone = wmMatch
      ? zone.slice(wmMatch.index!, Math.min(zone.length, wmMatch.index! + 600))
      : fwd
    const locMatch = searchZone.match(CITY_RE)
    if (locMatch) location = clean(locMatch[0])

    // --- Skill tags: below the anchor only (forward region ends at the next
    //     card's anchor, so neighbors cannot leak in). ---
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
      workModel,
      skills,
      date,
      postedAgo,
      url: `${BASE_URL}/it-jobs/${anchors[i].slug}`,
    })
  }

  return results
}

// ---------------------------------------------------------------------------
// Detail-page parsing (JSON-LD first, HTML sections fallback)
// ---------------------------------------------------------------------------

export interface JobDetail {
  id: string
  title: string
  company: string | null
  companyUrl: string | null
  location: string | null
  date: string | null
  url: string
  employmentType: string | null
  salary: string | null
  skills: string[]
  description: string | null
}

interface LdJobPosting {
  "@type"?: string | string[]
  title?: string
  description?: string
  datePosted?: string
  employmentType?: string | string[]
  hiringOrganization?: { name?: string; sameAs?: string; url?: string }
  jobLocation?: unknown
  skills?: string | string[]
  baseSalary?: unknown
}

function isJobPosting(node: unknown): node is LdJobPosting {
  if (typeof node !== "object" || node === null) return false
  const t = (node as { "@type"?: unknown })["@type"]
  if (typeof t === "string") return t === "JobPosting"
  if (Array.isArray(t)) return t.includes("JobPosting")
  return false
}

/** Find a JSON-LD JobPosting node anywhere in the page (handles @graph/arrays). */
export function extractJsonLdJobPosting(html: string): LdJobPosting | null {
  const scriptRe = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi
  let m: RegExpExecArray | null
  while ((m = scriptRe.exec(html)) !== null) {
    let parsed: unknown
    try {
      parsed = JSON.parse(m[1].trim())
    } catch {
      continue
    }
    const queue: unknown[] = [parsed]
    while (queue.length > 0) {
      const node = queue.shift()
      if (isJobPosting(node)) return node
      if (Array.isArray(node)) queue.push(...node)
      else if (typeof node === "object" && node !== null) {
        const g = (node as { "@graph"?: unknown })["@graph"]
        if (Array.isArray(g)) queue.push(...g)
      }
    }
  }
  return null
}

function ldLocationToString(loc: unknown): string | null {
  const parts: string[] = []
  const visit = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(visit)
    if (typeof n !== "object" || n === null) return
    const addr = (n as { address?: unknown }).address
    if (typeof addr === "string") parts.push(addr)
    else if (typeof addr === "object" && addr !== null) {
      const a = addr as { addressLocality?: string; addressRegion?: string }
      if (a.addressLocality) parts.push(a.addressLocality)
      else if (a.addressRegion) parts.push(a.addressRegion)
    }
  }
  visit(loc)
  return parts.length > 0 ? [...new Set(parts)].join(" - ") : null
}

/** Normalize a detail argument (slug or full URL) to a slug. */
export function normalizeJobId(input: string): string {
  let s = input.trim()
  const urlMatch = s.match(/itviec\.com\/(?:it-jobs|viec-lam-it)\/([A-Za-z0-9%._+-]+)/)
  if (urlMatch) s = urlMatch[1]
  return decodeURIComponent(s.split("?")[0])
}

export function parseJobDetail(html: string, slug: string): JobDetail {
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

  if (ld) {
    const et = ld.employmentType
    return {
      id: slug,
      title: ld.title ? clean(ld.title) : "(untitled)",
      company: ld.hiringOrganization?.name ? clean(ld.hiringOrganization.name) : null,
      companyUrl: ld.hiringOrganization?.sameAs ?? ld.hiringOrganization?.url ?? null,
      location: ldLocationToString(ld.jobLocation),
      date: ld.datePosted ? ld.datePosted.slice(0, 10) : null,
      url,
      employmentType: Array.isArray(et) ? et.join(", ") : (et ?? null),
      salary: null, // ITviec hides salary behind sign-in; never fabricate it.
      skills,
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
    id: slug,
    title: h1 ? clean(h1[1]) : "(untitled)",
    company: co ? clean(co[2]) || null : null,
    companyUrl: co ? BASE_URL + decodeHtmlEntities(co[1]) : null,
    location: null,
    date: null,
    url,
    employmentType: null,
    salary: null,
    skills,
    description: sections.length > 0 ? sections.join("\n\n") : null,
  }
}
