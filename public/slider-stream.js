// The relay acknowledges a device write. The UI keeps just the newest waiting position.
export class SliderStream {
  constructor(relay) {
    this.url = new URL("/api/sliders", relay);
    this.url.protocol = this.url.protocol === "https:" ? "wss:" : "ws:";
    this.retryAfter = 0;
  }

  warm(state, reselected = false) {
    if (reselected || (this.socket && this.address !== state?.address)) {
      this.close();
      this.retryAfter = 0;
    }
    if (!state?.sliderStream || document.hidden || this.socket || Date.now() < this.retryAfter) return;
    this.address = state.address;
    let socket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.retryAfter = Date.now() + 10000;
      return;
    }
    this.socket = socket;
    socket.onmessage = event => {
      if (socket !== this.socket) return;
      const frame = JSON.parse(event.data);
      if (frame.type === "ready" && frame.address === this.address) this.ready = true;
      else if (frame.type === "ack" && this.pending) {
        clearTimeout(this.timer);
        const done = this.pending;
        this.pending = null;
        done.resolve(frame);
      } else {
        this.close(frame.message || "The selected lamp changed. Refresh its status.");
      }
    };
    socket.onclose = () => {
      if (socket === this.socket) this.close();
    };
  }

  send(patch) {
    if (!this.ready || this.socket?.readyState !== WebSocket.OPEN || this.pending) return null;
    const target = {};
    if ("brightness" in patch) target.brightness = patch.brightness;
    if ("temperature" in patch) target.temperature = patch.temperature;
    if (!Object.keys(target).length || Object.keys(patch).some(k => !(k in target)
        && !(k === "mode" && patch.mode === "white" && "temperature" in target))) return null;
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject };
      this.timer = setTimeout(() => this.close("The lamp did not acknowledge the slider setting."), 5500);
      try {
        this.socket.send(JSON.stringify(target));
      } catch {
        this.close();
      }
    });
  }

  close(message = "The slider connection closed. Refresh the lamp status.") {
    clearTimeout(this.timer);
    this.pending?.reject(new Error(message));
    this.pending = null;
    const socket = this.socket;
    this.socket = null;
    this.ready = false;
    this.retryAfter = Date.now() + 2000;
    socket?.close();
  }
}
