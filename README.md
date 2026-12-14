# Lamplight

[Open Lamplight on GitHub Pages](https://georgefejer91.github.io/shelly-bulb-pwa/)

Lamplight is an installable web app for one Shelly bulb on your local network. It controls power and brightness, and shows white temperature and RGB controls when the bulb supports them. It also has a demo bulb for trying the controls.

## Run on your computer

Requires Python 3.10+ and curl 7.82+ for real bulb control. Install the local discovery and Polar H10 dependencies once, then start the server:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python server.py --pages-origin https://georgefejer91.github.io
```

1. Leave the server running on a computer on the bulb’s network.
2. Open [Lamplight on this computer](http://127.0.0.1:8765). The app starts with a demo bulb.
3. Choose **Connect bulb** (or **Connection**). Lamplight automatically looks for supported Shelly bulbs advertised on the server’s local network. Choose a lamp and tap **Connect**. If discovery is unavailable or your network filters multicast, enter its local IPv4 address instead. For a protected lamp, enter its device credentials under **Device login**.
4. Choose **Install app** or use the browser’s install menu.

Leave the server running while you use the app. It relays commands directly to the bulb over your local network. The app can open from its cache when the server is offline and control resumes when both the server and bulb are reachable.

Drag the brightness or temperature slider to adjust the lamp as you move. Brightness maps directly to whole percentages. On a Gen3 bulb, Lamplight opens WebSocket connections in advance and sends the newest waiting position as soon as the bulb acknowledges the previous one. On the Multicolor Gen3, manual slider changes omit the optional fade so the bulb can apply each level immediately. Manual HTTP control also sends during the drag when streaming is unavailable.

The connection you choose in the browser lasts while the server is running. To start the server with the real bulb selected, use:

```sh
.venv/bin/python server.py --bulb-ip 192.168.1.42
```

Replace the example with your bulb’s address. Add `--ask-password` for a hidden password prompt and `--username` if you use a custom Gen1 username. Bulb credentials are kept in server memory.

## Sine brightness profiles

In **Sine profile → Edit profile**, choose a name, minimum and maximum brightness, seconds per cycle, and number of cycles. The preview shows one cycle. The default rises from 4% to 64% and back over ten seconds, three times.

**Save profile** keeps the settings in this browser on this device. Choose a saved name to reuse it, or save with the same name to update it. **Run on lamp** starts playback on the local server, so you can lock the phone or leave the app. **Run on demo** previews playback with the simulated bulb. Finishing or tapping **Stop profile** restores the starting brightness and power. Manual changes and switching bulbs also end playback. Keep the lamp powered and the server running throughout.

## Sunrise and sunset effects

Select **Sunrise** to fade from dim red-orange to bright warm amber over one minute, then fade back down over the next minute. The bulb switches off at the end. **Sunset** starts at the warm peak and plays the one-minute fade down. With a white-only bulb, the effects change brightness in warm white.

**Stop effect** ends playback and leaves the bulb at its current setting. You can close the app while the relay plays the effect. A pending sunrise timer keeps its start time and takes over when due.

## Sunrise timer

In **Sunrise timer**, choose a local start time and select **Set timer**. The timer runs once at the next occurrence of that time. A timer set for 08:00 starts at 08:00 and leaves the bulb bright at 08:02. Select **Cancel timer** to clear a pending timer or **Stop sunrise** to leave the lamp at its current setting.

The relay uses its system clock and keeps the timer while the app is closed. Keep the relay computer running and awake and the selected bulb powered. Restarting the relay or switching bulbs clears the timer. A sunrise takes over from a running sine profile or H10 session. Changing the light manually during sunrise ends the ramp.

The two-minute effect starts at 1% in deep red-orange and brightens through amber to 100% in warm white. Color-capable lamps use RGB during the ramp, and lamps with adjustable white finish at 2750 K or their closest supported temperature. White-only bulbs use a warm white brightness ramp. Fixed-white bulbs ramp brightness. The RGB values approximate the look of successive dawn colors, and actual light output depends on the bulb. [Artificial dawn measurements](https://doi.org/10.1093/sleep/zsaa082) · [CIE color matching data](https://doi.org/10.25039/CIE.DS.xvudnb9b)

## Polar H10 lamp control

Open Lamplight in Chrome on localhost or a trusted HTTPS origin. On Linux, if the H10 buttons are disabled, launch a separate Chrome instance with `google-chrome --user-data-dir=/tmp/lamplight-chrome --enable-features=WebBluetooth http://127.0.0.1:8765`. Adjust the port to match the running relay. Select the demo bulb or a Gen2+ light and turn its power on. Tap an illustrated mapping under **Polar H10** to start. Select your strap if Chrome opens its Bluetooth chooser.

- **Brightness** uses the score as a percentage and keeps the selected color or white temperature. It is also available on white-only bulbs.
- **Color** keeps the current brightness and moves through blue at low scores, violet in the middle, and amber at high scores.
- **Both** applies the brightness percentage and the color from the same score in one command.
- **Faster pulse** and **Slower pulse** use the change in your pulse from a quiet baseline. They keep the lamp's brightness setting and map the chosen direction from blue through violet and rose to warm coral.

The selected mapping stays active until you switch or stop it. Tap another mapping to switch within the same connection. The first 18 valid beat intervals calibrate the Excitometer and the 19th yields its first lamp target. **Faster pulse** and **Slower pulse** share a quiet baseline after 30 seconds of usable beat intervals. A completed baseline and the Excitometer calibration are reusable while the H10 stays connected. Color modes require a color-capable Gen2+ light or the demo and a relay that supports color streaming.

The **Excitometer** displays a score from 0 to 1 and the latest lamp target. A score of 0.62 requests **62%** when driving brightness. **Brightness limits** in **Settings** clips the percentage at your chosen floor and ceiling. Lamplight processes every RR interval in each notification with the same rolling ten-interval RMSSD and session statistics as ECGaming. While connected, expand **Live ECG** to see a rolling five-second waveform with the latest amplitude in µV. HR, RR, the score, and the ECG samples stay in the tab. [ECGaming scorer](https://github.com/GeorgeFejer91/ECGaming/blob/4412a9edaeb39c93bd6822e0cf20cc517b83f288/src/vendor/affect-tracker/polar-stream.js#L363-L434) · [Polar H10 streams](https://github.com/polarofficial/polar-ble-sdk/blob/master/documentation/products/PolarH10.md)

When a changed target is ready, Lamplight sends it immediately or holds it as the newest target while one command awaits acknowledgment. The relay uses a persistent Shelly RPC WebSocket for writes and status notifications. RGBCCT lights such as the Multicolor Gen3 apply H10 updates directly by default. Other supported light components retain 500 ms for color changes and rising brightness and 650 ms for falling brightness. Use `--rise-ms` and `--fall-ms` to request fades. The relay raises explicit fade values below 500 ms to the tested firmware's minimum. The demo applies each target immediately. [Shelly transitions](https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/RGBCCT/#rgbcctset)

**Stop H10**, a sensor disconnect, or five seconds without a valid RR interval returns manual control and leaves the last lamp setting in place. You can also take over with the power or appearance controls, or with the brightness slider during color-only playback. Gen1 bulbs use the manual controls.

### Pulse color and sexual arousal

Tap **Faster pulse** or **Slower pulse** under **Polar H10** to start Pulse color. Select the strap if Chrome opens its Bluetooth chooser. Lamplight remembers the connected strap until you reload or close the tab. Sit quietly in the posture you plan to use for the first 30 seconds. The lamp holds its existing setting during calibration. Tap either preset during playback to switch directions using the current baseline.

For a custom response, open **Settings** and adjust **Full warmth** before starting H10 control. The cooler end covers changes up to 1 bpm in the chosen direction. Full warmth defaults to 15 bpm for faster pulse and 5 bpm for slower pulse, and can be set from 3 to 40 bpm for each button. The panel displays the signed change in bpm. Lamplight sends only the computed RGB target to the relay.

The H10 can track beat intervals against ECG with good agreement under studied conditions. Heart rate can rise during active sexual activity, where effort also contributes. In controlled studies, erotic audio and images have instead produced brief heart-rate slowing. The direction is worth checking in your own context. [Polar H10 validation](https://www.mdpi.com/1424-8220/22/17/6536) · [Physical-demands review](https://pmc.ncbi.nlm.nih.gov/articles/PMC8917001/) · [Gao et al., audio](https://www.mdpi.com/2076-328x/13/3/273) · [Finke et al., images and exertion](https://doi.org/10.1111/psyp.14254)

One study linked 3-minute changes in ECG-derived HRV to genital response in an inverted U, with a quadratic SDNN model explaining 18% of the variance. The same study found no significant association with self-reported arousal. RMSSD can be estimated from short clean recordings, but its agreement improves with window length, and that validation addresses HRV measurement. The evidence supports interpreting the lamp as feedback on cardiac change in a context you choose. To check whether it tracks your own experience, compare repeated self-ratings in the same posture against quiet and equally engaging nonsexual periods, with the lamp out of view during the comparison. [Lorenz et al., HRV and sexual response](https://doi.org/10.1111/j.1469-8986.2011.01285.x) · [Muñoz et al., short-window HRV](https://pubmed.ncbi.nlm.nih.gov/26414314/) · [Chivers et al., genital response and self-report](https://pmc.ncbi.nlm.nih.gov/articles/PMC2811244/)

### Using the GitHub Pages app

Open the published app in Chrome. The Python relay discovers and controls bulbs on its own local network. Run it on a computer that can reach the lamp, with the exact Pages origin enabled. [Open Lamplight on GitHub Pages](https://georgefejer91.github.io/shelly-bulb-pwa/)

```sh
.venv/bin/python server.py --pages-origin https://georgefejer91.github.io
```

On the relay computer, the default Pages link uses loopback port 8765. Choose **Find lamps**, allow Chrome’s network permission when prompted, select a discovered lamp, and tap **Connect**. For a protected lamp, set up **Device login** in the relay’s localhost window first. The Pages app can then control that selected lamp.

On the same Wi-Fi, Chrome on Android can use the computer’s LAN address. Replace the example address with the relay computer’s LAN IPv4 address.

```sh
.venv/bin/python server.py --pages-origin https://georgefejer91.github.io --lan-relay 192.168.1.20
```

Open the Pages URL on the phone with `?relay=192.168.1.20` and choose **Find lamps**. For a nondefault port, add `&relayPort=8766` and start the relay with `--port 8766`. If Chrome blocks that request, choose **Open on Wi-Fi** or visit `http://192.168.1.20:8765/` directly for lamp discovery and control. Both links require the phone to reach that address and port through the local network and the computer's firewall. Web Bluetooth for the Polar H10 requires HTTPS on the phone. [Chrome local network access](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access) · [Chrome Web Bluetooth](https://developer.chrome.com/docs/capabilities/bluetooth)

#### Set up a Gen3 bulb with Bluetooth

In Chrome, choose **Find lamps → Set up with Bluetooth** on the Pages app, then select your Shelly Duo Bulb Gen3 or Multicolor Bulb Gen3 in the browser chooser. If the bulb is new and its setup window has expired, power it off and back on to reopen that window. For an already configured bulb, Bluetooth RPC and pairing must be available to use the chooser. You can also find an already connected bulb using the Wi-Fi list.

If prompted, enter your 2.4 GHz network name and password and choose **Join Wi-Fi**. Lamplight sends the settings directly to the chosen bulb over Bluetooth. Once it joins, Lamplight looks for that same bulb on Wi-Fi and connects through the local relay. Use the current relay from this repository on the bulb’s network and allow Chrome’s local network permission if prompted. If the bulb joins before the relay can see it, choose **Search Wi-Fi again**. [Shelly Bluetooth RPC and pairing](https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/BLE/) · [Shelly Wi-Fi setup](https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/WiFi/)

## Use from a phone

Keep Lamplight running on a computer that can reach the bulb. Phone installation requires an HTTPS address that the phone trusts. If you already have HTTPS on your LAN, you can reverse proxy that origin to `http://127.0.0.1:8765`, preserve the incoming `Host`, forward WebSocket upgrades for `/api/sliders` and `/api/brightness`, and start Lamplight with `--origin https://your-local-name`.

You can also serve HTTPS directly. This example uses a certificate for the computer’s LAN IP. If using a local CA such as [mkcert](https://github.com/FiloSottile/mkcert#mobile-devices), install its **public root certificate** on your phone first. The certificate pair below belongs on the computer running the server.

```sh
.venv/bin/python server.py --bind 0.0.0.0 --port 8765 \
  --origin https://192.168.1.20:8765 --cert lamplight.pem --key lamplight-key.pem
```

Replace the example IP with the host address on the certificate. Open that HTTPS address on the phone and select **Install app**. On iPhone, use **Share → Add to Home Screen**. To use the GitHub Pages app with this HTTPS relay, add `--pages-origin https://georgefejer91.github.io` to the command and open the Pages URL with `?relay=https%3A%2F%2F192.168.1.20%3A8765`. The phone must trust the relay certificate. Use a trusted network, since anyone who can reach the Lamplight server can control the connected bulb. [Browser installation requirements](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)

## Bulb compatibility

| Bulb | Controls |
| --- | --- |
| Shelly Vintage | Power and brightness |
| Shelly Duo and Duo Bulb Gen3 | Power, brightness and white temperature |
| Shelly Bulb, Bulb Duo RGBW and Multicolor Bulb Gen3 | Power, brightness, white temperature and RGB color |

Gen1 support uses the documented bulb model IDs and `/light/0`. Gen2+ support detects the bulb’s light component. [Shelly Gen1 API](https://shelly-api-docs.shelly.cloud/gen1/) · [Duo Bulb Gen3](https://shelly-api-docs.shelly.cloud/gen2/Devices/Gen3/ShellyDuoBulbG3/) · [Multicolor Bulb Gen3](https://shelly-api-docs.shelly.cloud/gen2/Devices/Gen3/ShellyRGBCCTBulbG3/)
