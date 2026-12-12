"""Client for the local HTTP APIs on Shelly bulbs."""

import ipaddress
import json
import re
import subprocess
from urllib.parse import urlencode


class BulbError(Exception):
    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


LOCAL_NETWORKS = tuple(map(ipaddress.IPv4Network, (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16",
)))
GEN1_MODELS = {
    "SHBLB-1": ("Shelly Bulb", (3000, 6500), True),
    "SHCB-1": ("Shelly Bulb Duo RGBW", (3000, 6500), True),
    "SHBDUO-1": ("Shelly Duo", (2700, 6500), False),
    "SHVIN-1": ("Shelly Vintage", None, False),
}
COMPONENTS = {
    "rgbcct": "RGBCCT", "cct": "CCT", "rgbw": "RGBW", "rgb": "RGB", "light": "Light",
}
MODEL_NAMES = {
    "DuoBulbG3": "Shelly Duo Bulb Gen3",
    "RGBCTBulbG3": "Shelly Multicolor Bulb Gen3",
    "RGBCCTBulbG3": "Shelly Multicolor Bulb Gen3",
}


def validate_settings(address, username, password):
    message = "Enter the bulb’s local IPv4 address, such as 192.168.1.42."
    if not isinstance(address, str):
        raise BulbError(message, 400)
    try:
        ip = ipaddress.IPv4Address(address.strip())
    except ValueError as exc:
        raise BulbError(message, 400) from exc
    if not any(ip in network for network in LOCAL_NETWORKS):
        raise BulbError(message, 400)
    if (
        not isinstance(username, str) or not isinstance(password, str)
        or len(username) > 80 or len(password) > 200 or ":" in username
        or any(ord(char) < 32 or ord(char) == 127 for char in username + password)
    ):
        raise BulbError("Enter a valid bulb username and password.", 400)
    return str(ip), username.strip() or "admin", password


def validate_patch(patch, limits, color_supported):
    if not isinstance(patch, dict) or not patch or patch.keys() - {
        "on", "brightness", "mode", "temperature", "color"
    }:
        raise BulbError("Invalid light setting.", 400)
    if "on" in patch and type(patch["on"]) is not bool:
        raise BulbError("Power must be on or off.", 400)
    if "brightness" in patch and not integer_between(patch["brightness"], 0, 100):
        raise BulbError("Brightness must be between 0% and 100%.", 400)
    if "temperature" in patch and (
        not limits or not integer_between(patch["temperature"], *limits)
    ):
        raise BulbError("This temperature is outside the bulb’s range.", 400)
    if "color" in patch and (
        not color_supported or not isinstance(patch["color"], str)
        or not re.fullmatch(r"#[\da-fA-F]{6}", patch["color"], re.ASCII)
    ):
        raise BulbError("This bulb setting requires a supported RGB color.", 400)
    if "mode" in patch and not (
        (patch["mode"] == "white" and limits) or (patch["mode"] == "color" and color_supported)
    ):
        raise BulbError("This bulb has no such light mode.", 400)
    if (
        ("temperature" in patch and patch.get("mode") == "color")
        or ("color" in patch and patch.get("mode") == "white")
        or ("temperature" in patch and "color" in patch)
    ):
        raise BulbError("Choose either white temperature or color.", 400)
    patch = dict(patch)
    if "temperature" in patch:
        patch["mode"] = "white"
    if "color" in patch:
        patch["mode"] = "color"
        patch["color"] = patch["color"].lower()
    return patch


def integer_between(value, low, high):
    return type(value) is int and low <= value <= high


class DemoBulb:
    def set_wave_level(self, on, brightness):
        self.update({"on": on, "brightness": brightness})

    def set_daylight(self, patch, state):
        self.update(patch)

    address = None

    def __init__(self):
        self.state = {
            "name": "Demo bulb", "address": None, "demo": True,
            "on": True, "brightness": 65, "mode": "white",
            "temperature": 3200, "temperatureRange": (2700, 6500), "color": "#ff9163",
        }

    def read(self):
        return dict(self.state)

    def update(self, patch):
        validated = validate_patch(patch, self.state["temperatureRange"], self.state["color"] is not None)
        self.state.update(validated)
        return self.read()


