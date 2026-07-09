// Live smoke tests against itviec.com — the mandatory /add-portal Step 4.
// Skipped when OFFLINE=1 (e.g. sandboxed environments without VN portal access).
import { describe, expect, test } from "bun:test"
import { runCLI, parseJSON } from "./helpers.js"

const offline = !!process.env.OFFLINE

interface SearchOut {
  meta: { count: number }
  results: { id: string | null; title: string | null; url: string | null }[]
}

describe("itviec live", () => {
  test.skipIf(offline)("search returns real results with populated fields", async () => {
    const r = await runCLI(["search", "-q", "ai engineer", "-l", "hcm", "--limit", "5"])
    const out = parseJSON<SearchOut>(r)
    expect(out.results.length).toBeGreaterThanOrEqual(1)
    for (const j of out.results) {
      expect(j.id).toBeTruthy()
      expect(j.title).toBeTruthy()
      expect(j.url).toContain("itviec.com")
    }
  }, 30000)

  test.skipIf(offline)("detail resolves a slug from search", async () => {
    const s = await runCLI(["search", "-q", "ai engineer", "--limit", "1"])
    const out = parseJSON<SearchOut>(s)
    expect(out.results.length).toBe(1)
    const d = await runCLI(["detail", out.results[0].id as string])
    const detail = parseJSON<{ title: string; description: string | null }>(d)
    expect(detail.title).toBeTruthy()
  }, 30000)
})
