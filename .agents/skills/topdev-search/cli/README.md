# topdev-cli

Zero-dependency bun CLI for searching IT jobs on TopDev.vn (API-first with an
HTML `__NEXT_DATA__` fallback). See `../SKILL.md` for usage and
`../url-reference.md` for endpoint contracts and re-discovery steps.

```bash
bun install
bun run typecheck
bun test           # offline mapping tests + live smoke tests
OFFLINE=1 bun test # mapping tests only (no network)
```
