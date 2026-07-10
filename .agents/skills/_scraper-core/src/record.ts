// Canonical cross-portal record shapes. Every adapter's `toCard` returns a
// JobRecord (filling unsupported fields with null), so the runner, renderers,
// and age filter are portal-agnostic. Adding a field here is non-breaking:
// existing tests assert individual fields, never a whole-object `toEqual`.

export interface JobRecord {
  id: string
  title: string
  company: string | null
  companyUrl: string | null
  location: string | null
  salary: string | null
  workModel: string | null
  skills: string[]
  /** CANONICAL yyyy-mm-dd, or null when the posting carried no parseable date. */
  date: string | null
  /** Raw relative string ("2 days ago") when the portal only gives that. */
  postedAgo: string | null
  url: string
  /** Provenance: "topdev" | "itviec" | "vietnamworks" | "linkedin". */
  source: string
}

export interface JobDetailRecord extends JobRecord {
  employmentType: string | null
  description: string | null
}

export interface SearchOpts {
  /** Keyword query. Required by query-first portals (TopDev/ITviec/VNW). */
  query?: string
  /** Location string. Required by LinkedIn; appended to keywords by TopDev. */
  location?: string
  /** TopDev/ITviec city input (alias handling differs per portal). */
  city?: string
  /** Workplace type for portals that support it (LinkedIn). */
  remote?: string
  jobage: number
  page: number
  limit?: number
  endpoint?: string
  allowFallback: boolean
  format: "json" | "table" | "plain"
}

export interface DetailOpts {
  id: string
  format: "json" | "plain"
}
