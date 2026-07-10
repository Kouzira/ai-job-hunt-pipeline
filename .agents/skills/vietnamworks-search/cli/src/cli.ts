#!/usr/bin/env bun
// Self-contained CLI for searching jobs on VietnamWorks via the JSON endpoint
// behind its own frontend. Zero runtime dependencies — runs anywhere `bun` is.
//
// Personal use only. This is not an official API; keep volume low, do not use
// it commercially or for bulk collection, and respect VietnamWorks' terms.
// If the endpoint changes, see url-reference.md for how to re-discover it.
//
// All universal CLI behavior (flag parsing, validation, age filter, rendering,
// retry, error handling) lives in _scraper-core's runMain; this file only wires
// in the VietnamWorks adapter.

import { runMain } from "../../../_scraper-core/src/index.js"
import { vietnamworksAdapter } from "./adapter.js"

runMain(vietnamworksAdapter)
