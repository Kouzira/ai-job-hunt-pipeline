# TopDev — Endpoint & Parsing Reference

**Status: ⚠️ both data paths captured from the site's own behavior; verify
live once (`bun test`) before relying on them.** The CLI tries the API, then
the HTML fallback, and only then fails with `SCHEMA_MISMATCH`.

## Strategy 1 — jobs API

| Thing | Value |
|---|---|
| Endpoint | `GET https://api.topdev.vn/td/v2/jobs` (override: `--endpoint` / `TOPDEV_ENDPOINT`) |
| Params | `fields[job]=id,title,slug,salary,company,skills_str,addresses,job_types_str,job_levels_str,published,refreshed,detail_url` · `locale=vi_VN` · `ordering=jobs_new` · `page_size=<n>` · `page=<n>` · `keyword=<q>` |
| Results | array under `data` (mapper also tolerates `jobs`/`results`/`items`, flat or nested one level) |

## Strategy 2 — `__NEXT_DATA__` fallback

| Thing | Value |
|---|---|
| Page | `GET https://topdev.vn/viec-lam-it?keyword=<q>[&page=<n>]` |
| Blob | `<script id="__NEXT_DATA__" type="application/json">…</script>` |
| Extraction | deep-scan the whole JSON tree for the longest array whose elements have a title-ish key (`title`/`job_title`/`jobTitle`) **and** a company-ish key (`company`/`company_str`/`company_name`) — no hard-coded path |

### Item fields the mapper reads (first match wins; values may be strings or localized `{vi,en}` objects)

| Card field | Candidate keys |
|---|---|
| `title` | `title`, `job_title`, `jobTitle`, `name` |
| `id` | `id`, `job_id`, `slug` |
| `url` | `detail_url`, `url`, `link`, `job_url`, else `topdev.vn/viec-lam/<slug>` |
| `company` | nested `company.{display_name,name}`, else `company_str`, `company_name` |
| `location` | `addresses`/`address`/`locations` — string, `{sorting_address,…}`, or arrays |
| `salary` | `salary` (string or `{value,text,min,max,currency,is_negotiable}`), `salary_str` |
| `skills` | `skills_str` (comma string), `skills`, `extra_skills` (arrays) |
| `date` | `refreshed`, `published`, `posted_at`, … — ISO `yyyy-mm-dd` or `dd/mm/yyyy` both handled |

## Detail

Fetch the job page URL from search results and parse
`<script type="application/ld+json">` **JobPosting**.

## Re-discovering the endpoints (5 minutes)

1. Open `https://topdev.vn/viec-lam-it?keyword=ai%20engineer`.
2. DevTools → Network → `Fetch/XHR` → find the request returning the job list;
   copy its URL → `--endpoint` / `TOPDEV_ENDPOINT`. Update param names in
   `buildApiUrl()` if renamed.
3. If the API is gone entirely, check the page source still contains
   `__NEXT_DATA__` — the fallback needs nothing else.
4. Re-run `bun test` until the live smoke test passes.
