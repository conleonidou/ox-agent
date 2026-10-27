# Repository workflow

For each change or implementation slice, create a dedicated `codex/` branch from current `main` and open a GitHub pull request targeting `main`. Do not push implementation changes directly to `main`. Keep follow-up fixes for an open PR on its branch. Check CI and resolve failures before reporting the PR ready to merge. Leave merging to the user unless they explicitly authorize a merge.

Run checks appropriate to the change. The Android CI workflow runs formatting, architecture and repository checks, host tests, lint, builds, schema verification and emulator tests. Never disable checks merely to make CI pass.
