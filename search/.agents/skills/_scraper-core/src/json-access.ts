// Defensive accessors for the loosely-typed JSON that portal endpoints return.
// Field names drift and values arrive as strings, numbers, or localized
// objects — these helpers pull a usable value out without ever throwing.

export type Dict = Record<string, unknown>

export function asDict(v: unknown): Dict | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Dict) : null
}

/**
 * Pull a display string out of a value that may be a string, a number, or a
 * localized object like { vi: "...", en: "..." } / { name: "..." }.
 */
export function deepString(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v.trim()
  if (typeof v === "number") return String(v)
  const d = asDict(v)
  if (d) {
    for (const k of ["vi", "en", "vi_VN", "en_US", "name", "display_name", "value", "text", "date", "label"]) {
      const s = d[k]
      if (typeof s === "string" && s.trim()) return s.trim()
      if (typeof s === "number") return String(s)
    }
  }
  return null
}

/** First key whose value yields a non-empty `deepString`. */
export function pick(d: Dict, keys: string[]): string | null {
  for (const k of keys) {
    if (k in d) {
      const s = deepString(d[k])
      if (s) return s
    }
  }
  return null
}

/** Like `pick`, but only accepts direct string/number values (no localized
 *  object unwrapping). Matches VietnamWorks' flat field shape. */
export function pickString(d: Dict, keys: string[]): string | null {
  for (const k of keys) {
    const v = d[k]
    if (typeof v === "string" && v.trim()) return v.trim()
    if (typeof v === "number") return String(v)
  }
  return null
}
