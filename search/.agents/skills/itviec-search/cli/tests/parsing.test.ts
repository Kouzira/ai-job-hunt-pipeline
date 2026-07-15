// Offline tests: synthetic fixture reflecting the observed logged-out markup.
// These prove the windowed parsing mechanics; the live smoke test in
// live.test.ts is what validates the anchors against the real site.
import { describe, expect, test } from "bun:test"
import {
  parseJobCards,
  keywordSlug,
  citySlug,
  agoToDays,
  extractJsonLdJobPosting,
  parseJobDetail,
} from "../src/helpers.js"
import { runCLI } from "./helpers.js"

const FIXTURE = `
<html><body>
<h2>261 ai engineer jobs in Ho Chi Minh</h2>
<div class="card">
  <h3 class="title"><a>Senior AI Engineer (Python)</a></h3>
  <a href="https://itviec.com/companies/acme-corp?lab_feature=preview_jd_page">ACME Corp</a>
  <span>Posted</span> <span>2 days ago</span>
  <a href="/sign_in?job=senior-ai-engineer-python-acme-1234&amp;job_index=0">Sign in to view salary</a>
  <span>At office</span> <span>Ho Chi Minh</span>
  <a href="/it-jobs/python?click_source=Skill+tag">Python</a>
  <a href="/it-jobs/llm?click_source=Skill+tag">LLM</a>
</div>
<div class="card">
  <a href="/sign_in?job=computer-vision-engineer-beta-5678&amp;job_index=1">Sign in to view salary</a>
  <a href="https://itviec.com/companies/spotlight-co?lab_feature=company_spotlight">Spotlight Co</a>
  <h3 class="title">Computer Vision Engineer</h3>
  <a href="https://itviec.com/companies/beta-labs?lab_feature=preview_jd_page">Beta Labs</a>
  <span>Posted</span> <span>18 hours ago</span>
  <span>Hybrid</span> <span>Ha Noi - Ho Chi Minh</span>
</div>
</body></html>`

describe("parseJobCards", () => {
  const cards = parseJobCards(FIXTURE)

  test("finds both cards and keys them by slug", () => {
    expect(cards.length).toBe(2)
    expect(cards[0].id).toBe("senior-ai-engineer-python-acme-1234")
    expect(cards[1].id).toBe("computer-vision-engineer-beta-5678")
  })

  test("titles resolve whether they render before or after the anchor", () => {
    expect(cards[0].title).toBe("Senior AI Engineer (Python)")
    expect(cards[1].title).toBe("Computer Vision Engineer")
  })

  test("company parsing excludes spotlight/branding links", () => {
    expect(cards[0].company).toBe("ACME Corp")
    expect(cards[1].company).toBe("Beta Labs")
  })

  test("posted date, work model, multi-city location, skills", () => {
    expect(cards[0].postedAgo).toBe("2 days ago")
    expect(cards[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(cards[0].workModel).toBe("At office")
    expect(cards[0].location).toBe("Ho Chi Minh")
    expect(cards[0].skills).toEqual(["Python", "LLM"])
    expect(cards[1].workModel).toBe("Hybrid")
    expect(cards[1].location).toBe("Ha Noi - Ho Chi Minh")
  })

  test("card urls point at the detail path", () => {
    expect(cards[0].url).toBe("https://itviec.com/it-jobs/senior-ai-engineer-python-acme-1234")
  })

  test("empty page yields no cards, not a crash", () => {
    expect(parseJobCards("<html><body>nothing here</body></html>")).toEqual([])
  })

  test("a malformed %-escape in a slug anchor does not abort parsing (#5)", () => {
    const broken = `<html><body>
    <div class="card">
      <h3 class="title">Broken Slug Job</h3>
      <a href="/sign_in?job=bad-%zz-engineer-9999&amp;job_index=0">Sign in to view salary</a>
      <span>At office</span> <span>Ho Chi Minh</span>
    </div></body></html>`
    expect(() => parseJobCards(broken)).not.toThrow()
    const cards = parseJobCards(broken)
    expect(cards.length).toBe(1)
    expect(cards[0].id).toBe("bad-%zz-engineer-9999") // raw slug kept, not decoded
  })
})

describe("slug helpers", () => {
  test("keywordSlug", () => {
    expect(keywordSlug("AI Engineer")).toBe("ai-engineer")
    expect(keywordSlug("C++")).toBe("c++")
    expect(keywordSlug("Trí tuệ nhân tạo")).toBe("tri-tue-nhan-tao")
  })
  test("citySlug", () => {
    expect(citySlug("Hồ Chí Minh")).toBe("ho-chi-minh-hcm")
    expect(citySlug("hcm")).toBe("ho-chi-minh-hcm")
    expect(citySlug("Saigon")).toBe("ho-chi-minh-hcm")
    expect(citySlug("Hà Nội")).toBe("ha-noi")
    expect(citySlug("Đà Nẵng")).toBe("da-nang")
    expect(citySlug("Can Tho")).toBe("can-tho")
    expect(citySlug(undefined)).toBeNull()
  })
  test("agoToDays", () => {
    expect(agoToDays("18 hours ago")).toBe(0)
    expect(agoToDays("2 days ago")).toBe(2)
    expect(agoToDays("3 weeks ago")).toBe(21)
    expect(agoToDays(null)).toBeNull()
  })
})

describe("detail parsing (JSON-LD)", () => {
  const LD_PAGE = `<html><head><script type="application/ld+json">
  {"@context":"https://schema.org","@type":"JobPosting","title":"AI Engineer",
   "description":"<p>Build RAG systems.</p><ul><li>Python</li></ul>",
   "datePosted":"2026-07-01T00:00:00+07:00",
   "employmentType":"FULL_TIME",
   "hiringOrganization":{"@type":"Organization","name":"ACME Corp"},
   "jobLocation":{"@type":"Place","address":{"@type":"PostalAddress","addressLocality":"Ho Chi Minh"}}}
  </script></head><body><h1>ignored</h1></body></html>`

  test("extracts the JobPosting node", () => {
    const ld = extractJsonLdJobPosting(LD_PAGE)
    expect(ld?.title).toBe("AI Engineer")
  })

  test("maps to detail shape with block-cleaned description", () => {
    const d = parseJobDetail(LD_PAGE, "ai-engineer-acme-1234")
    expect(d.title).toBe("AI Engineer")
    expect(d.company).toBe("ACME Corp")
    expect(d.location).toBe("Ho Chi Minh")
    expect(d.date).toBe("2026-07-01")
    expect(d.employmentType).toBe("FULL_TIME")
    expect(d.salary).toBeNull() // ITviec hides salary — never fabricated
    expect(d.description).toContain("Build RAG systems.")
    expect(d.description).toContain("- Python")
  })
})

describe("CLI flag validation (offline)", () => {
  test("search without --query exits 1 with JSON error on stderr", async () => {
    const r = await runCLI(["search"])
    expect(r.exitCode).toBe(1)
    expect(JSON.parse(r.stderr).code).toBe("NO_QUERY")
  })
  test("detail without id exits 1 with JSON error on stderr", async () => {
    const r = await runCLI(["detail"])
    expect(r.exitCode).toBe(1)
    expect(JSON.parse(r.stderr).code).toBe("NO_ID")
  })
  test("bad --jobage exits 1", async () => {
    const r = await runCLI(["search", "-q", "ai", "--jobage", "soon"])
    expect(r.exitCode).toBe(1)
    expect(JSON.parse(r.stderr).code).toBe("BAD_ARG")
  })
})
