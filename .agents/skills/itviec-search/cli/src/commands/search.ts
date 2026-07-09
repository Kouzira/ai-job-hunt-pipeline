import {
  BASE_URL,
  htmlFetch,
  parseJobCards,
  keywordSlug,
  citySlug,
  agoToDays,
  writeError,
  type JobCard,
} from "../helpers.js"

export interface SearchOpts {
  query: string
  city?: string
  jobage: number
  page: number
  limit?: number
  format: "json" | "table" | "plain"
}

export function buildUrl(opts: SearchOpts): string {
  const kw = keywordSlug(opts.query)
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

function renderTable(cards: JobCard[]): string {
  if (cards.length === 0) return "No results."
  const rows = cards.map((c) => {
    const title = (c.title || "").slice(0, 44).padEnd(44)
    const company = (c.company || "—").slice(0, 26).padEnd(26)
    const loc = (c.location || "—").slice(0, 20).padEnd(20)
    const model = (c.workModel || "—").slice(0, 9).padEnd(9)
    return `${title} ${company} ${loc} ${model} ${c.postedAgo || "—"}`
  })
  const header =
    "TITLE".padEnd(44) + " " + "COMPANY".padEnd(26) + " " + "LOCATION".padEnd(20) + " " + "MODEL".padEnd(9) + " POSTED"
  return [header, "-".repeat(header.length), ...rows].join("\n")
}

export async function runSearch(opts: SearchOpts): Promise<number> {
  try {
    const html = await htmlFetch(buildUrl(opts))
    let cards = parseJobCards(html)

    if (opts.jobage < 9999) {
      cards = cards.filter((c) => {
        const age = agoToDays(c.postedAgo)
        return age === null || age <= opts.jobage
      })
    }
    if (opts.limit !== undefined && opts.limit >= 0) cards = cards.slice(0, opts.limit)

    if (opts.format === "table") {
      process.stdout.write(renderTable(cards) + "\n")
    } else if (opts.format === "plain") {
      process.stdout.write(
        cards
          .map(
            (c) =>
              `${c.title}\n  ${c.company || "—"} · ${c.location || "—"} · ${c.workModel || "—"} · ${c.postedAgo || "—"}\n  skills: ${c.skills.join(", ") || "—"}\n  id: ${c.id}\n  ${c.url}`,
          )
          .join("\n\n") + "\n",
      )
    } else {
      process.stdout.write(
        JSON.stringify({ meta: { count: cards.length, page: opts.page }, results: cards }, null, 2) + "\n",
      )
    }
    return 0
  } catch (e) {
    writeError(e instanceof Error ? e.message : String(e), "SEARCH_FAILED")
    return 1
  }
}
