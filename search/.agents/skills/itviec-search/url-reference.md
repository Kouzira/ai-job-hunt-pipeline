# ITviec — Endpoint & Parsing Reference

**Status:** search-page structure verified against live pages on 2026-07-09
(content-level). Raw-HTML anchors below follow the observed logged-out markup;
run the live smoke test (`bun test`) once on your machine and fix any anchor
that drifted — each anchor is isolated in `src/helpers.ts`.

## Search

| Thing | Value |
|---|---|
| URL (nationwide) | `https://itviec.com/it-jobs/<keyword-slug>` |
| URL (city) | `https://itviec.com/it-jobs/<keyword-slug>/<city-slug>` |
| Pagination | `?page=<n>&source=search_job` (1-indexed, ~20 cards/page) |
| Keyword slug | lowercase, diacritics stripped, spaces→`-`; `+` and `.` kept (`c++`, `.net`) |
| City slugs | `ho-chi-minh-hcm`, `ha-noi`, `da-nang`, `others`, other provinces slugified |
| Rendering | Server-rendered Rails/Turbo HTML — parseable with plain fetch, no JS |
| Auth | None for search/detail; **salary requires sign-in** (do not attempt) |

### Per-card parsing anchors (logged-out markup)

| Field | Anchor |
|---|---|
| Card identity | the one `/sign_in?job=<slug>&job_index=<n>` link per card ("Sign in to view salary") — `<slug>` is the job's detail-path segment |
| Card regions | per anchor: a **back region** (midpoint toward the previous anchor → anchor; title/company/Posted live here) and a **forward region** (anchor → next card's anchor; work model/location/skills live here). Single-occurrence fields search both regions closest-to-anchor, so template reshuffles degrade instead of breaking |
| Title | `<h3>…</h3>` closest to the anchor inside the window |
| Company | nearest `<a href="…/companies/<slug>…">` — links containing `company_spotlight`, `track_action`, or `Click+Branding` are sidebar/branding and are excluded |
| Posted | text `Posted … <N> (hours|days|weeks) ago` → `postedAgo` + derived ISO `date` |
| Work model | standalone `>At office<`, `>Hybrid<`, or `>Remote<` |
| Location | first known-province match within ~600 chars after the work-model marker (province list in `CITY_RE`) |
| Skills | anchors whose href contains `?click_source=Skill+tag` |

## Detail

| Thing | Value |
|---|---|
| URL | `https://itviec.com/it-jobs/<slug>` (the `/viec-lam-it/<slug>` VN-locale path serves the same posting) |
| Primary parse | `<script type="application/ld+json">` **JobPosting** (title, description, datePosted, hiringOrganization, jobLocation, employmentType) — ITviec embeds it for Google Jobs indexing |
| Fallback parse | `<h1>` + `<h2>` sections matching `Job description`, `Your skills and experience`, `Why you'll love working here` (and VN equivalents `Mô tả…`, `Yêu cầu…`, `Kỹ năng…`, `Tại sao…`) |

## If parsing breaks after a redesign

1. `curl -A "Mozilla/5.0" "https://itviec.com/it-jobs/ai-engineer/ho-chi-minh-hcm" > /tmp/itviec.html`
2. Check the anchors above against the new markup (`grep -o 'sign_in?job=[^"]*' /tmp/itviec.html | head`).
3. Fix the corresponding regex in `src/helpers.ts`; each field is independent.
4. Re-run `bun test` until the live smoke test passes.
