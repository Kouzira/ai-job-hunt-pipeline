// One HTTP layer for every portal, over a single retry loop.
//
// Fixes finding #2: the four copies retried only on HTTP 429/5xx. A *thrown*
// fetch error — DNS failure, ECONNRESET, TLS error, timeout — skipped the
// backoff entirely and hard-failed on the first blip. Here a thrown error is
// retried on the same exponential schedule as a 5xx, and only re-thrown after
// the last attempt.

const DEFAULT_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export interface BackoffOptions {
  maxRetries?: number
  /** Base delay in ms (doubled each retry, capped at 8s). Small values keep
   *  tests fast; production uses the 500ms default. */
  baseDelay?: number
}

/**
 * fetch with exponential backoff + jitter on both retryable HTTP statuses
 * (429, 5xx) AND thrown transport errors.
 */
export async function backoffFetch(
  url: string,
  init: RequestInit,
  options: BackoffOptions = {},
): Promise<Response> {
  const maxRetries = options.maxRetries ?? 6
  let delay = options.baseDelay ?? 500
  let lastErr: unknown
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let response: Response
    try {
      response = await fetch(url, init)
    } catch (e) {
      lastErr = e
      if (attempt === maxRetries) throw e instanceof Error ? e : new Error(String(e))
      await sleep(delay + Math.floor(Math.random() * 500))
      delay = Math.min(delay * 2, 8000)
      continue
    }
    if (response.status === 429 || response.status >= 500) {
      if (attempt === maxRetries) {
        throw new Error(`Request failed: ${response.status} ${response.statusText}`)
      }
      await sleep(delay + Math.floor(Math.random() * 500))
      delay = Math.min(delay * 2, 8000)
      continue
    }
    return response
  }
  throw lastErr instanceof Error ? lastErr : new Error("Request failed after max retries")
}

export interface HttpConfig {
  userAgent?: string
  /** Sent as Referer on JSON/HTML gets and Origin+Referer on posts. */
  siteUrl?: string
  acceptLanguage?: string
  /** Extra headers merged into every request (e.g. LinkedIn's X-Requested-With). */
  extraHeaders?: Record<string, string>
  backoff?: BackoffOptions
}

export interface Http {
  /** GET HTML. Returns "" on 404 (portals use 404 for "no such page"). */
  getText(url: string): Promise<string>
  /** GET JSON. Throws on a non-OK status. */
  getJson(url: string): Promise<unknown>
  /** POST a JSON body, expect JSON back. Throws on a non-OK status. */
  postJson(url: string, body: unknown): Promise<unknown>
}

export function makeHttp(config: HttpConfig = {}): Http {
  const ua = config.userAgent ?? DEFAULT_UA
  const site = config.siteUrl
  const extra = config.extraHeaders ?? {}

  return {
    async getText(url: string): Promise<string> {
      const response = await backoffFetch(
        url,
        {
          headers: {
            "User-Agent": ua,
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            ...(config.acceptLanguage ? { "Accept-Language": config.acceptLanguage } : {}),
            ...extra,
          },
          redirect: "follow",
        },
        config.backoff,
      )
      if (response.status === 404) return ""
      if (!response.ok) {
        throw new Error(`Request failed: ${response.status} ${response.statusText}`)
      }
      return response.text()
    },

    async getJson(url: string): Promise<unknown> {
      const response = await backoffFetch(
        url,
        {
          headers: {
            "User-Agent": ua,
            Accept: "application/json",
            ...(site ? { Referer: `${site}/` } : {}),
            ...extra,
          },
        },
        config.backoff,
      )
      if (!response.ok) {
        throw new Error(`Request failed: ${response.status} ${response.statusText}`)
      }
      return response.json()
    },

    async postJson(url: string, body: unknown): Promise<unknown> {
      const response = await backoffFetch(
        url,
        {
          method: "POST",
          headers: {
            "User-Agent": ua,
            "Content-Type": "application/json",
            Accept: "application/json",
            ...(site ? { Origin: site, Referer: `${site}/` } : {}),
            ...extra,
          },
          body: JSON.stringify(body),
        },
        config.backoff,
      )
      if (!response.ok) {
        throw new Error(`Request failed: ${response.status} ${response.statusText}`)
      }
      return response.json()
    },
  }
}
