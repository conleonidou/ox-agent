#!/usr/bin/env python3
"""PreToolUse hook for OX's agent team (.claude/settings.json, .claude/agents/).

Only the manager deploys: builds for the iPhone, installs or launches the app on it, merges
pull requests or pushes to main. This hook refuses those Bash commands for every subagent and
teammate except the manager (frontend, backend, ai-engineer and any other agent), who build for
the simulator, open branches and pull requests, and report back. The main session, which is the
team's lead (run it as the manager with `claude --agent manager`), is not restricted.

Reads the hook input (JSON) on stdin; exits 2 with a reason on stderr to block, 0 to allow.
"""

from __future__ import annotations

import json
import re
import sys

BLOCKED = [
    (r"\bdevicectl\b", "installing or launching on the iPhone (devicectl)"),
    (r"\bios-deploy\b", "installing on the iPhone (ios-deploy)"),
    (r"\b(eas\s+(build|submit)|fastlane)\b", "building or submitting a release"),
    (r"\bexpo\s+run:ios\b[^|;&]*--device\b|\bnpm\s+run\s+ios\b[^|;&]*--device\b", "running on the iPhone"),
    (r"\bgh\s+pr\s+merge\b", "merging a pull request"),
    (r"\bgit\s+push\b[^|;&]*[\s:]main(\s|$)", "pushing to main"),
]


def deploy_reason(command: str) -> str | None:
    for pattern, reason in BLOCKED:
        if re.search(pattern, command):
            return reason
    # xcodebuild is allowed for the simulator only; a device build signs with -allowProvisioningUpdates.
    for segment in re.split(r"[|;&]+", command):
        if re.search(r"\bxcodebuild\b", segment) and re.search(r"\b(build|archive|install)\b", segment):
            if "-allowProvisioningUpdates" in segment or not re.search(r"[Ss]imulator|iphonesimulator", segment):
                return "building for the iPhone (xcodebuild without a simulator destination)"
    return None


def main() -> int:
    try:
        event = json.load(sys.stdin)
        command = event.get("tool_input", {}).get("command", "")
    except (json.JSONDecodeError, AttributeError):
        return 0
    # agent_id is set only inside a subagent or teammate; the main session is the lead.
    if not event.get("agent_id") or event.get("agent_type") == "manager":
        return 0
    reason = deploy_reason(command or "")
    if reason is None:
        return 0
    print(
        f"Blocked: {reason} is the manager agent's job. Finish your branch and pull request, "
        "then report back to the manager, who deploys.",
        file=sys.stderr,
    )
    return 2


if __name__ == "__main__":
    sys.exit(main())
