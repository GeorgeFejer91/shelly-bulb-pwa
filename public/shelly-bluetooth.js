const SERVICE = "5f6d4f53-5f52-5043-5f53-56435f49445f";
const DATA = "5f6d4f53-5f52-5043-5f64-6174615f5f5f";
const TX = "5f6d4f53-5f52-5043-5f74-785f63746c5f";
const RX = "5f6d4f53-5f52-5043-5f72-785f63746c5f";
const BULBS = new Map([
  ["DuoBulbG3", "Shelly Duo Bulb Gen3"],
  ["RGBCTBulbG3", "Shelly Multicolor Bulb Gen3"],
  ["RGBCCTBulbG3", "Shelly Multicolor Bulb Gen3"],
]);
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const SOURCE = "lamplight";
const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));

class BluetoothRpcError extends Error {}

async function untilAborted(signal, run) {
  signal.throwIfAborted();
  let abort;
  try {
    const cancelled = new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    });
    return await Promise.race([cancelled, run()]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

async function connectRpc(device, signal) {
  const gatt = await device.gatt.connect();
  if (signal.aborted) gatt.disconnect();
  signal.throwIfAborted();
  const service = await gatt.getPrimaryService(SERVICE);
  const data = await service.getCharacteristic(DATA);
  const tx = await service.getCharacteristic(TX);
  const rx = await service.getCharacteristic(RX);
  const disconnected = new AbortController();
  device.addEventListener("gattserverdisconnected", () => disconnected.abort(), { once: true, signal });
  let id = 0;

  async function exchange(method, params, operation) {
    const request = encoder.encode(JSON.stringify({ id: ++id, src: SOURCE, method, params }));
    const length = new DataView(new ArrayBuffer(4));
    length.setUint32(0, request.length);
    await tx.writeValueWithResponse(length);
    // 20-byte writes fit the minimum BLE MTU, including for non-ASCII Wi-Fi names.
    for (let offset = 0; offset < request.length; offset += 20) {
      operation.throwIfAborted();
      await data.writeValueWithResponse(request.subarray(offset, offset + 20));
    }

    for (;;) {
      operation.throwIfAborted();
      const length = await rx.readValue();
      if (length.byteLength !== 4) throw new Error("The bulb sent an invalid Bluetooth reply.");
      const size = length.getUint32(0);
      if (!size) {
        await pause(120);
        continue;
      }
      if (size > 8192) throw new Error("The bulb sent an oversized Bluetooth reply.");
      const frame = new Uint8Array(size);
      for (let offset = 0; offset < size;) {
        operation.throwIfAborted();
        const chunk = await data.readValue();
        if (!chunk.byteLength || chunk.byteLength > size - offset) {
          throw new Error("The bulb sent an incomplete Bluetooth reply.");
        }
        frame.set(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength), offset);
        offset += chunk.byteLength;
      }
      const reply = JSON.parse(decoder.decode(frame));
      if (reply.id !== id || (reply.dst && reply.dst !== SOURCE)) continue;
      if (reply.error) throw new BluetoothRpcError();
      if (Object.hasOwn(reply, "result")) return reply.result;
    }
  }

  return async (method, params) => {
    const timeout = AbortSignal.timeout(method === "Shelly.GetDeviceInfo" ? 20000 : 5000);
    const operation = AbortSignal.any([signal, disconnected.signal, timeout]);
    try {
      return await untilAborted(operation, () => exchange(method, params, operation));
    } catch (error) {
      if (timeout.aborted) gatt.disconnect();
      throw error;
    }
  };
}

