# Working on Lamplight

1. Follow `AGENTS.md`, the router, and the active project checklist. Reuse an
   existing task plan if one has been established.
2. Inspect Git state, upstream, and worktrees when the project is in Git.
   Preserve existing work. In a plain folder, inspect the files in place.
3. Identify the owner of the affected behavior and the acceptance gate. Make
   the smallest complete change that fits the existing architecture.
4. Run the relevant [verification gates](VERIFICATION.md). Review the changed
   files for stale facts, duplicative guidance, secrets, and scope.
5. Update the narrowest project document when a durable contract, skill route,
   verification requirement, or design decision changes. Record evidence,
   the next concrete check, and blockers in the active task owner. Report Git
   state as observed. Keep raw logs and sensitive material outside project files.

## Git and publication

Use Git history and registered worktrees for versioning when available. Small
guidance updates can stay in the current folder. Stage explicit paths and make
coherent verified commits under the repository's workflow.

The user requires publication after every completed Lamplight update,
including guidance-only updates, and has given standing authorization.

1. Push each completed commit to `origin/main`.
2. Wait for the GitHub Pages deployment for that commit to succeed and verify
   the [live Lamplight app](https://georgefejer91.github.io/shelly-bulb-pwa/).
3. Always include the verified live GitHub Pages URL in the completion message.

If publication is blocked, preserve the work and report the exact blocker and
the latest verified live URL.
