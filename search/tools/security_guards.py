#!/usr/bin/env python3
"""Supply-chain guards for the template's riskiest surfaces.

Run from anywhere: python tools/security_guards.py

This repo ships pre-approved Claude Code permissions and CLI code that every
fork user executes. These guards make the dangerous changes LOUD, not
impossible: a PR that intentionally needs one of them must update the
allowlists in this file in the same diff, so the change is explicit and
reviewable rather than buried.

Checks:
1. .claude/settings.json — the whole settings surface, not just permissions:
   - every permissions.allow entry must be in the exact allowlist below
     (catches widening like Bash(*), Bash(curl:*) that auto-approves on forks);
   - the code-execution-adjacent settings (hooks, env, defaultMode,
     enableAllProjectMcpServers, permissions.additionalDirectories) must stay
     absent/inert — any of them can run arbitrary shell or auto-approve edits;
   - no unmodeled top-level key may appear (deny-by-surprise), so a future
     code-exec setting cannot slip in unreviewed.
   .claude/settings.local.json is checked for the same dangerous settings when
   present, but NOT the allowlist — it is gitignored and personal (never ships),
   so its allow list may legitimately hold the user's own local permissions.
2. .gitignore — the personal-data ignore rules must all still be present.
   Catches weakening that would make future users silently commit their
   tracker, profile exports, or application archives.
3. .agents/**/package.json — no npm/bun lifecycle scripts (preinstall,
   install, postinstall, prepare, prepack) and no trustedDependencies.
   Catches code execution smuggled into `bun install`.

Stdlib only. Exit 0 on success, 1 with a failure list otherwise.
The settings logic is factored into the pure `settings_errors()` so
tools/test_security_guards.py can exercise it without touching the filesystem.
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
errors: list[str] = []

# The exact permission entries the template ships. A PR that adds or changes
# an entry must add it here too - that is the point: the diff shows both.
ALLOWED_PERMISSIONS = {
    "Skill(job-application-assistant)",
    "Bash(bun run:*)",
    "Bash(python salary_lookup.py:*)",
    "Bash(python3 salary_lookup.py:*)",
    "Bash(pdftotext:*)",
}

# Personal-data ignore rules that must never disappear from .gitignore.
REQUIRED_IGNORE_RULES = [
    "salary_data.json",
    "job_scraper/seen_jobs.json",
    "cv/main_*.tex",
    "!cv/main_example.tex",
    "cover_letters/cover_*.tex",
    "documents/cv/**",
    "documents/linkedin/**",
    "documents/diplomas/**",
    "documents/references/**",
    "documents/applications/**",
    "job_search_tracker.csv",
]

FORBIDDEN_SCRIPTS = {"preinstall", "install", "postinstall", "prepare", "prepack"}

# Settings that carry a code-execution or auto-approval surface. Each maps to a
# predicate that must hold for the setting to be considered safe/inert; a value
# that fails the predicate is a LOUD error. Dotted keys index nested objects
# (e.g. permissions.defaultMode). A PR that legitimately needs one of these must
# relax its predicate here in the same diff, so the surface is reviewed.
SENSITIVE = {
    "hooks": lambda v: not v,  # ANY hook runs arbitrary shell on Claude Code events
    "env": lambda v: not v,  # injected into every Bash run
    "enableAllProjectMcpServers": lambda v: v in (None, False),  # auto-trusts project MCP servers
    "permissions.defaultMode": lambda v: v in (None, "default"),  # bypassPermissions/acceptEdits skip prompts
    "permissions.additionalDirectories": lambda v: not v,  # widens the writable/readable root set
    # permissions.deny is informational (a safety-tightening list) — not enforced.
}

# Top-level settings keys the guard understands. Anything else is denied by
# surprise: a new top-level key can introduce an unmodeled code-exec surface, so
# it must be added here (and modeled in SENSITIVE if risky) in the same PR.
KNOWN_TOP_LEVEL = {"permissions"} | {k.split(".")[0] for k in SENSITIVE}

_MISSING = object()


def _get_path(data: dict, dotted: str):
    """Fetch a dotted path from a nested dict, or None if any segment is absent."""
    cur = data
    for part in dotted.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


def settings_errors(data: dict, *, canonical: bool, label: str) -> list[str]:
    """Pure check of one settings object. `canonical` enables the exact
    permissions.allow allowlist (only the shipped .claude/settings.json); local
    override files skip it because their allow list is the user's own."""
    errs: list[str] = []

    for key, predicate in SENSITIVE.items():
        value = _get_path(data, key)
        if not predicate(value):
            errs.append(
                f"{label}: sensitive setting {key!r} = {value!r} is not permitted — it can run "
                "arbitrary shell or auto-approve actions on every fork. If intentional, relax its "
                "predicate in SENSITIVE in tools/security_guards.py in the same PR."
            )

    for key in data:
        if key not in KNOWN_TOP_LEVEL:
            errs.append(
                f"{label}: unmodeled top-level key {key!r}. New settings can carry a code-execution "
                "surface, so add it to KNOWN_TOP_LEVEL (and model it in SENSITIVE if risky) in "
                "tools/security_guards.py in the same PR."
            )

    if canonical:
        allow = data.get("permissions", {}).get("allow", [])
        for entry in allow:
            if entry not in ALLOWED_PERMISSIONS:
                errs.append(
                    f"{label}: permission not in the reviewed allowlist: {entry!r}. "
                    "Pre-approved permissions run without prompting on every fork. If this entry is "
                    "intentional, add it to ALLOWED_PERMISSIONS in tools/security_guards.py in the "
                    "same PR so the widening is explicit and reviewable."
                )

    return errs


