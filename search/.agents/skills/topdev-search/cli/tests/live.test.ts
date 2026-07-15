// Live smoke tests against TopDev — mandatory before relying on this skill.
// Skipped when OFFLINE=1.
import { describe, expect, test } from "bun:test"
import { runCLI, parseJSON } from "./helpers.js"

const offline = !!process.env.OFFLINE

interface SearchOut {
  meta: { count: number; note?: string }
  results: { title: string; url: string }[]
}

describe("topdev live", () => {
  test.skipIf(offline)("search returns real results via API or fallback", async () => {
    const r = await runCLI(["search", "-q", "ai engineer", "--limit", "5"])
    const out = parseJSON<SearchOut>(r)
    expect(out.results.length).toBeGreaterThanOrEqual(1)
    for (const j of out.results) {
      expect(j.title).toBeTruthy()
      expect(j.url).toContain("topdev.vn")
    }
  }, 30000)
})
