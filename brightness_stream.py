"""Browser lamp streams with one acknowledged Shelly write at a time."""

import hashlib
import json
import secrets
import threading
from concurrent.futures import Future

from websockets.datastructures import Headers
from websockets.exceptions import ConnectionClosed, WebSocketException
from websockets.http11 import Request
from websockets.server import ServerProtocol
from websockets.sync.client import connect
from websockets.sync.server import ServerConnection

from shelly import BulbError, DemoBulb, validate_patch


def accept(handler):
    """Continue the validated HTTP upgrade on the existing HTTP(S) socket."""
    protocol = ServerProtocol(max_size=256)
    request = Request(handler.path, Headers(handler.headers.items()))
    protocol.receive_data(request.serialize())
    event, = protocol.events_received()
    handler.connection.settimeout(None)
    client = ServerConnection(handler.connection, protocol, max_queue=1, close_timeout=1)
    client.process_event(event)
    try:
        client.handshake(timeout=3)
    except Exception:
        client.close_socket()
        raise
    client.start_keepalive()
    return client


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


class ShellyStream:
    def __init__(self, bulb, client, push_state=True):
        self.bulb = bulb
        self.client = client
        self.push_state = push_state
        self.component = bulb.info[1]
        self.key = self.component.lower() + ":0"
        self.src = "lamplight-" + secrets.token_hex(4)
        self.sequence = 0
        self.challenge = None
        self.nonce_count = 0
        self.pending = None
        self.light = {}
        self.socket = connect(f"ws://{bulb.address}/rpc", proxy=None, compression=None,
                              open_timeout=3, close_timeout=1, max_size=131072)
        self.reader = threading.Thread(target=self.receive, daemon=True)
        self.reader.start()

    def close(self):
        self.socket.close()
        self.reader.join(timeout=2)

    def receive(self):
        try:
            for data in self.socket:
                frame = json.loads(data)
                if frame.get("method") in ("NotifyStatus", "NotifyFullStatus"):
                    fields = frame.get("params", {}).get(self.key)
                    if isinstance(fields, dict):
                        if frame["method"] == "NotifyFullStatus":
                            self.light.clear()
                        elif "transition" not in fields and fields.keys() & {"brightness", "rgb", "ct"}:
                            self.light.pop("transition", None)
                        self.light.update(fields)
                        if "output" in self.light and "brightness" in self.light:
                            self.publish_state()
                elif self.pending and frame.get("id") == self.sequence:
                    if self.pending_method.endswith(".GetStatus") and "error" not in frame:
                        self.light = frame.get("result", frame.get("params"))
                        self.publish_state()
                    if not self.pending.done():
                        self.pending.set_result(frame)
        except (ConnectionClosed, ValueError, TypeError, AttributeError, BulbError, OSError):
            pass
        finally:
            pending = self.pending
            if pending and not pending.done():
                pending.set_exception(BulbError("Lost the bulb connection."))
            self.client.close(1011, "Bulb connection closed.")

    def publish_state(self):
        if self.push_state:
            state = self.bulb.state_from(self.light)
            self.client.send(json.dumps({"type": "state", "state": state}))

    def auth(self):
        realm = self.challenge["realm"]
        nonce = self.challenge["nonce"]
        self.nonce_count += 1
        nc = f"{self.nonce_count:08x}"
        cnonce = secrets.randbits(30)
        ha1 = digest(f"{self.bulb.username}:{realm}:{self.bulb.password}")
        ha2 = digest("dummy_method:dummy_uri")
        return {"realm": realm, "username": self.bulb.username, "nonce": nonce, "nc": nc,
                "cnonce": cnonce, "algorithm": "SHA-256",
                "response": digest(f"{ha1}:{nonce}:{nc}:{cnonce}:auth:{ha2}")}

    def call(self, operation, params):
        method = f"{self.component}.{operation}"
        for attempt in range(2):
            self.sequence += 1
            frame = {"src": self.src, "id": self.sequence, "method": method, "params": params}
            if self.challenge:
                frame["auth"] = self.auth()
            result = Future()
            self.pending_method = method
            self.pending = result
            self.socket.send(json.dumps(frame))
            reply = result.result(timeout=4)
            if "error" not in reply and ("result" in reply or "params" in reply):
                return reply.get("result", reply.get("params"))
            error = reply.get("error", {})
            if not isinstance(error, dict) or error.get("code") != 401:
                raise BulbError("The bulb rejected a light stream command.")
            if attempt or not self.bulb.password:
                raise BulbError("Check the bulb login in the local Lamplight app.")
            challenge = json.loads(error["message"])
            if (not isinstance(challenge, dict) or challenge.get("algorithm") != "SHA-256"
                    or not isinstance(challenge.get("realm"), str)
                    or type(challenge.get("nonce")) not in (int, str)):
                raise BulbError("The bulb returned an unsupported login challenge.")
            self.challenge = challenge
            self.nonce_count = 0


