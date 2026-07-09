import {
  DEFAULT_ENDPOINT,
  postJson,
  buildSearchBody,
  cityToLocationId,
  extractItems,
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
  format: "json" | "table" | "plain"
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

function withinAge(date: string | null, jobage: number): boolean {
  if (jobage >= 9999 || !date) return true
  const posted = Date.parse(date)
  if (isNaN(posted)) return true
  return (Date.now() - posted) / 86400_000 <= jobage
}

export async function runSearch(opts: SearchOpts): Promise<number> {
  const endpoint = opts.endpoint || DEFAULT_ENDPOINT
  const hitsPerPage = Math.min(Math.max(opts.limit ?? 20, 1), 50)
  try {
    let note: string | undefined
    let locationId = cityToLocationId(opts.city)
    if (opts.city && locationId === null) {
      note = `Unknown city "${opts.city}" — searched nationwide; filter by hand or update cityToLocationId (url-reference.md).`
    }

    let body = buildSearchBody({ query: opts.query, locationId, hitsPerPage, page: opts.page - 1 })
    let response = await postJson(endpoint, body)
    let items = extractItems(response)

    if (items === null) {
      writeError(
        "Endpoint response did not contain a recognizable job list — the schema may have changed. " +
          "Re-discover the endpoint per url-reference.md and pass it with --endpoint or VNW_ENDPOINT.",
        "SCHEMA_MISMATCH",
      )
      return 1
    }

    // Location filter can silently zero out results if the id map is stale —
    // retry once without it rather than reporting a false negative.
    if (items.length === 0 && locationId !== null) {
      locationId = null
      body = buildSearchBody({ query: opts.query, locationId: null, hitsPerPage, page: opts.page - 1 })
      response = await postJson(endpoint, body)
      items = extractItems(response) ?? []
      note = `Location filter for "${opts.city}" returned 0 results and was dropped — verify workingLocationIds per url-reference.md.`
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
              `${c.title}\n  ${c.company || "—"} · ${c.location || "—"} · ${c.salary || "—"} · ${c.date || "—"}\n  ${c.url}`,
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
  } catch (e) {
    writeError(e instanceof Error ? e.message : String(e), "SEARCH_FAILED")
    return 1
  }
}
