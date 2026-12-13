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

## D-0003 · Map signed pulse changes to hue for contextual biofeedback

- Applied on 2026-12-13. Pulse color complements the existing ECGaming
  Excitometer. The [evidence and interpretation](../README.md#pulse-color-and-sexual-arousal)
  cover the opposite cardiac directions in active versus passive contexts
  and the limited evidence for a monotonic relation between HRV and arousal.
- The browser uses the median of 30 seconds of usable RR intervals as a fixed
  session reference. During playback, a three-beat median followed by a
  1.2-second exponential time constant limits isolated artifacts and flicker.
  The input range of 300–2000 ms is a software gate. When the sensor reports
  loss of skin contact, the browser discards the queued target and restarts
  any incomplete baseline. The five-second stale cutoff applies throughout.
  The deadband and warmth limits are reversible display parameters.
- The color arc uses a fixed OKLCH lightness and chroma before conversion to
  8-bit RGB. Absolute output and apparent lightness depend on the lamp's LEDs
  and the room. Keep display testing, optical latency, and correlation with
  subjective sexual arousal as separate qualification claims. The existing
  relay still owns command acknowledgment and manual takeover. [W3C color model](https://www.w3.org/TR/css-color-4/#ok-lab)

Record future durable decisions with the date, status, rationale, consequence,
and any decision they supersede. Preserve earlier records when a choice changes.
