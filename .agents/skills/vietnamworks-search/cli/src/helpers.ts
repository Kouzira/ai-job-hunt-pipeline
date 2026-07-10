// Compatibility barrel. Before the _scraper-core refactor, every shared helper
// and every VietnamWorks-specific function lived in this file; tests and callers
// import named symbols from here. It now re-exports the shared core plus the
// VietnamWorks adapter, under the same names, so nothing downstream needed editing.

export * from "../../../_scraper-core/src/index.js"
export * from "./adapter.js"
