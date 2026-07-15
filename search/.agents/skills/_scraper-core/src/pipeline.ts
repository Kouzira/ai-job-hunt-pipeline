// The portal-agnostic runner. Everything universal lives here exactly once:
// flag parsing → validation → dispatch → search/detail orchestration → age
// filter → limit → render → error handling + process exit. A portal is just a
// PortalAdapter fed to `runMain`.
//
// This collapses the four hand-rolled `cli.ts`/`runSearch`/`runDetail` copies
// and fixes, in one place:
//   - M3: every command runs inside try/catch, and `runMain` installs the
//         `main().catch` that TopDev's entrypoint was missing.
//   - #3 (second half): `filterByAge` drops null-date cards when a client-side
//         age filter is active, so undated postings no longer leak past it.
//   - #6b: numeric flags go through the neg-aware parser + `intFlag`.

import type { JobRecord, JobDetailRecord, SearchOpts, DetailOpts } from "./record.js"
import type { Http, HttpConfig } from "./http.js"
import type { Column } from "./render.js"
import type { Flags } from "./cli.js"
import { makeHttp } from "./http.js"
import { renderTable, renderJson } from "./render.js"
import { parseFlags, intFlag, writeError } from "./cli.js"

/** Adapter.search returns either raw units to normalize, or a typed error. */
export type SearchOutcome = { units: unknown[]; note?: string } | { error: string; code: string }
/** Adapter.resolveDetailUrl returns the URL to fetch, or a typed error. */
export type DetailUrlOutcome = { url: string } | { error: string; code: string }

export interface PortalAdapter<
  Card extends JobRecord = JobRecord,
  Detail extends JobDetailRecord = JobDetailRecord,
> {
  readonly id: string
  readonly help: string
  /** Short-flag aliases, e.g. { q: "query", l: "city", n: "limit" }. */
  readonly aliases: Record<string, string>
  /** Which flag search cannot run without, and the message when it is missing. */
  readonly requiredFlag: "query" | "location"
  readonly requiredFlagMessage: string
  /** LinkedIn filters by age server-side (f_TPR); the rest filter client-side. */
  readonly serverSideAgeFilter: boolean
  /** Env var consulted for an endpoint override (e.g. TOPDEV_ENDPOINT). */
  readonly endpointEnvVar?: string
  /** Portal-specific HTTP headers/site (UA, Accept-Language, X-Requested-With). */
  readonly httpConfig?: HttpConfig

  /** FETCH + EXTRACT: return the raw job units (already applying any fallback). */
  search(opts: SearchOpts, http: Http): Promise<SearchOutcome>
  /** NORMALIZE one raw unit into a canonical card, or null to drop it. */
  toCard(unit: unknown): Card | null
  columns: Column<Card>[]
  plainLine(card: Card): string

  /** Resolve a detail argument (id or URL) to the URL to fetch. */
  resolveDetailUrl(idOrUrl: string): DetailUrlOutcome
  /** Parse fetched detail HTML into a canonical detail record, or null. */
  toDetail(html: string, url: string): Detail | null
  detailPlain(detail: Detail): string
}

/**
 * Keep only cards within `jobage` days. A card with a null date is dropped when
 * a client-side filter is active (undated ≠ recent). Portals that filter age on
 * the server, or a jobage of 9999 (the "all" sentinel), skip this entirely.
 */
export function filterByAge<T extends JobRecord>(cards: T[], jobage: number, serverSide: boolean): T[] {
  if (serverSide || jobage >= 9999) return cards
  return cards.filter(
    (c) => c.date !== null && (Date.now() - Date.parse(c.date)) / 86_400_000 <= jobage,
  )
}

function buildSearchOpts(adapter: { endpointEnvVar?: string }, flags: Flags): SearchOpts | null {
  const str = (k: string): string | undefined => (typeof flags[k] === "string" ? (flags[k] as string) : undefined)

  let jobage = 9999
  if (flags.jobage !== undefined) {
    const v = intFlag("jobage", flags.jobage)
    if (v === null) return null
    jobage = v
  }
  let page = 1
  if (flags.page !== undefined) {
    const v = intFlag("page", flags.page)
    if (v === null) return null
    page = Math.max(1, v)
  }
  let limit: number | undefined
  if (flags.limit !== undefined) {
    const v = intFlag("limit", flags.limit)
    if (v === null) return null
    limit = v
  }

  const fmt = str("format") ?? "json"
  return {
    query: str("query"),
    location: str("location"),
    city: str("city"),
    remote: str("remote"),
    jobage,
    page,
    limit,
    endpoint: str("endpoint") ?? (adapter.endpointEnvVar ? process.env[adapter.endpointEnvVar] : undefined),
    allowFallback: flags["no-fallback"] !== true,
    format: (["json", "table", "plain"].includes(fmt) ? fmt : "json") as SearchOpts["format"],
  }
}

