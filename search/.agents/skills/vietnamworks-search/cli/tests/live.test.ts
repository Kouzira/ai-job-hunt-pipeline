// Live smoke tests against the VietnamWorks endpoint — mandatory before
// relying on this skill. Skipped when OFFLINE=1.
import { describe, expect, test } from "bun:test"
import { runCLI, parseJSON } from "./helpers.js"

const offline = !!process.env.OFFLINE

interface SearchOut {
  meta: { count: number; note?: string }
  results: { id: string; title: string; url: string }[]
}

describe("vietnamworks live", () => {
  test.skipIf(offline)("search returns real results with populated fields", async () => {
    const r = await runCLI(["search", "-q", "ai engineer", "--limit", "5"])
    const out = parseJSON<SearchOut>(r)
    expect(out.results.length).toBeGreaterThanOrEqual(1)
    for (const j of out.results) {
      expect(j.title).toBeTruthy()
      expect(j.url).toContain("vietnamworks.com")
    }
  }, 30000)

  test.skipIf(offline)("detail parses JSON-LD from a job page", async () => {
    const s = await runCLI(["search", "-q", "ai engineer", "--limit", "1"])
    const out = parseJSON<SearchOut>(s)
    expect(out.results.length).toBe(1)
    const d = await runCLI(["detail", out.results[0].url])
    const detail = parseJSON<{ title: string }>(d)
    expect(detail.title).toBeTruthy()
  }, 30000)
})
