#!/usr/bin/env bun
// Self-contained CLI for searching jobs on LinkedIn's public jobs-guest endpoints,
// for any country/region (plus remote). No external CLI framework, so it runs
// anywhere `bun` is available with zero install beyond the repo clone.
//
// Personal use only. This reads LinkedIn's public job pages; automated access is
// against LinkedIn's Terms of Service, so keep volume low and do not use it
// commercially or for bulk data collection. Run it on your own responsibility.
//
// All universal CLI behavior (flag parsing, validation, render, retry, error
// handling) lives in _scraper-core's runMain; this file only wires in the
// LinkedIn adapter.

import { runMain } from "../../../_scraper-core/src/index.js"
import { linkedinAdapter } from "./adapter.js"

runMain(linkedinAdapter)
