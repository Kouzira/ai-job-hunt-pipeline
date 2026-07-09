// Offline tests: response mapping, schema tolerance, and flag validation.
import { describe, expect, test } from "bun:test"
import {
  buildSearchBody,
  cityToLocationId,
  extractItems,
  mapItem,
  extractJsonLdJobPosting,
  parseJobDetail,
} from "../src/helpers.js"
import { runCLI } from "./helpers.js"

describe("request building", () => {
  test("city filter included only when the id is known", () => {
    const withCity = buildSearchBody({ query: "ai", locationId: 29, hitsPerPage: 20, page: 0 })
    expect(withCity.filter).toEqual([{ field: "workingLocationIds", value: "[29]" }])
    const without = buildSearchBody({ query: "ai", locationId: null, hitsPerPage: 20, page: 0 })
    expect(without.filter).toEqual([])
  })
  test("cityToLocationId handles diacritics and aliases", () => {
    expect(cityToLocationId("Hồ Chí Minh")).toBe(29)
    expect(cityToLocationId("hcm")).toBe(29)
    expect(cityToLocationId("Hà Nội")).toBe(24)
    expect(cityToLocationId("Đà Nẵng")).toBe(15)
    expect(cityToLocationId("Hue")).toBeNull()
  })
})

describe("response mapping", () => {
  const item = {
    jobId: 1723456,
    jobTitle: "AI Engineer (LLM/RAG)",
    companyName: "FinTech Co",
    jobUrl: "/ai-engineer-llm-rag-1723456-jv",
    workingLocations: [{ cityName: "Ho Chi Minh" }, { cityName: "Ha Noi" }],
    prettySalary: "$1,200 - $2,000",
    approvedOn: "2026-07-05T09:00:00Z",
  }

  test("extractItems tolerates flat and one-level-nested shapes", () => {
    expect(extractItems({ data: [item] })?.length).toBe(1)
    expect(extractItems({ data: { hits: [item] } })?.length).toBe(1)
    expect(extractItems({ nothing: true })).toBeNull()
    expect(extractItems("garbage")).toBeNull()
  })

  test("mapItem produces the portal-contract card", () => {
    const c = mapItem(item)
    expect(c).not.toBeNull()
    expect(c!.id).toBe("1723456")
    expect(c!.title).toBe("AI Engineer (LLM/RAG)")
    expect(c!.company).toBe("FinTech Co")
    expect(c!.location).toBe("Ho Chi Minh - Ha Noi")
    expect(c!.salary).toBe("$1,200 - $2,000")
    expect(c!.date).toBe("2026-07-05")
    expect(c!.url).toBe("https://www.vietnamworks.com/ai-engineer-llm-rag-1723456-jv")
  })

  test("mapItem falls back to salaryMin/Max and tolerates missing fields", () => {
    const c = mapItem({ jobTitle: "CV Engineer", salaryMin: 800, salaryMax: 1500, salaryCurrency: "USD" })
    expect(c!.salary).toBe("800–1500 USD")
    expect(c!.company).toBeNull()
    expect(c!.location).toBeNull()
    expect(mapItem({ noTitle: true })).toBeNull()
  })
})

describe("detail parsing (JSON-LD with baseSalary)", () => {
  const LD_PAGE = `<script type="application/ld+json">{"@graph":[{"@type":"WebSite"},
  {"@type":"JobPosting","title":"Computer Vision Engineer","description":"<p>OCR pipelines.</p>",
   "datePosted":"2026-07-02","employmentType":["FULL_TIME"],
   "hiringOrganization":{"name":"Vision Co"},
   "jobLocation":[{"address":{"addressLocality":"Ho Chi Minh"}}],
   "skills":"Python, PyTorch",
   "baseSalary":{"currency":"USD","value":{"minValue":1000,"maxValue":1800}}}]}</script>`

  test("finds JobPosting inside @graph and maps salary + skills", () => {
    expect(extractJsonLdJobPosting(LD_PAGE)?.title).toBe("Computer Vision Engineer")
    const d = parseJobDetail(LD_PAGE, "https://www.vietnamworks.com/x")
    expect(d!.salary).toBe("1000–1800 USD")
    expect(d!.skills).toEqual(["Python", "PyTorch"])
    expect(d!.employmentType).toBe("FULL_TIME")
    expect(d!.description).toContain("OCR pipelines.")
  })
})

describe("CLI flag validation (offline)", () => {
  test("search without --query exits 1", async () => {
    const r = await runCLI(["search"])
    expect(r.exitCode).toBe(1)
    expect(JSON.parse(r.stderr).code).toBe("NO_QUERY")
  })
  test("detail with a bare id exits 1 asking for a URL", async () => {
    const r = await runCLI(["detail", "1723456"])
    expect(r.exitCode).toBe(1)
    expect(JSON.parse(r.stderr).code).toBe("NEED_URL")
  })
})