def check_settings() -> None:
    canonical = ROOT / ".claude" / "settings.json"
    try:
        data = json.loads(canonical.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        errors.append(f".claude/settings.json: unreadable or invalid JSON: {exc}")
    else:
        errors.extend(settings_errors(data, canonical=True, label=".claude/settings.json"))
        allow = set(data.get("permissions", {}).get("allow", []))
        for entry in ALLOWED_PERMISSIONS - allow:
            # Not an error: settings may legitimately drop an entry. But an
            # allowlist entry that no longer exists should be pruned.
            print(f"note: allowlisted permission not present in settings.json: {entry!r}")

    # Local override file: gitignored and personal, so it never ships to forks.
    # Check it for the dangerous settings when present, but not the allowlist —
    # its allow list is the user's own local additions.
    local = ROOT / ".claude" / "settings.local.json"
    if local.exists():
        try:
            ldata = json.loads(local.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            errors.append(f".claude/settings.local.json: unreadable or invalid JSON: {exc}")
        else:
            errors.extend(settings_errors(ldata, canonical=False, label=".claude/settings.local.json"))


def check_gitignore() -> None:
    path = ROOT / ".gitignore"
    try:
        rules = {line.strip() for line in path.read_text(encoding="utf-8").splitlines()}
    except OSError as exc:
        errors.append(f".gitignore: unreadable: {exc}")
        return
    for rule in REQUIRED_IGNORE_RULES:
        if rule not in rules:
            errors.append(
                f".gitignore: required personal-data rule missing: {rule!r}. "
                "These rules keep fork users from committing personal data. If the rule moved "
                "or was renamed intentionally, update REQUIRED_IGNORE_RULES in "
                "tools/security_guards.py in the same PR."
            )


def check_package_manifests() -> None:
    manifests = [
        p for p in ROOT.glob(".agents/**/package.json") if "node_modules" not in p.parts
    ]
    if not manifests:
        errors.append(".agents: no package.json files found - glob roots are wrong or the tree moved")
    for manifest in manifests:
        relpath = manifest.relative_to(ROOT)
        try:
            data = json.loads(manifest.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            errors.append(f"{relpath}: unreadable or invalid JSON: {exc}")
            continue
        bad = FORBIDDEN_SCRIPTS & set(data.get("scripts", {}))
        if bad:
            errors.append(
                f"{relpath}: lifecycle script(s) {sorted(bad)} are forbidden - they execute "
                "arbitrary code during `bun install` on every fork user's machine."
            )
        if "trustedDependencies" in data:
            errors.append(
                f"{relpath}: trustedDependencies is forbidden - it re-enables dependency "
                "lifecycle scripts that bun blocks by default."
            )


def main() -> int:
    check_settings()
    check_gitignore()
    check_package_manifests()
    if errors:
        print(f"security_guards: {len(errors)} failure(s)")
        for err in errors:
            print(f"  - {err}")
        return 1
    print("security_guards: OK (settings surface, gitignore rules, package manifests)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