export function setupShellyBluetooth({ api, connect }) {
  const byId = (id) => document.getElementById(id);
  const open = byId("open-bluetooth");
  const dialog = byId("bluetooth-dialog");
  const form = byId("bluetooth-form");
  const choose = byId("choose-bluetooth-bulb");
  const fields = byId("wifi-fields");
  const ssidInput = byId("wifi-ssid");
  const passwordInput = byId("wifi-password");
  const retry = byId("retry-wifi-handoff");
  const status = byId("bluetooth-status");
  let session;

  function reset() {
    session?.controller.abort();
    session?.device?.gatt.disconnect();
    session = null;
    form.reset();
    fields.hidden = true;
    retry.hidden = true;
    choose.disabled = false;
    status.textContent = "";
  }

  function active(current) {
    return dialog.open && session === current;
  }

  async function handoff(current) {
    const { signal } = current.controller;
    retry.hidden = true;
    status.textContent = current.address
      ? "Bulb is on Wi-Fi. Connecting through the Lamplight relay…"
      : "Looking for this bulb on the relay’s network…";
    try {
      // The bulb may take a few seconds to advertise its new Wi-Fi address.
      for (let attempt = 0; attempt < 3; attempt++) {
        const { bulbs } = await api("/api/discovery", {}, signal);
        if (!active(current)) return;
        const match = bulbs.find(bulb => bulb.id?.toLowerCase() === current.id)
          // Older relays report only the IP address and name.
          || bulbs.find(bulb => current.address && !bulb.id && bulb.address === current.address);
        if (match) {
          dialog.close();
          await connect({ address: match.address });
          return;
        }
        if (attempt < 2) await pause(2200);
      }
      if (!active(current)) return;
      status.textContent = current.address
        ? "Bulb is on Wi-Fi. The relay couldn’t find it. Check that the relay is on the same network and try again."
        : "The relay hasn’t found the bulb. Check the Wi-Fi name and password or search the network again.";
    } catch (error) {
      if (!active(current)) return;
      status.textContent = current.address ? `Bulb is on Wi-Fi. ${error.message}` : error.message;
    } finally {
      if (active(current)) {
        retry.hidden = false;
        choose.disabled = false;
        fields.disabled = false;
        if (document.activeElement === document.body) retry.focus();
      }
    }
  }

  async function selectBulb() {
    reset();
    const current = { controller: new AbortController() };
    session = current;
    choose.disabled = true;
    status.textContent = "Choose your Shelly bulb in Chrome.";
    try {
      current.device = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: "Shelly" }, { namePrefix: "shelly" }, { services: [SERVICE] }],
        optionalServices: [SERVICE],
      });
      if (!active(current)) return;
      status.textContent = "Connecting to the bulb over Bluetooth…";
      current.rpc = await connectRpc(current.device, current.controller.signal);
      const info = await current.rpc("Shelly.GetDeviceInfo");
      if (!active(current)) return;
      const model = info.gen === 3 && BULBS.get(info.app);
      if (!model || typeof info.id !== "string" || !info.id) {
        status.textContent = "Choose a Shelly Duo Bulb Gen3 or Multicolor Bulb Gen3.";
        current.device.gatt.disconnect();
        return;
      }
      current.id = info.id.toLowerCase();
      const wifi = await current.rpc("WiFi.GetStatus");
      if (!active(current)) return;
      if (wifi.sta_ip) {
        current.address = wifi.sta_ip;
        current.device.gatt.disconnect();
        await handoff(current);
        return;
      }
      status.textContent = `${model} is ready. Enter the 2.4 GHz Wi-Fi network for the bulb.`;
      fields.disabled = false;
      fields.hidden = false;
      ssidInput.focus();
    } catch (error) {
      if (!active(current)) return;
      current.device?.gatt.disconnect();
      status.textContent = !current.device && error.name === "NotFoundError"
        ? "No bulb selected. Turn on Bluetooth and try again."
        : "Couldn’t open Bluetooth setup. Use the bulb’s setup window or enable Bluetooth RPC and pairing on an existing bulb.";
    } finally {
      if (active(current)) {
        choose.disabled = false;
        if (document.activeElement === document.body) choose.focus();
      }
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const current = session;
    if (!current?.rpc || fields.hidden || fields.disabled) return;
    const ssid = ssidInput.value;
    const pass = passwordInput.value;
    if (encoder.encode(ssid).length > 32 || encoder.encode(pass).length > 64) {
      status.textContent = "Use a Wi-Fi name of up to 32 bytes and a password of up to 64 bytes.";
      return;
    }
    passwordInput.value = "";
    choose.disabled = true;
    fields.disabled = true;
    retry.hidden = true;
    status.textContent = "Sending Wi-Fi settings to the bulb…";
    const { signal } = current.controller;
    try {
      const result = await current.rpc("WiFi.SetConfig", { config: { sta: { ssid, pass, enable: true } } });
      if (!active(current)) return;
      if (result?.restart_required) {
        status.textContent = "Wi-Fi settings sent. Restart the bulb, then search the network again.";
        retry.hidden = false;
        fields.hidden = true;
        return;
      }
      status.textContent = "Waiting for the bulb to join Wi-Fi…";
      const deadline = performance.now() + 12000;
      do {
        await pause(900);
        signal.throwIfAborted();
        const wifi = await current.rpc("WiFi.GetStatus");
        if (wifi.sta_ip && wifi.ssid === ssid) current.address = wifi.sta_ip;
      } while (!current.address && performance.now() < deadline);
    } catch (error) {
      if (!active(current)) return;
      if (error instanceof BluetoothRpcError) {
        status.textContent = "The bulb rejected the Wi-Fi settings. Check the network name and password.";
        fields.disabled = false;
        passwordInput.focus();
        return;
      }
      // The bulb can drop Bluetooth while applying Wi-Fi settings.
    } finally {
      if (active(current)) {
        choose.disabled = false;
        fields.disabled = false;
      }
    }
    if (!active(current)) return;
    if (current.address || !current.device.gatt.connected) {
      fields.hidden = true;
      current.device.gatt.disconnect();
    }
    choose.disabled = true;
    fields.disabled = true;
    await handoff(current);
  });

  open.hidden = false;
  open.addEventListener("click", () => {
    dialog.showModal();
    void selectBulb();
  });
  choose.addEventListener("click", () => { void selectBulb(); });
  retry.addEventListener("click", () => {
    choose.disabled = true;
    fields.disabled = true;
    void handoff(session);
  });
  dialog.addEventListener("close", () => { if (!dialog.open) reset(); });
  window.addEventListener("pagehide", () => {
    if (dialog.open) dialog.close();
    reset();
  });
}