def serve_sliders(server, client, bulb, bulb_ws, state):
    client.send(json.dumps({"type": "ready", "address": state["address"]}))
    for data in client:
        target = json.loads(data)
        if (not isinstance(data, str) or not isinstance(target, dict) or not target
                or target.keys() - {"brightness", "temperature"}):
            raise BulbError("Expected a brightness or temperature slider setting.")
        patch = validate_patch(target, state["temperatureRange"], state["color"] is not None)
        with server.lock:
            if server.bulb is not bulb:
                raise BulbError("The selected bulb changed. Refresh the connection.")
            server.end_stream()
            restored = server.player.original if server.player.cancel else {}
            server.player.finish()
            if bulb_ws:
                params = bulb.slider_params(patch)
                bulb_ws.call("Set", params)
            else:
                bulb.update(patch)
            server.sunrise.stop_playback()
            client.send(json.dumps({"type": "ack", "patch": restored | patch, "sine": server.player.status}))


def serve_stream(handler, manual=False):
    server = handler.server
    try:
        client = accept(handler)
    except (OSError, ValueError, WebSocketException):
        return
    bulb_ws = None
    try:
        with server.lock:
            if not manual and server.player.cancel:
                raise BulbError("Stop the sine profile before starting H10 control.")
            if not manual and server.stream is not None:
                raise BulbError("Another brightness session is active.")
            if not manual:
                server.stream = client
            bulb = server.bulb
            if isinstance(bulb, DemoBulb):
                state = bulb.read()
            else:
                if bulb.info is None:
                    bulb.identify()
                if not bulb.info[1]:
                    raise BulbError("H10 control requires a Gen2+ light or the demo bulb.")
                bulb_ws = ShellyStream(bulb, client, push_state=not manual)
                state = bulb.state_from(bulb_ws.call("GetStatus", {"id": 0}))
            if not manual:
                server.sunrise.stop_playback()
        if manual:
            serve_sliders(server, client, bulb, bulb_ws, state)
            return
        client.send(json.dumps({"type": "ready", "brightness": state["brightness"]}))
        for data in client:
            target = json.loads(data)
            if (not isinstance(data, str) or not isinstance(target, dict) or not target
                    or target.keys() - {"brightness", "color"}):
                raise BulbError("Expected a brightness or color target.")
            patch = validate_patch(target, state["temperatureRange"], state["color"] is not None)
            with server.lock:
                if server.stream is not client:
                    break
                if any(state[key] != value for key, value in patch.items()):
                    if bulb_ws:
                        params = bulb.rpc_settings(patch)
                        dimming = patch.get("brightness", state["brightness"]) < state["brightness"]
                        fade = server.fall_seconds if dimming else server.rise_seconds
                        # RGBCCT applies levels directly when its optional fade is omitted.
                        if fade is None and bulb_ws.component != "RGBCCT":
                            fade = 0.65 if dimming else 0.5
                        if fade is not None:
                            params["transition_duration"] = max(0.5, fade)
                        bulb_ws.call("Set", params)
                    else:
                        bulb.update(target)
                    state.update(patch)
                client.send(json.dumps({"type": "ack", **patch}))
    except ConnectionClosed:
        pass
    except (BulbError, TimeoutError, OSError, WebSocketException, KeyError, TypeError, ValueError) as exc:
        message = str(exc) if isinstance(exc, BulbError) else "Light stream failed. Check the bulb connection."
        try:
            client.send(json.dumps({"type": "error", "message": message}))
        except ConnectionClosed:
            pass
    finally:
        with server.lock:
            if server.stream is client:
                server.stream = None
        client.close()
        if bulb_ws:
            bulb_ws.close()
