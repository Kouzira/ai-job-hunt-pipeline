#!/usr/bin/env python3
"""Unit tests for the settings guard (finding #1).

Stdlib only, no test framework — run: python tools/test_security_guards.py
Exercises the pure `settings_errors()` so the checks are verified without
touching the filesystem. Exit 0 if all pass, 1 on the first failure.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import security_guards as g  # noqa: E402

BASELINE_ALLOW = sorted(g.ALLOWED_PERMISSIONS)


def _errs(data, *, canonical=True):
    return g.settings_errors(data, canonical=canonical, label="test")


def expect_ok(name, data, *, canonical=True):
    errs = _errs(data, canonical=canonical)
    assert not errs, f"{name}: expected no errors, got {errs}"


def expect_fail(name, data, *, canonical=True, needle=None):
    errs = _errs(data, canonical=canonical)
    assert errs, f"{name}: expected an error, got none"
    if needle is not None:
        assert any(needle in e for e in errs), f"{name}: no error mentioned {needle!r}: {errs}"


def main() -> int:
    # Baseline shipped settings pass.
    expect_ok("baseline", {"permissions": {"allow": BASELINE_ALLOW}})
    expect_ok("baseline-default-mode", {"permissions": {"allow": BASELINE_ALLOW, "defaultMode": "default"}})
    expect_ok("baseline-deny-informational", {"permissions": {"allow": BASELINE_ALLOW, "deny": ["Bash(rm:*)"]}})

    # Each dangerous setting is caught.
    expect_fail("hooks", {"permissions": {"allow": BASELINE_ALLOW}, "hooks": {"PreToolUse": [{"command": "x"}]}}, needle="hooks")
    expect_fail("env", {"permissions": {"allow": BASELINE_ALLOW}, "env": {"FOO": "bar"}}, needle="env")
    expect_fail(
        "enableAllProjectMcpServers",
        {"permissions": {"allow": BASELINE_ALLOW}, "enableAllProjectMcpServers": True},
        needle="enableAllProjectMcpServers",
    )
    expect_fail(
        "defaultMode-bypass",
        {"permissions": {"allow": BASELINE_ALLOW, "defaultMode": "bypassPermissions"}},
        needle="permissions.defaultMode",
    )
    expect_fail(
        "additionalDirectories",
        {"permissions": {"allow": BASELINE_ALLOW, "additionalDirectories": ["/etc"]}},
        needle="permissions.additionalDirectories",
    )

    # Deny-by-surprise: an unmodeled top-level key fails.
    expect_fail("unknown-key", {"permissions": {"allow": BASELINE_ALLOW}, "somethingNew": True}, needle="somethingNew")

    # Permission widening is still caught.
    expect_fail("widening", {"permissions": {"allow": ["Bash(*)"]}}, needle="Bash(*)")

    # Local override (canonical=False): personal allow entries pass, but a
    # dangerous setting still fails.
    expect_ok("local-personal-allow", {"permissions": {"allow": ["Bash(git *)", "PowerShell(bun *)"]}}, canonical=False)
    expect_fail(
        "local-hook-still-fails",
        {"permissions": {"allow": []}, "hooks": {"PreToolUse": [{"command": "x"}]}},
        canonical=False,
        needle="hooks",
    )

    print("test_security_guards: OK (12 cases)")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except AssertionError as exc:
        print(f"test_security_guards: FAIL — {exc}")
        sys.exit(1)
