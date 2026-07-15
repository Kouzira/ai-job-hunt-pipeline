#!/usr/bin/env bun
// Self-contained CLI for searching IT jobs on TopDev.vn. Zero runtime
// dependencies — runs anywhere `bun` is available.
//
// Personal use only. Uses the JSON API behind TopDev's own frontend with an
// HTML __NEXT_DATA__ fallback; neither is an official public API. Keep volume
// low, no commercial or bulk use, respect TopDev's terms.
//
// All universal CLI behavior (flag parsing, validation, age filter, rendering,
// retry, error handling) lives in _scraper-core's runMain; this file only wires
// in the TopDev adapter.

import { runMain } from "../../../_scraper-core/src/index.js"
import { topdevAdapter } from "./adapter.js"

runMain(topdevAdapter)
