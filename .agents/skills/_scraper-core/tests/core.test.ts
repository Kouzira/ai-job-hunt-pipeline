// Unit tests for the shared core primitives. Each `describe` block pins one of
// the code-review findings the redesign set out to fix.
import { describe, expect, test } from "bun:test"
import {
  normalizeDate,
  relativeAgoToDays,
  daysAgoToISO,
  formatSalaryRange,
  deepScan,
  safeDecodeURIComponent,
  decodeHtmlEntities,
  stripDiacritics,
  parseFlags,
  intFlag,
  filterByAge,
  extractJsonLdJobPosting,
  ldLocationToString,
  backoffFetch,
  type JobRecord,
} from "../src/index.js"

// --- #4: one date normalizer for ISO / epoch-s / epoch-ms / dd-mm-yyyy -------
describe("normalizeDate (#4)", () => {
  test("ISO strings (with and without time/zone) → yyyy-mm-dd", () => {
    expect(normalizeDate("2026-07-05")).toBe("2026-07-05")
    expect(normalizeDate("2026-07-05T09:00:00Z")).toBe("2026-07-05")
    expect(normalizeDate("2026-06-30T08:00:00+07:00")).toBe("2026-06-30")
  })
  test("dd/mm/yyyy and dd-mm-yyyy → yyyy-mm-dd", () => {
    expect(normalizeDate("05/07/2026")).toBe("2026-07-05")
    expect(normalizeDate("30-06-2026")).toBe("2026-06-30")
  })
  test("epoch milliseconds — number and pure-digit string (the VNW bug)", () => {
    // 1751706000000 = 2025-07-05T09:00:00Z
    expect(normalizeDate(1751706000000)).toBe("2025-07-05")
    expect(normalizeDate("1751706000000")).toBe("2025-07-05")
  })
  test("epoch seconds are distinguished from milliseconds", () => {
    // 1751706000 s == 1751706000000 ms == 2025-07-05
    expect(normalizeDate(1751706000)).toBe("2025-07-05")
  })
  test("null / empty / unparseable → null", () => {
    expect(normalizeDate(null)).toBeNull()
    expect(normalizeDate(undefined)).toBeNull()
    expect(normalizeDate("")).toBeNull()
    expect(normalizeDate("negotiable")).toBeNull()
  })
})

