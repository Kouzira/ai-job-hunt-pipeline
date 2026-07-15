// One salary-range formatter for every portal. Replaces the four copies that
// each rendered one-sided ranges as garbage like "1000–0 VND" / "25–? triệu".
// (Fixes finding #6a.)

/**
 * Format a min/max salary range into a human string.
 *
 * A bound "counts" only if it is a finite number greater than zero — portal
 * APIs use 0 (and sometimes null) to mean "unset", so a one-sided range must
 * render as "From X" / "Up to Y" rather than pairing the real bound with a 0.
 *
 *   (25, 40, "triệu")   -> "25–40 triệu"
 *   (800, 1500, "USD")  -> "800–1500 USD"
 *   (1000, 0, "USD")    -> "From 1000 USD"
 *   (0, 1800, "USD")    -> "Up to 1800 USD"
 *   (0, 0, "")          -> null
 *
 * The dash is an en-dash (U+2013), matching the pre-refactor output that the
 * mapping tests assert on.
 */
export function formatSalaryRange(min: unknown, max: unknown, currency?: string | null): string | null {
  const cur = (currency ?? "").toString().trim()
  const nMin = typeof min === "number" && isFinite(min) ? min : null
  const nMax = typeof max === "number" && isFinite(max) ? max : null
  const hasMin = nMin !== null && nMin > 0
  const hasMax = nMax !== null && nMax > 0
  if (hasMin && hasMax) return `${nMin}–${nMax} ${cur}`.trim()
  if (hasMin) return `From ${nMin} ${cur}`.trim()
  if (hasMax) return `Up to ${nMax} ${cur}`.trim()
  return null
}
