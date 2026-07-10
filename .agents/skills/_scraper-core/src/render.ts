// Output rendering shared by every portal CLI. Columns are portal-supplied so
// each keeps its own table shape; JSON/plain envelopes are identical.

export interface Column<T> {
  header: string
  /** Fixed column width; 0 means "last column" (no truncation/padding). */
  width: number
  get(row: T): string
}

function cell(val: string, width: number): string {
  return width > 0 ? val.slice(0, width).padEnd(width) : val
}

export function renderTable<T>(rows: T[], columns: Column<T>[]): string {
  if (rows.length === 0) return "No results."
  const header = columns.map((c) => cell(c.header, c.width)).join(" ")
  const body = rows.map((r) => columns.map((c) => cell(c.get(r), c.width)).join(" "))
  return [header, "-".repeat(header.length), ...body].join("\n")
}

export interface JsonMeta {
  count: number
  page: number
  note?: string
}

export function renderJson<T>(results: T[], meta: JsonMeta): string {
  const { note, ...rest } = meta
  return JSON.stringify({ meta: { ...rest, ...(note ? { note } : {}) }, results }, null, 2)
}
