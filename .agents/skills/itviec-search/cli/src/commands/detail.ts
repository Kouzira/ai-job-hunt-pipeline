import { BASE_URL, htmlFetch, normalizeJobId, parseJobDetail, writeError } from "../helpers.js"

export interface DetailOpts {
  id: string
  format: "json" | "plain"
}

export async function runDetail(opts: DetailOpts): Promise<number> {
  try {
    const slug = normalizeJobId(opts.id)
    const html = await htmlFetch(`${BASE_URL}/it-jobs/${slug}`)
    if (!html) {
      writeError(`Job not found: ${slug}`, "NOT_FOUND")
      return 1
    }
    const detail = parseJobDetail(html, slug)

    if (opts.format === "plain") {
      const lines = [
        detail.title,
        `${detail.company || "—"} · ${detail.location || "—"} · ${detail.employmentType || "—"}`,
        `posted: ${detail.date || "—"} · salary: ${detail.salary || "hidden (sign-in required)"}`,
        `skills: ${detail.skills.join(", ") || "—"}`,
        detail.url,
        "",
        detail.description || "(no description parsed — see url-reference.md)",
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
