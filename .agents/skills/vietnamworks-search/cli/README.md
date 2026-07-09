# vietnamworks-cli

Zero-dependency bun CLI for searching jobs on VietnamWorks via its own
frontend's JSON endpoint. See `../SKILL.md` for usage and
`../url-reference.md` for the endpoint contract and re-discovery steps.

```bash
bun install
bun run typecheck
bun test           # offline mapping tests + live smoke tests
OFFLINE=1 bun test # mapping tests only (no network)
```
