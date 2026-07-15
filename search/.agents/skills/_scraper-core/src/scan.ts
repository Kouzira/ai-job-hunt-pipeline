// Breadth-first scan of an arbitrary JSON tree for the largest array whose
// elements match a portal-supplied predicate — used to find the buried job
// list inside a Next.js __NEXT_DATA__ blob without hard-coding its path.
//
// Rewritten from TopDev's `deepScanJobs` to fix finding M4:
//   - index cursor instead of `queue.shift()` (shift is O(n) → O(n²) overall)
//   - element-wise `push` instead of `push(...array)` (spread on a huge array
//     can throw RangeError: too many function arguments)

import { asDict } from "./json-access.js"

export interface DeepScanOptions {
  /** Safety cap on nodes visited (default 50 000). */
  maxVisits?: number
  /** Minimum fraction of an array's elements that must match to accept it. */
  threshold?: number
}

export function deepScan(
  root: unknown,
  looksLike: (v: unknown) => boolean,
  options: DeepScanOptions = {},
): unknown[] | null {
  const maxVisits = options.maxVisits ?? 50_000
  const threshold = options.threshold ?? 0.6
  let best: unknown[] | null = null
  const queue: unknown[] = [root]
  let head = 0
  let visited = 0

  while (head < queue.length && visited < maxVisits) {
    const node = queue[head++]
    visited++
    if (Array.isArray(node)) {
      const matches = node.filter(looksLike).length
      if (node.length > 0 && matches >= Math.max(1, node.length * threshold)) {
        if (!best || node.length > best.length) best = node
      }
      for (const el of node) queue.push(el)
    } else {
      const d = asDict(node)
      if (d) for (const v of Object.values(d)) queue.push(v)
    }
  }

  return best ? best.filter(looksLike) : null
}
