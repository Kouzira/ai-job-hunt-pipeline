// Data source: VietnamWorks' job-search JSON endpoint (the XHR behind
// vietnamworks.com's React frontend — the HTML pages themselves are
// client-rendered and not parseable). The endpoint, request body, and field
// names are documented in url-reference.md and were captured from the site's
// own network traffic; they are NOT an official public API and can change.
//
// Resilience strategy:
//   - endpoint override via --endpoint flag or VNW_ENDPOINT env var
//   - defensive field mapping (several candidate key names per field)
//   - a SCHEMA_MISMATCH error (instead of garbage output) when the response
//     no longer looks like a job list, pointing at url-reference.md
//   - detail pages parsed via schema.org JSON-LD JobPosting (stable, since
//     VietnamWorks embeds it for Google Jobs indexing)

export const DEFAULT_ENDPOINT = "https://ms.vietnamworks.com/job-search/v1.0/search"
export const SITE_URL = "https://www.vietnamworks.com"

export function writeError(error: string, code: string): void {
  process.stderr.write(JSON.stringify({ error, code }) + "\n")
}

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

async function backoffFetch(url: string, init: RequestInit): Promise<Response> {
  const maxRetries = 6
  let delay = 500
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const response = await fetch(url, init)
    if (response.status === 429 || response.status >= 500) {
      if (attempt === maxRetries) {
        throw new Error(`Request failed: ${response.status} ${response.statusText}`)
      }
      const jitter = Math.floor(Math.random() * 500)
      await new Promise((r) => setTimeout(r, delay + jitter))
      delay = Math.min(delay * 2, 8000)
      continue
    }
    return response
  }
  throw new Error("Request failed after max retries")
}

export async function postJson(url: string, body: unknown): Promise<unknown> {
  const response = await backoffFetch(url, {
    method: "POST",
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/json",
      Accept: "application/json",
      Origin: SITE_URL,
      Referer: `${SITE_URL}/`,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status} ${response.statusText}`)
  }
  return response.json()
}

export async function htmlFetch(url: string): Promise<string> {
  const response = await backoffFetch(url, {
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9,vi;q=0.8",
    },
    redirect: "follow",
  })
  if (response.status === 404) return ""
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status} ${response.statusText}`)
  }
  return response.text()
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

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export interface JobCard {
  id: string
  title: string
  company: string | null
  location: string | null
  salary: string | null
  date: string | null
  url: string
}

/** Best-known workingLocationIds (verify per url-reference.md if 0 results). */
export function cityToLocationId(input: string | undefined): number | null {
  if (!input) return null
  const norm = input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z]/g, "")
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

type Dict = Record<string, unknown>

function asDict(v: unknown): Dict | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Dict) : null
}

function pickString(d: Dict, keys: string[]): string | null {
  for (const k of keys) {
    const v = d[k]
    if (typeof v === "string" && v.trim()) return v.trim()
    if (typeof v === "number") return String(v)
  }
  return null
}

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

function salaryToString(d: Dict): string | null {
  const pretty = pickString(d, ["prettySalary", "salary", "salaryText"])
  if (pretty) return pretty
  const min = d["salaryMin"]
  const max = d["salaryMax"]
  const cur = pickString(d, ["salaryCurrency"]) || ""
  if (typeof min === "number" && typeof max === "number" && (min > 0 || max > 0)) {
    return `${min}–${max} ${cur}`.trim()
  }
  return null
}

/** Map one raw endpoint item to the portal-contract card shape. */
export function mapItem(raw: unknown): JobCard | null {
  const d = asDict(raw)
  if (!d) return null
  const title = pickString(d, ["jobTitle", "title", "name"])
  if (!title) return null
  const id = pickString(d, ["jobId", "id"]) ?? title
  let url = pickString(d, ["jobUrl", "url", "link"]) ?? ""
  if (url && url.startsWith("/")) url = SITE_URL + url
  const date = pickString(d, ["approvedOn", "onlineOn", "publishedDate", "createdOn"])
  return {
    id,
    title,
    company: pickString(d, ["companyName", "company"]),
    location: locationsToString(d["workingLocations"] ?? d["locations"] ?? d["workingLocation"]),
    salary: salaryToString(d),
    date: date ? date.slice(0, 10) : null,
    url: url || SITE_URL,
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
// Detail (JSON-LD JobPosting from the public job page)
// ---------------------------------------------------------------------------

export interface JobDetail extends JobCard {
  employmentType: string | null
  skills: string[]
  description: string | null
}

interface LdJobPosting {
  "@type"?: string | string[]
  title?: string
  description?: string
  datePosted?: string
  employmentType?: string | string[]
  hiringOrganization?: { name?: string }
  jobLocation?: unknown
  skills?: string | string[]
  baseSalary?: unknown
}

function isJobPosting(node: unknown): node is LdJobPosting {
  const d = asDict(node)
  if (!d) return false
  const t = d["@type"]
  if (typeof t === "string") return t === "JobPosting"
  if (Array.isArray(t)) return t.includes("JobPosting")
  return false
}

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
      else {
        const d = asDict(node)
        if (d && Array.isArray(d["@graph"])) queue.push(...(d["@graph"] as unknown[]))
      }
    }
  }
  return null
}

function ldLocationToString(loc: unknown): string | null {
  const parts: string[] = []
  const visit = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(visit)
    const d = asDict(n)
    if (!d) return
    const addr = d["address"]
    if (typeof addr === "string") parts.push(addr)
    else {
      const a = asDict(addr)
      if (a) {
        const s = pickString(a, ["addressLocality", "addressRegion"])
        if (s) parts.push(s)
      }
    }
  }
  visit(loc)
  return parts.length > 0 ? [...new Set(parts)].join(" - ") : null
}

function ldSalaryToString(base: unknown): string | null {
  const d = asDict(base)
  if (!d) return null
  const cur = pickString(d, ["currency"]) || ""
  const val = asDict(d["value"])
  if (!val) return null
  const min = val["minValue"]
  const max = val["maxValue"]
  const single = val["value"]
  if (typeof min === "number" || typeof max === "number") {
    return `${min ?? "?"}–${max ?? "?"} ${cur}`.trim()
  }
  if (typeof single === "number") return `${single} ${cur}`.trim()
  return null
}

export function parseJobDetail(html: string, url: string): JobDetail | null {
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
    location: ldLocationToString(ld.jobLocation),
    salary: ldSalaryToString(ld.baseSalary),
    date: ld.datePosted ? ld.datePosted.slice(0, 10) : null,
    url,
    employmentType: Array.isArray(et) ? et.join(", ") : (et ?? null),
    skills,
    description: ld.description ? cleanBlock(ld.description) : null,
  }
}
