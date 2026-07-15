# VietnamWorks — Endpoint & Parsing Reference

**Status: ⚠️ endpoint captured from the site's own network traffic; verify
live once (`bun test`) before relying on it.** The CLI fails with
`SCHEMA_MISMATCH` rather than emitting garbage if the schema drifted.

## Search endpoint

| Thing | Value |
|---|---|
| Endpoint | `POST https://ms.vietnamworks.com/job-search/v1.0/search` (override: `--endpoint` / `VNW_ENDPOINT`) |
| Headers | `Content-Type: application/json`, browser `User-Agent`, `Origin: https://www.vietnamworks.com`, `Referer: https://www.vietnamworks.com/` |
| Body | `{ userId: 0, query, filter, ranges: [], order: [], hitsPerPage, page (0-indexed), retrieveFields: [...] }` |
| City filter | `filter: [{ field: "workingLocationIds", value: "[<id>]" }]` — best-known ids: HCMC `29`, Ha Noi `24`, Da Nang `15` (verify below) |
| Results | array under `data` (mapper also tolerates `hits`/`results`/`items`, flat or nested one level) |

### Item fields the mapper reads (first match wins)

| Card field | Candidate keys |
|---|---|
| `title` | `jobTitle`, `title`, `name` |
| `id` | `jobId`, `id` |
| `url` | `jobUrl`, `url`, `link` (path-relative values are prefixed with the site origin) |
| `company` | `companyName`, `company` |
| `location` | `workingLocations` / `locations` items — strings or `{cityName, cityNameVI, address, name}` |
| `salary` | `prettySalary`, `salary`, `salaryText`, else `salaryMin`–`salaryMax` + `salaryCurrency` |
| `date` | `approvedOn`, `onlineOn`, `publishedDate`, `createdOn` (first 10 chars) |

## Detail

Fetch the job page URL from search results and parse
`<script type="application/ld+json">` **JobPosting** (VietnamWorks embeds it
for Google Jobs indexing): title, description, datePosted, hiringOrganization,
jobLocation, employmentType, skills, baseSalary.

## Re-discovering the endpoint (5 minutes)

1. Open `https://www.vietnamworks.com` → search for "ai engineer".
2. DevTools → Network → filter `Fetch/XHR` → look for a request whose response
   contains the job list (search the response for a job title you can see).
3. Copy the request URL → pass as `--endpoint` (or set `VNW_ENDPOINT`).
4. Compare its JSON body with `buildSearchBody()` in `src/helpers.ts`; update
   field names there if renamed.
5. To fix city ids: apply the HCMC location filter in the UI and read the
   `filter` array the site sends; update `cityToLocationId()`.
6. Re-run `bun test` until the live smoke test passes.
