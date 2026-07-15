// HTML/text utilities shared by every portal scraper. Regex-based, dependency
// free — the portal markup we parse is shallow and stable enough that a full
// DOM parser is unnecessary.

/**
 * Convert a Unicode code point to a string. Uses `fromCodePoint` (not
 * `fromCharCode`) so supplementary-plane code points (e.g. emoji, U+1F600)
 * decode correctly, and drops out-of-range values instead of throwing.
 */
export function numericEntity(cp: number): string {
  return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
}

/** Decode the HTML entities that appear in scraped job markup. */
export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    // Numeric character references: decimal (&#233;) and hexadecimal (&#xE9;).
    .replace(/&#(\d+);/g, (_, dec) => numericEntity(parseInt(dec, 10)))
    .replace(/&#[xX]([0-9a-fA-F]+);/g, (_, hex) => numericEntity(parseInt(hex, 16)))
    .replace(/&nbsp;/g, " ")
}

/** Strip all tags and collapse whitespace to single spaces. */
export function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
}

/** Strip tags + decode entities — for short single-line fields. */
export function clean(html: string): string {
  return decodeHtmlEntities(stripTags(html))
}

/** Strip tags but keep paragraph/line breaks as newlines — for long
 *  descriptions. `<li>` become "- " bullets. */
export function cleanBlock(html: string): string {
  const withBreaks = html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|li|ul|ol|div|h\d|tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
  return decodeHtmlEntities(withBreaks.replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** Unicode "Combining Diacritical Marks" block (U+0300–U+036F). Built from an
 *  ASCII escape string so the source stays free of literal combining chars. */
const COMBINING_MARKS = new RegExp("[\\u0300-\\u036f]", "g")

/** Strip Vietnamese diacritics for slug building ("Đà Nẵng" -> "Da Nang"). */
export function stripDiacritics(text: string): string {
  return text
    .normalize("NFD")
    .replace(COMBINING_MARKS, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
}

/**
 * decodeURIComponent that returns the raw input on a malformed `%` sequence
 * instead of throwing URIError. A single bad scraped slug must not abort the
 * whole per-card parse loop. (Fixes finding #5.)
 */
export function safeDecodeURIComponent(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
