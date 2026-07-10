// Argument parsing + error emission shared by every portal CLI.

export interface Flags {
  _: string[]
  [k: string]: string | boolean | string[]
}

/** True for a token that is a number (incl. negative / decimal), e.g. "-1", "7.5". */
function looksNumeric(s: string): boolean {
  return /^-?(?:\d+\.?\d*|\.\d+)$/.test(s)
}

/**
 * Parse `argv` into flags + positionals.
 *
 * A flag consumes the next token as its value unless that token is itself a
 * flag. Fixes finding #6b: the old parsers treated ANY "-"-prefixed next token
 * as "no value", so `--jobage -1` silently became boolean `true` instead of the
 * value -1. Here a negative number counts as a value, but a real flag does not.
 */
export function parseFlags(argv: string[], alias: Record<string, string> = {}): Flags {
  const flags: Flags = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith("-") && a !== "-") {
      const key = alias[a.replace(/^-+/, "")] ?? a.replace(/^-+/, "")
      const next = argv[i + 1]
      if (next === undefined || (next.startsWith("-") && !looksNumeric(next))) {
        flags[key] = true
      } else {
        flags[key] = next
        i++
      }
    } else {
      ;(flags._ as string[]).push(a)
    }
  }
  return flags
}

/** Emit a `{error, code}` JSON line on stderr (the CLIs' error contract). */
export function writeError(error: string, code: string): void {
  process.stderr.write(JSON.stringify({ error, code }) + "\n")
}

/**
 * Parse an integer flag value. Returns null and emits a BAD_ARG error on a
 * non-numeric value. parseInt-based, so "7.5" truncates to 7 and "0" is a valid
 * zero (not treated as missing).
 */
export function intFlag(name: string, raw: unknown): number | null {
  const val = parseInt(raw as string, 10)
  if (isNaN(val)) {
    writeError(`--${name} must be a number, got "${String(raw)}"`, "BAD_ARG")
    return null
  }
  return val
}