// --- #3 (first half): relative ages incl. "30+ days ago" ---------------------
describe("relativeAgoToDays (#3)", () => {
  test("preserves the original ITviec semantics", () => {
    expect(relativeAgoToDays("18 hours ago")).toBe(0)
    expect(relativeAgoToDays("2 days ago")).toBe(2)
    expect(relativeAgoToDays("3 weeks ago")).toBe(21)
    expect(relativeAgoToDays(null)).toBeNull()
  })
  test('"30+ days ago" is parsed (previously dropped as null)', () => {
    expect(relativeAgoToDays("30+ days ago")).toBe(30)
    expect(relativeAgoToDays("Posted 30+ days ago")).toBe(30)
  })
  test("word forms and specials", () => {
    expect(relativeAgoToDays("a day ago")).toBe(1)
    expect(relativeAgoToDays("an hour ago")).toBe(0)
    expect(relativeAgoToDays("today")).toBe(0)
    expect(relativeAgoToDays("yesterday")).toBe(1)
    expect(relativeAgoToDays("2 months ago")).toBe(60)
  })
  test("daysAgoToISO returns a yyyy-mm-dd string", () => {
    expect(daysAgoToISO(0)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(daysAgoToISO(30)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

// --- #6a: one-sided salary ranges no longer render as "X–0" / "X–?" ----------
describe("formatSalaryRange (#6a)", () => {
  test("two-sided ranges keep the en-dash format the mapping tests assert", () => {
    expect(formatSalaryRange(25, 40, "triệu")).toBe("25–40 triệu")
    expect(formatSalaryRange(800, 1500, "USD")).toBe("800–1500 USD")
    expect(formatSalaryRange(1000, 1800, "USD")).toBe("1000–1800 USD")
  })
  test("one-sided ranges render From/Up to instead of pairing with a 0", () => {
    expect(formatSalaryRange(1000, 0, "USD")).toBe("From 1000 USD")
    expect(formatSalaryRange(1000, null, "USD")).toBe("From 1000 USD")
    expect(formatSalaryRange(0, 1800, "USD")).toBe("Up to 1800 USD")
  })
  test("no usable bound → null; currency is trimmed", () => {
    expect(formatSalaryRange(0, 0, "USD")).toBeNull()
    expect(formatSalaryRange(null, undefined, "")).toBeNull()
    expect(formatSalaryRange(25, 40, "")).toBe("25–40")
  })
})

// --- M4: deepScan (index cursor + loop push, no O(n²)/spread RangeError) ------
describe("deepScan (M4)", () => {
  const looksLikeJob = (v: unknown): boolean =>
    typeof v === "object" && v !== null && "title" in (v as object) && "company" in (v as object)

  test("finds a job array buried at an arbitrary path", () => {
    const tree = {
      props: { pageProps: { state: { jobs: { data: [
        { title: "AI Engineer", company: "Robo" },
        { title: "ML Engineer", company: "Data Co" },
      ], decoys: [1, 2, 3] } } } },
    }
    expect(deepScan(tree, looksLikeJob)?.length).toBe(2)
  })
  test("rejects arrays that are not job-like", () => {
    expect(deepScan({ props: { a: [1, 2, 3] } }, looksLikeJob)).toBeNull()
  })
  test("survives a very large array without RangeError (spread-free push)", () => {
    const big = Array.from({ length: 200_000 }, (_, i) => i)
    expect(() => deepScan({ big }, looksLikeJob)).not.toThrow()
  })
})

// --- #5: safeDecodeURIComponent never throws on a malformed slug --------------
describe("safeDecodeURIComponent (#5)", () => {
  test("decodes valid sequences", () => {
    expect(safeDecodeURIComponent("c%2B%2B")).toBe("c++")
  })
  test("returns the raw input on a malformed % sequence instead of throwing", () => {
    expect(() => safeDecodeURIComponent("bad-%E0%A4-slug")).not.toThrow()
    expect(safeDecodeURIComponent("bad-%zz-slug")).toBe("bad-%zz-slug")
  })
})

describe("text helpers", () => {
  test("decodeHtmlEntities handles named, decimal, and hex refs", () => {
    expect(decodeHtmlEntities("A&amp;B &#233; &#x1F600;")).toBe("A&B é 😀")
  })
  test("stripDiacritics folds Vietnamese to ASCII", () => {
    expect(stripDiacritics("Đà Nẵng")).toBe("Da Nang")
    expect(stripDiacritics("Hồ Chí Minh")).toBe("Ho Chi Minh")
  })
})

// --- #6b: neg-aware flag parsing + parseInt-based intFlag --------------------
describe("parseFlags + intFlag (#6b)", () => {
  test("a negative number is consumed as a value, not treated as boolean true", () => {
    expect(parseFlags(["--jobage", "-1"]).jobage).toBe("-1")
    expect(parseFlags(["--jobage", "7.5"]).jobage).toBe("7.5")
  })
  test("a bare flag followed by another flag is boolean true", () => {
    const f = parseFlags(["--jobage", "--format", "table"])
    expect(f.jobage).toBe(true)
    expect(f.format).toBe("table")
  })
  test("aliases and positionals", () => {
    const f = parseFlags(["search", "-q", "ai engineer", "-n", "5"], { q: "query", n: "limit" })
    expect(f._).toEqual(["search"])
    expect(f.query).toBe("ai engineer")
    expect(f.limit).toBe("5")
  })
  test("intFlag: parseInt semantics, 0 valid, NaN → null", () => {
    expect(intFlag("jobage", "7")).toBe(7)
    expect(intFlag("jobage", "7.5")).toBe(7)
    expect(intFlag("jobage", "0")).toBe(0)
    expect(intFlag("jobage", "foo")).toBeNull()
    expect(intFlag("jobage", true)).toBeNull()
  })
})

// --- #3 (second half): filterByAge drops null-date cards when filtering -------
describe("filterByAge (#3)", () => {
  const card = (date: string | null): JobRecord => ({
    id: "1", title: "t", company: null, companyUrl: null, location: null, salary: null,
    workModel: null, skills: [], date, postedAgo: null, url: "u", source: "test",
  })
  const today = daysAgoToISO(0)
  const old = daysAgoToISO(60)

  test("jobage 9999 (all) keeps everything, including null dates", () => {
    expect(filterByAge([card(today), card(null), card(old)], 9999, false).length).toBe(3)
  })
  test("an active filter drops both stale AND null-date cards", () => {
    const kept = filterByAge([card(today), card(null), card(old)], 14, false)
    expect(kept.length).toBe(1)
    expect(kept[0].date).toBe(today)
  })
  test("server-side age filtering (LinkedIn) short-circuits, keeping nulls", () => {
    expect(filterByAge([card(null), card(old)], 7, true).length).toBe(2)
  })
})

describe("extractJsonLdJobPosting", () => {
  const page = `<script type="application/ld+json">{"@graph":[{"@type":"WebSite"},
  {"@type":"JobPosting","title":"CV Engineer",
   "jobLocation":[{"address":{"addressLocality":"Ho Chi Minh"}}]}]}</script>`
  test("finds the JobPosting node inside @graph", () => {
    const ld = extractJsonLdJobPosting(page)
    expect(ld?.title).toBe("CV Engineer")
    expect(ldLocationToString(ld?.jobLocation)).toBe("Ho Chi Minh")
  })
  test("returns null when there is no JobPosting", () => {
    expect(extractJsonLdJobPosting("<html>nothing</html>")).toBeNull()
  })
})

// --- #2: backoffFetch retries THROWN transport errors, not just 429/5xx ------
describe("backoffFetch (#2)", () => {
  test("a thrown fetch error is retried, then succeeds", async () => {
    const original = globalThis.fetch
    let calls = 0
    globalThis.fetch = (async () => {
      calls++
      if (calls < 3) throw new TypeError("Unable to connect") // DNS/ECONNRESET-style throw
      return new Response("ok", { status: 200 })
    }) as unknown as typeof fetch
    try {
      const res = await backoffFetch("https://example.test", {}, { maxRetries: 5, baseDelay: 1 })
      expect(res.status).toBe(200)
      expect(calls).toBe(3)
    } finally {
      globalThis.fetch = original
    }
  })
  test("re-throws after exhausting retries", async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async () => {
      throw new TypeError("Unable to connect")
    }) as unknown as typeof fetch
    try {
      await expect(
        backoffFetch("https://example.test", {}, { maxRetries: 2, baseDelay: 1 }),
      ).rejects.toThrow("Unable to connect")
    } finally {
      globalThis.fetch = original
    }
  })
})
