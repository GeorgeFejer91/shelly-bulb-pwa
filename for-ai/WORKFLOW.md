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
coherent verified commits under the repository's workflow. The user has given
standing authorization to push each completed Lamplight commit to `origin/main`
and publish it to GitHub Pages. After each commit, push, wait for the Pages run
for that SHA, and check the live application. Include the verified public URL
in the completion message. Preserve work and report the exact blocker if
publication fails.
