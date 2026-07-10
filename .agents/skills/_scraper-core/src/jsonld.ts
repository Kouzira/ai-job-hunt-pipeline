// schema.org JSON-LD JobPosting extraction — the stable detail-page contract
// across TopDev, VietnamWorks, and ITviec (all embed it for Google Jobs
// indexing). Identical logic previously lived in three copies.

import { asDict, pick } from "./json-access.js"

export interface LdJobPosting {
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

export function isJobPosting(node: unknown): node is LdJobPosting {
  const d = asDict(node)
  if (!d) return false
  const t = d["@type"]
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
    let head = 0
    while (head < queue.length) {
      const node = queue[head++]
      if (isJobPosting(node)) return node
      if (Array.isArray(node)) {
        for (const el of node) queue.push(el)
      } else {
        const d = asDict(node)
        if (d && Array.isArray(d["@graph"])) for (const el of d["@graph"] as unknown[]) queue.push(el)
      }
    }
  }
  return null
}

/** Flatten a JSON-LD jobLocation (string | Place | Place[]) to "A - B". */
export function ldLocationToString(loc: unknown): string | null {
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
