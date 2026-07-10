// Exercises the shared search runner in-process (with a stubbed fetch) through
// the LinkedIn adapter. Before the _scraper-core refactor this imported a
// portal-local `runSearch(opts)` from commands/search; that logic now lives in
// the core runner, so the test drives `runSearch(adapter, opts, http)` — the
// same code path the CLI uses — proving the --limit slicing still holds.
import { afterEach, describe, expect, test } from "bun:test";
import { runSearch, makeHttp } from "../../../_scraper-core/src/index.js";
import type { SearchOpts } from "../../../_scraper-core/src/index.js";
import { linkedinAdapter } from "../src/adapter";

const originalFetch = globalThis.fetch;
const originalStdoutWrite = process.stdout.write;

function searchCard(id: string, title: string): string {
  return `<li>
    <div data-entity-urn="urn:li:jobPosting:${id}">
      <a class="base-card__full-link" href="https://www.linkedin.com/jobs/view/${id}"></a>
      <h3 class="base-search-card__title">${title}</h3>
    </div>
  </li>`;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  process.stdout.write = originalStdoutWrite;
});

describe("runSearch (limit slicing)", () => {
  test("--limit 0 emits zero results", async () => {
    globalThis.fetch = (async () => new Response(searchCard("123456", "Engineer"))) as unknown as typeof fetch;

    let stdout = "";
    process.stdout.write = ((chunk: string | Uint8Array) => {
      stdout += chunk.toString();
      return true;
    }) as typeof process.stdout.write;

    const opts: SearchOpts = {
      location: "Copenhagen, Denmark",
      jobage: 9999,
      page: 1,
      limit: 0,
      allowFallback: true,
      format: "json",
    };
    const code = await runSearch(linkedinAdapter, opts, makeHttp(linkedinAdapter.httpConfig));

    expect(code).toBe(0);
    expect(JSON.parse(stdout).results).toHaveLength(0);
  });
});
