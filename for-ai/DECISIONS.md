# Decisions

## D-0001 · Establish Lamplight's For-AI entry point

- Recorded and accepted on 2026-12-12.
- A short root `AGENTS.md` routes to `for-ai/`. The project contract describes
  the existing Python server, browser PWA, Shelly adapter, and LAN boundary.
- The root README owns user setup. The For-AI verification guide owns the
  evidence needed for context, browser, and physical-device claims.

## D-0002 · Let the bulb dashboard stretch in page flow

- Applied on 2026-12-12. The preview and manual controls share a row when
  the shell fits them. Automation follows in document order. The preview
  anchors its heading and value around the centered bulb. The controls and
  presets distribute spare space evenly.
- Compact rows share the vendored Pretext measurement and reflow at the
  displayed font size. The 320 CSS px minimum was verified in Linux Chrome
  158 with the loopback demo. Checks covered all three layout breakpoints, short
  and tall viewports, long sample labels, 200% root text size with expanded
  text spacing, keyboard operation, and offline shell recovery.

Record future durable decisions with the date, status, rationale, consequence,
and any decision they supersede. Preserve earlier records when a choice changes.
