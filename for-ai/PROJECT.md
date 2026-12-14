# Project contract

Lamplight is an installable web app for controlling one Shelly bulb on the
user's local network. It starts with a simulated bulb unless configured to
connect to a real one. Power and brightness are available for supported bulbs,
with white temperature and RGB controls shown according to capability.

## Goal and acceptance

A person can open or install Lamplight, operate a supported local bulb, and
resume control after the server and bulb are reachable again. In biofeedback
mode, the latest excitement score derived from the Polar H10's beat-to-beat
intervals should directly drive the lamp. The user can map the score to
brightness alone or, on a color-capable bulb, to a path through its color
space alone or to brightness and color together. Pulse color offers a second
path driven by signed pulse change from a quiet personal baseline for
contextual biofeedback.

Minimize the time from an H10 measurement arriving to the first visible lamp
response. As soon as a new score is ready, use it for the next available lamp
update. If the lamp falls behind, keep only the newest pending target so it
never has to replay stale lighting changes.

- [x] Establish the loopback demo baseline. On 2026-12-12 a disposable server
  served the shell, manifest, service worker, and icons. Demo reads, power,
  brightness, white temperature, RGB, and reconnect passed the
  [local demo gate](VERIFICATION.md#local-demo).
- [x] Discover the Multicolor Gen3 over mDNS and run a finite sine brightness
  profile from the phone layout. On 2026-12-12, a Linux Chrome session at
  390 × 844 selected the advertised lamp (firmware 2.2.1, device login off),
  started a six-second 4–24% cycle, and closed the tab. Device readbacks rose
  to 24% and returned to 4% with the original power and white temperature.
  The reopened app reported completion. Demo checks covered saving, reloading,
  validation, stopping and manual takeover. Physical phone installation and
  other bulb models still require their own checks.
- [x] Verify live manual slider updates on 2026-12-12. Chrome 158 on Linux at
  390 × 844 produced twelve brightness inputs during a drag. The previous
  debounce sent zero commands during motion. The revised demo sent twelve.
  The Multicolor Gen3 (firmware 2.2.1, device login off) received commands
  during motion and reported the final 80% before pointer release. First
  input to WebSocket send was 0.3 ms in that run. This measures dispatch.
  The timing of visible light output and physical-phone latency remain open.
- [x] Measure manual brightness latency on the Multicolor Gen3 (firmware
  2.2.1, device login off). On 2026-12-12, Chrome 158 on the wired Linux
  relay computer at 390 × 844 sent 30 alternating touch inputs per build.
  Omitting the optional 500 ms fade reduced the median from native slider
  input to the bulb's final-level notification from 589 ms to 82 ms. The
  fastest notification arrived in 77 ms and p95 was 100 ms. The median
  command acknowledgment took 29 ms. Across six continuous touch drags per
  build, the median from the final input to its level notification fell from
  625 ms to 126 ms. See the [timing procedure](VERIFICATION.md#manual-brightness-latency).
- [x] Verify the one-shot sunrise timer on the demo relay. On 2026-12-12,
  with the browser closed, the timed demo started in RGB at 1%, reached 5%
  at 60 seconds and 18% at 90 seconds, and finished at 100% and 2750 K.
  Chrome 158 on Linux verified scheduling, reload, keyboard cancellation,
  responsive controls, and offline shell recovery. Loopback checks covered
  manual slider takeover and H10 handoff. Sunrise on a physical bulb remains
  covered by the hardware gate.
- [x] Verify the on-demand daylight effects on the demo relay. On 2026-12-12,
  Chrome 158 on Linux exercised both SVG buttons, keyboard stop and focus,
  and side-by-side layout down to 320 CSS px. The standalone sunset switched
  off after one minute. The full cycle reached 100% in the same RGB mode
  on both sides of the midpoint and switched off after two minutes with the
  browser closed. A pending timer kept its start time. Physical bulb status
  was read successfully. The daylight effects still need physical playback
  qualification.
- [ ] Qualify browser install, capability-specific controls, offline shell,
  and recovery on the target browser or phone. See the [browser gate](VERIFICATION.md#browser-and-installation).
- [x] Verify Pages lamp discovery through a LAN relay on 2026-12-12. Chrome
  158 on Linux at a 412 × 839 touch viewport found and selected an advertised
  Multicolor Gen3 and opened its slider connection. Checks covered the
  loopback, LAN HTTP, and LAN HTTPS paths. HTTPS used a test certificate.
  A physical phone and its certificate trust remain to be checked.
- [ ] Qualify Pages Bluetooth Wi-Fi setup on a Gen3 bulb in its initial setup
  window. Chrome 158 on Linux verified the native chooser and GATT framing
  with an emulated bulb, including rejection and retry, the already-connected
  path, and Wi-Fi discovery after a Bluetooth disconnect. The relay returned
  the matching device ID for a physical Multicolor Bulb Gen3 on firmware
  2.2.1. That bulb was already provisioned with Bluetooth RPC disabled.
  End-to-end physical provisioning and the phone chooser remain open.
- [ ] Qualify each affected real-bulb path on an authorized device. See the
  [hardware gate](VERIFICATION.md#physical-bulb-and-lan).
- [x] Replay known H10 intervals against the demo in Chrome 158 on Linux.
  Brightness, Color, and Both passed at low, midrange, and high scores.
  Brightness preserved the selected RGB color, Color preserved brightness,
  and Both applied the two settings from the same score. A withheld
  acknowledgment verified that only the latest waiting target was sent.
  The loopback RPC fixture verified one write for the combined target and
  rejected color on a CCT-only light.
- [x] Replay Pulse color in Chrome 158 on Linux against the demo relay. A quiet
  baseline held the starting color through the first 29 seconds of accepted
  intervals. Faster and slower pulse paths reached the warm endpoint without
  changing power or brightness. The checks covered an isolated beat outlier,
  contact loss during calibration and playback, the five-second stale cutoff,
  manual takeover, keyboard operation, narrow and enlarged text layouts, and
  offline shell recovery. Correlation with the wearer's self-report remains
  unverified.
- [x] Verify the Pulse color presets in Chrome 158 on Linux with synthetic
  H10 notifications. One click started the chosen preset, a same-tab restart
  reused the selected strap, and switching directions reused calibration and
  sent the new target before the next notification. A delayed acknowledgment
  preserved only the latest target. Keyboard, touch, and offline shell
  checks passed.
- [x] Check the dedicated Polar H10 stretch layout in Chrome 158 on Linux
  from 320 to 1920 CSS px, including phone landscape and 200% text. The
  presets had even edge and peer gaps, one-click start worked with Settings
  collapsed, and the Live ECG disclosure showed the waveform after opening.
  The checks included long labels, keyboard focus, and offline recovery.
- [x] Verify the five illustrated mapping buttons in Chrome with a simulated
  H10 and the loopback lamp. A single press started or switched the selected
  mapping. Switching reused the H10 and relay connections and both ready
  calibrations. Checks covered the selected state, delayed acknowledgments,
  keyboard Stop, white-only capability, and SVG loading online and offline.
  On 2026-12-14, Chrome 158 on Linux checked the revised beat-spacing icons
  at 320–1920 CSS px and with 200% text. The check covered accessible
  descriptions, keyboard switching and Stop with synthetic H10 intervals,
  and offline loading of the five updated SVGs.
- [x] Replay all five mappings through visible Chrome 158 on Linux into the
  Multicolor Bulb Gen3 on 2026-12-14 (firmware 2.2.1, device login off).
  All 45 changed targets per configuration matched physical bulb status on the
  wired LAN. Across 28 Excitometer updates per configuration, removing the
  default 500/650 ms fades on RGBCCT reduced notification-to-target-status
  latency from 626 ms to 96 ms median and from 763 ms to 132 ms p95. The first
  device notification arrived at a median of 94 ms with fades and 96 ms with
  direct updates. Browser dispatch took 0.1 ms median in both cases. This
  compares device status using synthetic intervals. The test restored the
  original power, brightness, RGB, mode, and white temperature.
- [ ] Establish a latency baseline on a real H10 and bulb. Record scoring
  warm-up separately. Once scores are flowing, report median and p95 times
  from notification receipt to the first visible light change. Timestamp
  score availability as well so scoring delay can be distinguished from lamp
  response time. Record the measurement method and bulb transition settings.
  Compare subsequent changes on the same setup.

For further product qualification, run the browser gate before claiming browser
installation or offline recovery. Hardware qualification requires access to the
affected bulb model. The project repository is [GeorgeFejer91/shelly-bulb-pwa](https://github.com/GeorgeFejer91/shelly-bulb-pwa).
Use the [publication workflow](WORKFLOW.md#git-and-publication) for each commit.

For H10 lamp control, the browser owns the HR decoder and score in
[`public/excitement.js`](../public/excitement.js), and
[`brightness_stream.py`](../brightness_stream.py) owns the relay.
A score of 0.62 requests 62% when driving brightness. Optional limits clip
the result. Color follows a continuous blue–violet–amber path. Both sends
brightness and RGB together via the shared Shelly RPC adapter. The
[Homebridge RGBCCT integration](https://github.com/KevinBeckers/shelly-bulb-homebridge/blob/ca35af8b94ea797aaf0f01fd0f47dccd10d78109/src/accessory.ts#L360-L406)
provides a reference for batching the lamp settings into a single write.
[`public/pulse-trend.js`](../public/pulse-trend.js) supplies the signed,
baseline-relative pulse color path. See the [mapping decision](DECISIONS.md#d-0003--map-signed-pulse-changes-to-hue-for-contextual-biofeedback)
and the [user interpretation](../README.md#pulse-color-and-sexual-arousal).
[`public/polar-ecg.js`](../public/polar-ecg.js) subscribes to Polar PMD on
the same Bluetooth connection and keeps a five-second waveform in tab memory.
Chrome 158 on Linux verified the connected panel with synthetic ECG and RR,
including calibration, live values, ECG loss and recovery states, and disconnect.
On 2026-12-12, 3,000 synthetic RR inputs matched the pinned ECGaming scorer.
Chrome 158 on Linux, using synthetic notifications and a loopback demo relay,
verified calibration at interval 19, coalescing, a five-second stale cutoff
and manual takeover. Chrome also completed its native chooser, GATT discovery,
notification subscription and disconnect against an emulated H10. A locally
served HTTPS Pages subpath passed the same brightness flow and offline shell
recovery. A loopback Shelly RPC fixture verified one initial status
read, acknowledged brightness writes, pushed status and both fade durations.
On 2026-12-12, Chrome opened the deployed Pages URL and adjusted a Multicolor
Bulb Gen3 (firmware 2.2.1, device login off). Direct device reads confirmed
67% initially, 69% from the live slider, 70% from a synthetic H10 score, and
67% again after restoration. The device acknowledged the WebSocket write.
Power, white mode and white temperature were preserved. This firmware rejects
explicit fades below 500 ms. Optical latency with a real H10 remains open.

## Architecture and ownership

| Owner | Responsibility |
| --- | --- |
| [`server.py`](../server.py) | Python standard-library server, explicit static assets, one active bulb per process, same-origin API, and optional HTTPS. `GET /api/bulb` reads current state, `POST /api/bulb` updates settings, and `POST /api/connection` selects a real or demo bulb. |
| [`shelly.py`](../shelly.py) | Demo state, local IPv4 and setting validation, Gen1 `/light/0` and Gen2+ RPC transport via curl, and normalized capability/state fields. |
| [`public/slider-stream.js`](../public/slider-stream.js), [`brightness_stream.py`](../brightness_stream.py) | Warm manual slider WebSockets for compatible bulbs and the demo. Writes share the bulb lock with profiles and H10. Manual HTTP remains available while connecting. |
| [`discovery.py`](../discovery.py) | Browse local mDNS services and identify supported bulb models. The Pages connection dialog can select an advertised lamp. The relay-host dialog also accepts a manual address and device login. |
| [`sine_profile.py`](../sine_profile.py), [`public/profiles.js`](../public/profiles.js) | The browser saves named profiles. The relay validates parameters, runs the timed wave and restores the bulb. Manual control, sine playback and H10 share the server’s bulb lock. |
| [`sunrise_timer.py`](../sunrise_timer.py), [`public/sunrise.js`](../public/sunrise.js) | The browser submits the next local start time to `/api/sunrise`. The relay keeps one timer in memory and runs both scheduled sunrise and on-demand effects under its bulb lock. |
| [`public/index.html`](../public/index.html), [`public/styles.css`](../public/styles.css), [`public/app.js`](../public/app.js) | Browser controls, capability-based rendering, command feedback, and installation UI. |
| [`public/sw.js`](../public/sw.js), [`public/manifest.webmanifest`](../public/manifest.webmanifest) | Offline app shell and PWA installation metadata. Live bulb state and commands go to the server. |

The app runs from source with Python 3.10+ and uses curl 7.82+ for manual control of real bulbs. H10 control uses the optional WebSocket package in `requirements.txt`. A named Pages origin can read or update the selected bulb and open the brightness stream when the relay is started with `--pages-origin`.
The [product README](../README.md) owns supported bulb families and setup.

## LAN and credential boundaries

The server defaults to loopback. The Pages app can reach a LAN relay with a
trusted HTTPS origin or through Chrome's local network permission with an
explicit `--lan-relay` address. That HTTP relay serves the Wi-Fi app and accepts
the configured Pages origin on the selected interface. Both use mDNS on that
interface and can select only an advertised address from the latest relay scan.
Device login stays in the relay-host app. Credentials are held in server memory and passed to curl over
standard input when needed. Keep credentials and TLS private keys out of source,
logs, and examples.
