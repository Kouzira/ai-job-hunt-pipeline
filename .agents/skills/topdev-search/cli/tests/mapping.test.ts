// Offline tests: defensive mapping, __NEXT_DATA__ deep scan, flag validation.
import { describe, expect, test } from "bun:test"
import {
  mapItem,
  extractApiItems,
  extractNextData,
  deepScanJobs,
  parseJobDetail,
} from "../src/helpers.js"
import { runCLI } from "./helpers.js"

describe("mapItem — defensive field handling", () => {
  test("localized title objects, nested company, comma skills, vn dates", () => {
    const c = mapItem({
      id: 99881,
      title: { vi: "Kỹ sư AI", en: "AI Engineer" },
      company: { display_name: "Robo JSC" },
      addresses: { sorting_address: "Hồ Chí Minh" },
      salary: { is_negotiable: true },
      skills_str: "Python, PyTorch, Docker",
      refreshed: "05/07/2026",
      detail_url: "https://topdev.vn/viec-lam/ai-engineer-99881",
    })
    expect(c!.title).toBe("Kỹ sư AI")
    expect(c!.company).toBe("Robo JSC")
    expect(c!.location).toBe("Hồ Chí Minh")
    expect(c!.salary).toBe("Thỏa thuận (negotiable)")
    expect(c!.skills).toEqual(["Python", "PyTorch", "Docker"])
    expect(c!.date).toBe("2026-07-05")
    expect(c!.url).toBe("https://topdev.vn/viec-lam/ai-engineer-99881")
  })

  test("min/max salary object and slug-derived url", () => {
    const c = mapItem({
      slug: "cv-engineer-777",
      title: "CV Engineer",
      company_str: "Optics Ltd",
      salary: { min: 25, max: 40, currency: "triệu" },
      published: "2026-06-30T08:00:00+07:00",
    })
    expect(c!.salary).toBe("25–40 triệu")
    expect(c!.url).toBe("https://topdev.vn/viec-lam/cv-engineer-777")
    expect(c!.date).toBe("2026-06-30")
  })

  test("items without a title are dropped", () => {
    expect(mapItem({ company: { name: "x" } })).toBeNull()
  })
})

describe("extractApiItems", () => {
  test("tolerates flat and nested shapes; rejects garbage", () => {
    const item = { title: "t", company: {} }
    expect(extractApiItems({ data: [item] })?.length).toBe(1)
    expect(extractApiItems({ data: { data: [item] } })?.length).toBe(1)
    expect(extractApiItems({ meta: {} })).toBeNull()
  })
})

describe("__NEXT_DATA__ fallback", () => {
  const page = `<html><script id="__NEXT_DATA__" type="application/json">
  {"props":{"pageProps":{"initialState":{"search":{"jobs":{"data":[
    {"title":"AI Engineer","company":{"display_name":"Robo JSC"},"detail_url":"https://topdev.vn/viec-lam/x-1"},
    {"title":"ML Engineer","company":{"display_name":"Data Co"},"detail_url":"https://topdev.vn/viec-lam/y-2"}
  ],"decoys":[1,2,3]}}}}},"page":"/viec-lam-it"}</script></html>`

  test("deep scan finds the buried job array without a hard-coded path", () => {
    const nextData = extractNextData(page)
    expect(nextData).not.toBeNull()
    const jobs = deepScanJobs(nextData)
    expect(jobs?.length).toBe(2)
    const c = mapItem(jobs![0])
    expect(c!.title).toBe("AI Engineer")
    expect(c!.company).toBe("Robo JSC")
  })

  test("pages without the blob or job arrays return null", () => {
    expect(extractNextData("<html>no blob</html>")).toBeNull()
    expect(deepScanJobs({ props: { a: [1, 2, 3] } })).toBeNull()
  })
})

describe("detail parsing (JSON-LD)", () => {
  const LD_PAGE = `<script type="application/ld+json">{"@type":"JobPosting",
  "title":"AI Engineer","description":"<p>Agents.</p>","datePosted":"2026-07-03",
  "hiringOrganization":{"name":"Robo JSC"},
  "jobLocation":{"address":{"addressLocality":"Ho Chi Minh"}}}</script>`
  test("maps the posting", () => {
    const d = parseJobDetail(LD_PAGE, "https://topdev.vn/viec-lam/x-1")
    expect(d!.title).toBe("AI Engineer")
    expect(d!.company).toBe("Robo JSC")
    expect(d!.description).toContain("Agents.")
  })
})

describe("CLI flag validation (offline)", () => {
  test("search without --query exits 1", async () => {
    const r = await runCLI(["search"])
    expect(r.exitCode).toBe(1)
    expect(JSON.parse(r.stderr).code).toBe("NO_QUERY")
  })
  test("detail with a bare id exits 1 asking for a URL", async () => {
    const r = await runCLI(["detail", "99881"])
    expect(r.exitCode).toBe(1)
    expect(JSON.parse(r.stderr).code).toBe("NEED_URL")
  })
})
