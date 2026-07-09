#!/usr/bin/env bun
// Self-contained CLI for searching IT jobs on TopDev.vn. Zero runtime
// dependencies — runs anywhere `bun` is available.
//
// Personal use only. Uses the JSON API behind TopDev's own frontend with an
// HTML __NEXT_DATA__ fallback; neither is an official public API. Keep volume
// low, no commercial or bulk use, respect TopDev's terms.

import { runSearch, type SearchOpts } from "./commands/search.js"
import { runDetail, type DetailOpts } from "./commands/detail.js"

interface Flags {
  _: string[]
  [k: string]: string | boolean | string[]
}

function parseFlags(argv: string[]): Flags {
  const flags: Flags = { _: [] }
  const alias: Record<string, string> = { q: "query", l: "city", n: "limit" }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith("--") || a.startsWith("-")) {
      const key = alias[a.replace(/^-+/, "")] ?? a.replace(/^-+/, "")
      const next = argv[i + 1]
      if (next === undefined || next.startsWith("-")) {
        flags[key] = true
      } else {
        flags[key] = next
        i++
      }
    } else {
      ;(flags._ as string[]).push(a)
    }
  }
  return flags
}

const HELP = `topdev-cli — search IT jobs on TopDev.vn (Vietnam)

USAGE
  bun run src/cli.ts search --query "<keywords>" [flags]
  bun run src/cli.ts detail <job-url> [--format json|plain]

SEARCH FLAGS
  --query, -q <text>      Keywords (title, skill, role). REQUIRED.
  --city, -l <text>       City name — appended to the keyword search
                          (TopDev region ids are not mapped; see url-reference.md).
  --jobage <days>         Only postings from the last N days (client-side).
  --page <n>              1-indexed page. Default 1.
  --limit, -n <n>         Cap results emitted (default 20).
  --format <fmt>          json (default) | table | plain.
  --endpoint <url>        Override the jobs API endpoint (or TOPDEV_ENDPOINT).
  --no-fallback           Fail instead of falling back to __NEXT_DATA__ parsing.

EXAMPLES
  bun run src/cli.ts search -q "ai engineer" -l "Ho Chi Minh" --format table
  bun run src/cli.ts search -q "computer vision" --jobage 14
  bun run src/cli.ts detail "https://topdev.vn/viec-lam/<slug>" --format plain

NOTES
  detail takes the job page URL from search results (the url field).
  Personal use only — unofficial endpoints; keep volume low.
`

async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  const flags = parseFlags(argv)
  const cmd = (flags._ as string[])[0]

  if (!cmd || flags.help || flags.h) {
    process.stdout.write(HELP)
    return cmd ? 0 : 1
  }

  const parseIntFlag = (name: string, raw: string | boolean | string[]): number | null => {
    const val = parseInt(raw as string, 10)
    if (isNaN(val)) {
      process.stderr.write(
        JSON.stringify({ error: `--${name} must be a number, got "${raw}"`, code: "BAD_ARG" }) + "\n",
      )
      return null
    }
    return val
  }

  if (cmd === "search") {
    const query = typeof flags.query === "string" ? flags.query : undefined
    if (!query) {
      process.stderr.write(
        JSON.stringify({ error: 'the --query/-q flag is required (e.g. -q "ai engineer")', code: "NO_QUERY" }) +
          "\n",
      )
      return 1
    }
    const fmt = (flags.format as string) || "json"

    let jobage = 9999
    if (flags.jobage !== undefined) {
      const v = parseIntFlag("jobage", flags.jobage)
      if (v === null) return 1
      jobage = v
    }
    let page = 1
    if (flags.page !== undefined) {
      const v = parseIntFlag("page", flags.page)
      if (v === null) return 1
      page = Math.max(1, v)
    }
    let limit: number | undefined
    if (flags.limit !== undefined) {
      const v = parseIntFlag("limit", flags.limit)
      if (v === null) return 1
      limit = v
    }

    const opts: SearchOpts = {
      query,
      city: typeof flags.city === "string" ? flags.city : undefined,
      jobage,
      page,
      limit,
      endpoint:
        (typeof flags.endpoint === "string" ? flags.endpoint : undefined) ?? process.env.TOPDEV_ENDPOINT,
      allowFallback: flags["no-fallback"] !== true,
      format: (["json", "table", "plain"].includes(fmt) ? fmt : "json") as SearchOpts["format"],
    }
    return runSearch(opts)
  }

  if (cmd === "detail") {
    const id = (flags._ as string[])[1]
    if (!id) {
      process.stderr.write(JSON.stringify({ error: "detail requires a <job-url>", code: "NO_ID" }) + "\n")
      return 1
    }
    const fmt = (flags.format as string) || "json"
    const opts: DetailOpts = { id, format: (fmt === "plain" ? "plain" : "json") as DetailOpts["format"] }
    return runDetail(opts)
  }

  process.stderr.write(JSON.stringify({ error: `Unknown command "${cmd}"`, code: "BAD_CMD" }) + "\n")
  return 1
}

main().then((code) => process.exit(code))
