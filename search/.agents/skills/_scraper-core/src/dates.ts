// One date pipeline for every portal. TopDev's original `dateFrom` was the only
// correct one; this generalizes it to also handle epoch seconds/milliseconds
// (fixes finding #4 — VietnamWorks fed epoch-ms into `slice(0,10)` and got
// garbage) and relative "N ago" strings, including the "30+ days ago" form that
// ITviec's parser silently dropped (fixes finding #3, first half).

/** Convert epoch seconds OR milliseconds to a yyyy-mm-dd (UTC) date. */
function epochToISO(n: number): string | null {
  if (!isFinite(n) || n <= 0) return null
  // Job postings live in ~2000–2100. In seconds that is <5e9; in milliseconds
  // it is >9e11. 1e11 sits cleanly between the two ranges, so anything at or
  // above it must already be milliseconds.
  const ms = n >= 1e11 ? n : n * 1000
  const d = new Date(ms)
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
}

/**
 * Normalize an absolute date value to canonical yyyy-mm-dd, or null.
 * Accepts: ISO strings (any precision), yyyy-mm-dd embedded in a longer string,
 * dd/mm/yyyy or dd-mm-yyyy, epoch seconds/milliseconds as a number OR a
 * pure-digit string, and anything `Date.parse` understands as a last resort.
 */
export function normalizeDate(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === "number") return epochToISO(raw)
  const s = String(raw).trim()
  if (!s) return null
  if (/^\d{9,}$/.test(s)) return epochToISO(Number(s)) // pure epoch (seconds or ms)
  const iso = s.match(/\d{4}-\d{2}-\d{2}/)
  if (iso) return iso[0]
  const vn = s.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/) // dd/mm/yyyy or dd-mm-yyyy
  if (vn) return `${vn[3]}-${vn[2].padStart(2, "0")}-${vn[1].padStart(2, "0")}`
  const t = Date.parse(s)
  if (!isNaN(t)) return new Date(t).toISOString().slice(0, 10)
  return null
}

function unitToDays(n: number, unit: string): number {
  switch (unit) {
    case "minute":
    case "hour":
      return 0
    case "day":
      return n
    case "week":
      return n * 7
    case "month":
      return n * 30
    case "year":
      return n * 365
    default:
      return 0
  }
}

/**
 * Convert a relative "N <unit> ago" string to an age in whole days
 * (sub-day ages collapse to 0). Handles the "30+ days ago" form (the trailing
 * "+" that broke ITviec's `agoToDays`), the "a/an <unit> ago" wording, and the
 * "today" / "yesterday" / "just now" specials. Returns null when nothing
 * date-like is found.
 */
export function relativeAgoToDays(ago: string | null): number | null {
  if (!ago) return null
  const s = ago.toLowerCase().trim()
  if (/\b(just now|moments? ago|today)\b/.test(s)) return 0
  if (/\byesterday\b/.test(s)) return 1
  const m = s.match(/(\d+)\s*\+?\s*(minute|hour|day|week|month|year)/)
  if (m) return unitToDays(parseInt(m[1], 10), m[2])
  const one = s.match(/\ban?\s+(minute|hour|day|week|month|year)/)
  if (one) return unitToDays(1, one[1])
  return null
}

/** ISO date (UTC) for a posting that is `days` days old. */
export function daysAgoToISO(days: number): string {
  const d = new Date(Date.now() - days * 86400_000)
  return d.toISOString().slice(0, 10)
}
