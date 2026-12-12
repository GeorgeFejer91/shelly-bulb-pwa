# Verification

Use `VERIFIED` when a check directly observes the claimed result, `PARTIAL`
when some acceptance evidence is missing, `BLOCKED` when a prerequisite
prevents the check, and `NOT RUN` when a gate was outside scope or unattempted.

## Context

For agent guidance changes, verify the `AGENTS.md` entry point, control-plane
files and relative links, scope, and absence of unresolved scaffold tokens.
Where PowerShell and a Git worktree are available, run the shared checker from
the project root.

```sh
pwsh -NoProfile -File for-ai/scripts/check-context.ps1 -ProjectRoot .
```

For a plain folder or a session without `pwsh`, verify the file inventory,
links, placeholders, and whitespace with available local tools. Report Git
and remote checks according to the observed checkout state. `-RequireRemote`
is for an authorized synchronization check against `origin/main`.

## Syntax

Run the relevant checks from the project root for code or manifest changes.
Node.js is a verification tool for the existing browser scripts.

```sh
python3 -m py_compile server.py shelly.py
node --check public/app.js
node --check public/sw.js
python3 -m json.tool public/manifest.webmanifest >/dev/null
```

## Local demo

Start a disposable demo server with `python3 server.py --port 0` and use the
printed loopback origin. Check that `/`, `/manifest.webmanifest`, and `/sw.js`
are served. Read `GET /api/bulb` and confirm `demo` is true before sending writes.
Send JSON to `POST /api/bulb` with the printed origin as the `Origin` header.
Confirm power and brightness updates, the white and RGB settings, and the
result of a follow-up read. Send `{"demo": true}` to `POST /api/connection`
and confirm the simulated bulb returns to its initial state. Stop the demo
server after checking.

## Browser and installation

Run the demo in an actual supported browser for UI or PWA changes. Verify
keyboard operation, focus, applicable controls at narrow and wide sizes, and
the outcome of each affected interaction. For cache or installation changes,
install the app where supported, load the shell once online, stop the demo
server, and reopen it. Check the unavailable state and confirm that control
resumes after the server is back. Record the browser and OS tested.

## Physical bulb and LAN

Use an authorized bulb for the affected model or protocol path. Record model,
firmware, authentication mode, and observed capability detection, settings and
readback. For phone access, check the trusted HTTPS origin and installed app on
the actual phone. Use demo results for the loopback API claim and hardware
results for compatibility claims. Keep credentials and key material out of
evidence.

## Manual brightness latency

On the same browser, relay and authorized bulb, compare builds with the slider
WebSocket ready. Record the original lamp state and check for active profiles.
Timestamp the native range input, WebSocket send and matching acknowledgment.
With a separate passive Shelly RPC connection, timestamp the first status
notification containing the requested current brightness and no active transition.
Align browser and observer clocks by repeated round trips and record the
smallest round trip as a bound on alignment uncertainty. Alternate levels so
each notification corresponds to a new input. For continuous drags, use the
last changed input and match the final level. Report the sample size, fastest,
median and p95, and verify restoration of the original lamp state. Measuring
visible output requires an optical sensor or a camera observing the lamp.
