import { SITE_URL, htmlFetch, parseJobDetail, writeError } from "../helpers.js"

export interface DetailOpts {
  id: string
  format: "json" | "plain"
}

export async function runDetail(opts: DetailOpts): Promise<number> {
  try {
    let url = opts.id.trim()
    if (!/^https?:\/\//.test(url)) {
      if (url.startsWith("/")) {
        url = SITE_URL + url
      } else {
        writeError(
          "detail expects the job page URL from search results (the url field) — bare ids cannot be resolved reliably.",
          "NEED_URL",
        )
        return 1
      }
    }
    const html = await htmlFetch(url)
    if (!html) {
      writeError(`Job page not found: ${url}`, "NOT_FOUND")
      return 1
    }
    const detail = parseJobDetail(html, url)
    if (!detail) {
      writeError(
        "No JSON-LD JobPosting found on the page — the markup may have changed; see url-reference.md.",
        "SCHEMA_MISMATCH",
      )
      return 1
    }

    if (opts.format === "plain") {
      const lines = [
        detail.title,
        `${detail.company || "—"} · ${detail.location || "—"} · ${detail.employmentType || "—"}`,
        `posted: ${detail.date || "—"} · salary: ${detail.salary || "—"}`,
        `skills: ${detail.skills.join(", ") || "—"}`,
        detail.url,
        "",
        detail.description || "(no description in JSON-LD)",
      ]
      process.stdout.write(lines.join("\n") + "\n")
    } else {
      process.stdout.write(JSON.stringify(detail, null, 2) + "\n")
    }
    return 0
  } catch (e) {
    writeError(e instanceof Error ? e.message : String(e), "DETAIL_FAILED")
    return 1
  }
}
