#!/usr/bin/env bun
// Self-contained CLI for searching IT jobs on ITviec.com (Vietnam).
// No external CLI framework — runs anywhere `bun` is available with zero
// install beyond the repo clone.
//
// Personal use only. This reads ITviec's public search pages; keep volume low,
// do not use it commercially or for bulk data collection, and respect the
// site's terms. Run it on your own responsibility.
//
// All universal CLI behavior (flag parsing, validation, age filter, rendering,
// retry, error handling) lives in _scraper-core's runMain; this file only wires
// in the ITviec adapter.

import { runMain } from "../../../_scraper-core/src/index.js"
import { itviecAdapter } from "./adapter.js"

runMain(itviecAdapter)