class ShellyBulb:
    def slider_params(self, patch):
        component = self.info[1]
        params = {"id": 0}
        # RGBCCT.Set applies manual levels directly when its optional fade is omitted.
        if component == "CCT":
            params["transition_duration"] = 0.5
        if "brightness" in patch:
            params["brightness"] = patch["brightness"]
        if "temperature" in patch:
            params["ct"] = patch["temperature"]
            if component == "RGBCCT":
                params["mode"] = "cct"
        return params

    def set_wave_level(self, on, brightness):
        if self.info is None:
            self.identify()
        component = self.info[1]
        if component:
            self.rpc(f"{component}.Set", {"id": 0, "on": on, "brightness": brightness,
                                         "transition_duration": 0.5})
        else:
            self.update({"on": on, "brightness": brightness})

    def __init__(self, address, username="admin", password=""):
        self.address, self.username, self.password = validate_settings(address, username, password)
        self.info = None

    def request(self, path, frame=None):
        # curl supports both Gen1 Basic and Gen2+ SHA-256 Digest authentication.
        # Pass credentials over stdin so they never appear in the process arguments.
        command = [
            "curl", "-q", "--silent", "--show-error", "--noproxy", "*",
            "--connect-timeout", "2", "--max-time", "3", "--max-filesize", "131072",
            "--write-out", "\n%{http_code}",
        ]
        config = ""
        if self.password:
            command.extend(("--anyauth", "--config", "-"))
            credentials = json.dumps(f"{self.username}:{self.password}", ensure_ascii=False)
            config = f"user = {credentials}\n"
        if frame is not None:
            command.extend(("--json", json.dumps(frame)))
        command.append(f"http://{self.address}{path}")

        try:
            result = subprocess.run(
                command, input=config.encode(), capture_output=True, timeout=4, check=False,
            )
        except FileNotFoundError as exc:
            raise BulbError("Install curl on the computer running Lamplight.") from exc
        except subprocess.TimeoutExpired as exc:
            raise BulbError("The bulb took too long to respond. Check its power and Wi-Fi.") from exc

        body, _, code = result.stdout.rpartition(b"\n")
        if result.returncode:
            raise BulbError("The bulb is unreachable. Check its IP address, power and Wi-Fi.")
        if code == b"401":
            raise BulbError("The bulb requires a valid device username and password.")
        if code != b"200":
            raise BulbError("The device did not respond to the expected Shelly API.")
        try:
            data = json.loads(body)
        except (ValueError, UnicodeError) as exc:
            raise BulbError("The address did not return a Shelly API response.") from exc
        if not isinstance(data, dict):
            raise BulbError("The device returned an unexpected response.")
        return data

    def rpc(self, method, params=None):
        frame = {"id": 1, "method": method}
        if params is not None:
            frame["params"] = params
        response = self.request("/rpc", frame)
        if "error" in response:
            raise BulbError("The bulb rejected this setting.")
        if "result" in response:
            return response["result"]
        if "params" in response:  # Older firmware and some documented responses use params.
            return response["params"]
        raise BulbError("The bulb returned an incomplete RPC response.")

    def identify(self):
        info = self.request("/shelly")
        if type(info.get("gen")) is int and info["gen"] >= 2:
            status = self.rpc("Shelly.GetStatus")
            if not isinstance(status, dict):
                raise BulbError("The bulb returned an unexpected status.")
            for key, component in COMPONENTS.items():
                if f"{key}:0" not in status:
                    continue
                limits = (2700, 6500) if key in {"cct", "rgbcct"} else None
                if limits:
                    config = self.rpc(f"{component}.GetConfig", {"id": 0})
                    configured = config.get("ct_range") if isinstance(config, dict) else None
                    if (
                        isinstance(configured, list) and len(configured) == 2
                        and all(integer_between(value, 1000, 10000) for value in configured)
                        and configured[0] < configured[1]
                    ):
                        limits = tuple(configured)
                name = info.get("name")
                if not isinstance(name, str) or not name.strip():
                    app = info.get("app")
                    name = MODEL_NAMES.get(app, "Shelly bulb") if isinstance(app, str) else "Shelly bulb"
                self.info = (name, component, limits, key in {"rgb", "rgbw", "rgbcct"})
                return
        model = info.get("type")
        if isinstance(model, str) and model in GEN1_MODELS:
            name, limits, color = GEN1_MODELS[model]
            self.info = (name, None, limits, color)
            return
        raise BulbError("This address does not identify a supported Shelly light.")

    def state_from(self, light):
        name, component, limits, color_supported = self.info
        power_key = "output" if component else "ison"
        if not isinstance(light, dict) or type(light.get(power_key)) is not bool:
            raise BulbError("The bulb returned an incomplete light status.")
        mode = "white"
        if light.get("mode") in ("rgb", "color") or (color_supported and not limits):
            mode = "color"
        target = light.get("transition")
        if isinstance(target, dict) and isinstance(target.get("target"), dict):
            light = light | target["target"]
        brightness = light.get("gain" if not component and mode == "color" else "brightness")
        if not integer_between(brightness, 0, 100):
            raise BulbError("The bulb returned an invalid brightness level.")
        temperature = None
        if limits:
            temperature = light.get("ct" if component else "temp")
            if not integer_between(temperature, *limits):
                temperature = (limits[0] + limits[1]) // 2

        color = None
        if color_supported:
            rgb = light.get("rgb") if component else [light.get(c) for c in ("red", "green", "blue")]
            if isinstance(rgb, list) and len(rgb) == 3 and all(integer_between(c, 0, 255) for c in rgb):
                color = "#" + "".join(f"{channel:02x}" for channel in rgb)
            else:
                color = "#ffffff"

        return {
            "name": name, "address": self.address, "demo": False, "on": light[power_key],
            "brightness": brightness, "mode": mode, "temperature": temperature,
            "temperatureRange": limits, "color": color,
        }

    def read(self):
        if self.info is None:
            self.identify()
        try:
            component = self.info[1]
            light = self.rpc(f"{component}.GetStatus", {"id": 0}) if component else self.request("/light/0")
            return self.state_from(light)
        except BulbError:
            self.info = None
            raise

    def update(self, patch):
        if self.info is None:
            self.identify()
        _, component, limits, color_supported = self.info
        patch = validate_patch(patch, limits, color_supported)
        if component:
            if patch.keys() <= {"brightness", "mode", "temperature"} and (
                "temperature" in patch or patch.keys() == {"brightness"}
            ):
                params = self.slider_params(patch)
            else:
                params = self._rpc_settings(patch)
            if len(params) > 1:
                self.rpc(f"{component}.Set", params)
            return self.read()

        state = self.read()  # Gen1 uses gain in color mode and brightness in white mode.
        return self._update_gen1(patch, state, patch.get("mode", state["mode"]))

    def set_daylight(self, patch, state):
        if self.info is None:
            self.identify()
        _, component, limits, color_supported = self.info
        patch = validate_patch(patch, limits, color_supported)
        if not component:
            self._update_gen1(patch, state, patch.get("mode", state["mode"]))
            return
        params = self._rpc_settings(patch)
        params["transition_duration"] = 0.5
        self.rpc(f"{component}.Set", params)

    def _rpc_settings(self, patch):
        component = self.info[1]
        params = {"id": 0}
        for setting in ("on", "brightness"):
            if setting in patch:
                params[setting] = patch[setting]
        if "mode" in patch and component == "RGBCCT":
            params["mode"] = "rgb" if patch["mode"] == "color" else "cct"
        if "temperature" in patch:
            params["ct"] = patch["temperature"]
        if "color" in patch:
            params["rgb"] = list(bytes.fromhex(patch["color"][1:]))
            if component == "RGBW":
                params["white"] = 0
        return params

    def _update_gen1(self, patch, state, mode):
        params = {}
        if "on" in patch:
            params["turn"] = "on" if patch["on"] else "off"
        if "mode" in patch and state["color"] is not None:
            params["mode"] = mode
        if "brightness" in patch:
            params["gain" if mode == "color" else "brightness"] = patch["brightness"]
        if "temperature" in patch:
            params["temp"] = patch["temperature"]
        if "color" in patch:
            params.update(zip(("red", "green", "blue"), bytes.fromhex(patch["color"][1:])))
            params.update(white=0, effect=0)
        if not params:
            return state
        return self.state_from(self.request("/light/0?" + urlencode(params)))
