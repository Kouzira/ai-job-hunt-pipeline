// Data source: TopDev.vn — two strategies, tried in order:
//   1. The JSON API behind TopDev's own frontend (api.topdev.vn/td/v2/jobs).
//      Not an official public API; endpoint and params documented in
//      url-reference.md, override with --endpoint or TOPDEV_ENDPOINT.
//   2. Fallback: fetch the server-rendered Next.js search page and parse the
//      embedded __NEXT_DATA__ JSON blob, deep-scanning for the job array so
//      the parser survives internal path renames.
// Detail pages are parsed via schema.org JSON-LD JobPosting.

export const DEFAULT_API = "https://api.topdev.vn/td/v2/jobs"
export const SITE_URL = "https://topdev.vn"
export const HTML_SEARCH_URL = "https://topdev.vn/viec-lam-it"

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

export async function getJson(url: string): Promise<unknown> {
  const response = await backoffFetch(url, {
    headers: {
      "User-Agent": UA,
      Accept: "application/json",
      Referer: `${SITE_URL}/`,
    },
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
      "Accept-Language": "vi,en-US;q=0.9,en;q=0.8",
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
// Defensive JSON access
// ---------------------------------------------------------------------------

type Dict = Record<string, unknown>

export function asDict(v: unknown): Dict | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Dict) : null
}

/** Pull a display string out of a value that may be a string, a number, or a
 *  localized object like { vi: "...", en: "..." } / { name: "..." }. */
export function deepString(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v.trim()
  if (typeof v === "number") return String(v)
  const d = asDict(v)
  if (d) {
    for (const k of ["vi", "en", "vi_VN", "en_US", "name", "display_name", "value", "text", "date", "label"]) {
      const s = d[k]
      if (typeof s === "string" && s.trim()) return s.trim()
      if (typeof s === "number") return String(s)
    }
  }
  return null
}

export function pick(d: Dict, keys: string[]): string | null {
  for (const k of keys) {
    if (k in d) {
      const s = deepString(d[k])
      if (s) return s
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Search: shared card shape + mappers for API items and __NEXT_DATA__ items
// ---------------------------------------------------------------------------

export interface JobCard {
  id: string
  title: string
  company: string | null
  location: string | null
  salary: string | null
  skills: string[]
  date: string | null
  url: string
}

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
    const min = sd["min"]
    const max = sd["max"]
    const cur = deepString(sd["currency"]) ?? ""
    if (typeof min === "number" || typeof max === "number") {
      return `${min ?? "?"}–${max ?? "?"} ${cur}`.trim()
    }
    if (sd["is_negotiable"] === true) return "Thỏa thuận (negotiable)"
  }
  return null
}

function dateFrom(d: Dict): string | null {
  const raw =
    pick(d, ["refreshed", "published", "posted_at", "published_at", "created_at", "updated_at", "onlineOn"]) ?? null
  if (!raw) return null
  const m = raw.match(/\d{4}-\d{2}-\d{2}/)
  if (m) return m[0]
  // dd/mm/yyyy or dd-mm-yyyy
  const vn = raw.match(/(\d{2})[/-](\d{2})[/-](\d{4})/)
  if (vn) return `${vn[3]}-${vn[2]}-${vn[1]}`
  return null
}

export function mapItem(raw: unknown): JobCard | null {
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
    company: company ? pick(company, ["display_name", "name", "company_name"]) : pick(d, ["company_str", "company_name", "companyName"]),
    location: locationFrom(d),
    salary: salaryFrom(d),
    skills: skillsFrom(d),
    date: dateFrom(d),
    url: url || SITE_URL,
  }
}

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

// ---------------------------------------------------------------------------
// __NEXT_DATA__ fallback: deep-scan the Next.js page state for the job array
// ---------------------------------------------------------------------------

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
  let best: unknown[] | null = null
  const queue: unknown[] = [root]
  let visited = 0
  while (queue.length > 0 && visited < 50_000) {
    const node = queue.shift()
    visited++
    if (Array.isArray(node)) {
      if (node.length > 0 && node.filter(looksLikeJob).length >= Math.max(1, node.length * 0.6)) {
        if (!best || node.length > best.length) best = node
      }
      queue.push(...node)
    } else {
      const d = asDict(node)
      if (d) queue.push(...Object.values(d))
    }
  }
  return best ? best.filter(looksLikeJob) : null
}

// ---------------------------------------------------------------------------
// Detail (JSON-LD JobPosting — same approach as the other VN skills)
// ---------------------------------------------------------------------------

export interface JobDetail extends JobCard {
  employmentType: string | null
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
        const s = pick(a, ["addressLocality", "addressRegion"])
        if (s) parts.push(s)
      }
    }
  }
  visit(loc)
  return parts.length > 0 ? [...new Set(parts)].join(" - ") : null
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
  const base = asDict(ld.baseSalary)
  let salary: string | null = null
  if (base) {
    const cur = deepString(base["currency"]) ?? ""
    const val = asDict(base["value"])
    if (val) {
      const min = val["minValue"]
      const max = val["maxValue"]
      if (typeof min === "number" || typeof max === "number") {
        salary = `${min ?? "?"}–${max ?? "?"} ${cur}`.trim()
      }
    }
  }
  return {
    id: url,
    title: ld.title ? decodeHtmlEntities(ld.title.replace(/<[^>]+>/g, " ")).trim() : "(untitled)",
    company: ld.hiringOrganization?.name ?? null,
    location: ldLocationToString(ld.jobLocation),
    salary,
    skills,
    date: ld.datePosted ? ld.datePosted.slice(0, 10) : null,
    url,
    employmentType: Array.isArray(et) ? et.join(", ") : (et ?? null),
    description: ld.description ? cleanBlock(ld.description) : null,
  }
}
