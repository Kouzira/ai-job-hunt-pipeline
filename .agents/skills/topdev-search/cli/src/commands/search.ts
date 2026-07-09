import {
  DEFAULT_API,
  HTML_SEARCH_URL,
  getJson,
  htmlFetch,
  extractApiItems,
  extractNextData,
  deepScanJobs,
  mapItem,
  writeError,
  type JobCard,
} from "../helpers.js"

export interface SearchOpts {
  query: string
  city?: string
  jobage: number
  page: number
  limit?: number
  endpoint?: string
  allowFallback: boolean
  format: "json" | "table" | "plain"
}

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
  const kw = opts.city ? `${opts.query} ${opts.city}` : opts.query
  params.set("keyword", kw)
  return `${endpoint}?${params.toString()}`
}

export function buildHtmlUrl(opts: SearchOpts): string {
  const params = new URLSearchParams()
  const kw = opts.city ? `${opts.query} ${opts.city}` : opts.query
  params.set("keyword", kw)
  if (opts.page > 1) params.set("page", String(opts.page))
  return `${HTML_SEARCH_URL}?${params.toString()}`
}

function withinAge(date: string | null, jobage: number): boolean {
  if (jobage >= 9999 || !date) return true
  const posted = Date.parse(date)
  if (isNaN(posted)) return true
  return (Date.now() - posted) / 86400_000 <= jobage
}

function renderTable(cards: JobCard[]): string {
  if (cards.length === 0) return "No results."
  const rows = cards.map((c) => {
    const title = (c.title || "").slice(0, 42).padEnd(42)
    const company = (c.company || "—").slice(0, 24).padEnd(24)
    const loc = (c.location || "—").slice(0, 18).padEnd(18)
    const salary = (c.salary || "—").slice(0, 18).padEnd(18)
    return `${title} ${company} ${loc} ${salary} ${c.date || "—"}`
  })
  const header =
    "TITLE".padEnd(42) + " " + "COMPANY".padEnd(24) + " " + "LOCATION".padEnd(18) + " " + "SALARY".padEnd(18) + " DATE"
  return [header, "-".repeat(header.length), ...rows].join("\n")
}

export async function runSearch(opts: SearchOpts): Promise<number> {
  let items: unknown[] | null = null
  let note: string | undefined

  // Strategy 1: JSON API.
  try {
    const response = await getJson(buildApiUrl(opts))
    items = extractApiItems(response)
    if (items === null) note = "API response had no recognizable job list"
  } catch (e) {
    note = `API request failed (${e instanceof Error ? e.message : String(e)})`
  }

  // Strategy 2: __NEXT_DATA__ from the search page.
  if ((items === null || items.length === 0) && opts.allowFallback) {
    try {
      const html = await htmlFetch(buildHtmlUrl(opts))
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
    writeError(
      `${note ?? "No data source succeeded"} — re-discover the endpoint per url-reference.md and pass it with --endpoint or TOPDEV_ENDPOINT.`,
      "SCHEMA_MISMATCH",
    )
    return 1
  }

  let cards = items.map(mapItem).filter((c): c is JobCard => c !== null)
  cards = cards.filter((c) => withinAge(c.date, opts.jobage))
  if (opts.limit !== undefined && opts.limit >= 0) cards = cards.slice(0, opts.limit)

  if (opts.format === "table") {
    process.stdout.write(renderTable(cards) + "\n" + (note ? `note: ${note}\n` : ""))
  } else if (opts.format === "plain") {
    process.stdout.write(
      cards
        .map(
          (c) =>
            `${c.title}\n  ${c.company || "—"} · ${c.location || "—"} · ${c.salary || "—"} · ${c.date || "—"}\n  skills: ${c.skills.join(", ") || "—"}\n  ${c.url}`,
        )
        .join("\n\n") + "\n",
    )
  } else {
    process.stdout.write(
      JSON.stringify(
        { meta: { count: cards.length, page: opts.page, ...(note ? { note } : {}) }, results: cards },
        null,
        2,
      ) + "\n",
    )
  }
  return 0
}