export async function runSearch<C extends JobRecord, D extends JobDetailRecord>(
  adapter: PortalAdapter<C, D>,
  opts: SearchOpts,
  http: Http,
): Promise<number> {
  let outcome: SearchOutcome
  try {
    outcome = await adapter.search(opts, http)
  } catch (e) {
    writeError(e instanceof Error ? e.message : String(e), "SEARCH_FAILED")
    return 1
  }
  if ("error" in outcome) {
    writeError(outcome.error, outcome.code)
    return 1
  }

  let cards = outcome.units.map((u) => adapter.toCard(u)).filter((c): c is C => c !== null)
  cards = filterByAge(cards, opts.jobage, adapter.serverSideAgeFilter)
  if (opts.limit !== undefined && opts.limit >= 0) cards = cards.slice(0, opts.limit)

  const note = outcome.note
  if (opts.format === "table") {
    process.stdout.write(renderTable(cards, adapter.columns) + "\n" + (note ? `note: ${note}\n` : ""))
  } else if (opts.format === "plain") {
    process.stdout.write(cards.map((c) => adapter.plainLine(c)).join("\n\n") + "\n")
  } else {
    process.stdout.write(renderJson(cards, { count: cards.length, page: opts.page, note }) + "\n")
  }
  return 0
}

export async function runDetail<C extends JobRecord, D extends JobDetailRecord>(
  adapter: PortalAdapter<C, D>,
  opts: DetailOpts,
  http: Http,
): Promise<number> {
  const resolved = adapter.resolveDetailUrl(opts.id)
  if ("error" in resolved) {
    writeError(resolved.error, resolved.code)
    return 1
  }
  try {
    const html = await http.getText(resolved.url)
    if (!html) {
      writeError(`Job page not found: ${resolved.url}`, "NOT_FOUND")
      return 1
    }
    const detail = adapter.toDetail(html, resolved.url)
    if (!detail) {
      writeError(
        "No JSON-LD JobPosting found on the page — the markup may have changed; see url-reference.md.",
        "SCHEMA_MISMATCH",
      )
      return 1
    }
    if (opts.format === "plain") {
      process.stdout.write(adapter.detailPlain(detail) + "\n")
    } else {
      process.stdout.write(JSON.stringify(detail, null, 2) + "\n")
    }
    return 0
  } catch (e) {
    writeError(e instanceof Error ? e.message : String(e), "DETAIL_FAILED")
    return 1
  }
}

/** Entry point every portal `cli.ts` delegates to. Owns the process exit. */
export function runMain<C extends JobRecord, D extends JobDetailRecord>(adapter: PortalAdapter<C, D>): void {
  const main = async (): Promise<number> => {
    const argv = process.argv.slice(2)
    const flags = parseFlags(argv, adapter.aliases)
    const cmd = (flags._ as string[])[0]

    if (!cmd || flags.help || flags.h) {
      process.stdout.write(adapter.help)
      return cmd ? 0 : 1
    }

    const http = makeHttp(adapter.httpConfig)

    if (cmd === "search") {
      const required = adapter.requiredFlag
      if (typeof flags[required] !== "string") {
        writeError(adapter.requiredFlagMessage, required === "query" ? "NO_QUERY" : "NO_LOCATION")
        return 1
      }
      const opts = buildSearchOpts(adapter, flags)
      if (opts === null) return 1 // intFlag already emitted BAD_ARG
      return runSearch(adapter, opts, http)
    }

    if (cmd === "detail") {
      const id = (flags._ as string[])[1]
      if (!id) {
        writeError("detail requires a <job-url|id>", "NO_ID")
        return 1
      }
      const fmt = typeof flags.format === "string" && flags.format === "plain" ? "plain" : "json"
      return runDetail(adapter, { id, format: fmt }, http)
    }

    writeError(`Unknown command "${cmd}"`, "BAD_CMD")
    return 1
  }

  // Last-resort net for an unexpected throw outside runSearch/runDetail (both of
  // which already emit their own SEARCH_FAILED/DETAIL_FAILED). This is the M3
  // fix: TopDev's `main().then()` had no `.catch`, so any such throw became an
  // unhandled rejection.
  main()
    .then((code) => process.exit(code))
    .catch((e) => {
      writeError(e instanceof Error ? e.message : String(e), "UNEXPECTED")
      process.exit(1)
    })
}
