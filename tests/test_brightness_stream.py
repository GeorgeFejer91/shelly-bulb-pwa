"""Loopback tests of the browser and bulb WebSocket protocols."""
import json
import secrets
import threading
import unittest
from unittest.mock import patch

from websockets.exceptions import ConnectionClosed, InvalidStatus
from websockets.sync.client import connect
from websockets.sync.server import serve

from brightness_stream import digest
from server import Server
from shelly import BulbError, DemoBulb, ShellyBulb


class StreamTest(unittest.TestCase):
    def setUp(self):
        self.bulb = ShellyBulb("192.168.1.42", password=secrets.token_urlsafe())
        self.bulb.info = ("Fixture", "RGBCCT", (2700, 6500), True)
        self.server = Server("127.0.0.1", 0, self.bulb, None, "https://example.github.io")
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.url = f"ws://127.0.0.1:{self.server.server_port}/api/brightness"
        self.origin = f"http://127.0.0.1:{self.server.server_port}"

    def test_signed_commands_and_unsolicited_status(self):
        self.server.rise_seconds = 0.28
        self.server.fall_seconds = 0.65
        calls = []

        def fixture(ws):
            for data in ws:
                call = json.loads(data)
                self.assertTrue(call["src"])
                reply = {"id": call["id"]}
                if "auth" not in call:
                    challenge = {"realm": "fixture", "algorithm": "SHA-256", "nonce": "opaque"}
                    reply["error"] = {"code": 401, "message": json.dumps(challenge)}
                else:
                    auth = call["auth"]
                    ha1 = digest("admin:fixture:" + self.bulb.password)
                    ha2 = digest("dummy_method:dummy_uri")
                    nc = f"{len(calls) + 1:08x}"
                    self.assertEqual(auth["nc"], nc)
                    self.assertEqual(auth["response"], digest(f"{ha1}:opaque:{nc}:{auth['cnonce']}:auth:{ha2}"))
                    calls.append((call["method"], call["params"]))
                    if call["method"] == "RGBCCT.GetStatus":
                        reply["result"] = {"output": True, "brightness": 55, "ct": 3200}
                    else:
                        reply["result"] = None
                ws.send(json.dumps(reply))
                if call["method"] == "RGBCCT.Set":
                    ws.send(json.dumps({"method": "NotifyStatus", "params": {"rgbcct:0": {
                        "brightness": call["params"]["brightness"], "ct": 3300}}}))

        with serve(fixture, "127.0.0.1", 0) as mock:
            threading.Thread(target=mock.serve_forever, daemon=True).start()
            target = f"ws://127.0.0.1:{mock.socket.getsockname()[1]}/rpc"
            with patch("brightness_stream.connect", lambda url, **kw: connect(target, **kw)):
                with connect(self.url, origin=self.origin) as ws:
                    self.assertEqual(json.loads(ws.recv(2))["type"], "state")
                    self.assertEqual(json.loads(ws.recv(2)), {"type": "ready", "brightness": 55})
                    for level in (62, 0):
                        ws.send(json.dumps({"brightness": level}))
                        frames = [json.loads(ws.recv(2)), json.loads(ws.recv(2))]
                        by_type = {f["type"]: f for f in frames}
                        self.assertEqual(by_type["ack"]["brightness"], level)
                        self.assertEqual(by_type["state"]["state"]["temperature"], 3300)
                    self.assertEqual(calls, [
                        ("RGBCCT.GetStatus", {"id": 0}),
                        ("RGBCCT.Set", {"id": 0, "brightness": 62, "transition_duration": 0.5}),
                        ("RGBCCT.Set", {"id": 0, "brightness": 0, "transition_duration": 0.65}),
                    ])

    def test_demo_manual_takeover_and_origin(self):
        self.server.bulb = DemoBulb()
        with self.assertRaises(InvalidStatus):
            connect(self.url, origin="https://elsewhere.github.io")
        with connect(self.url, origin="https://example.github.io") as ws:
            self.assertEqual(json.loads(ws.recv(2))["brightness"], 65)
            ws.send('{"brightness":62}')
            self.assertEqual(json.loads(ws.recv(2)), {"type": "ack", "brightness": 62})
            self.server.handle_bulb("POST", "/api/bulb", {"brightness": 29})
            with self.assertRaises(ConnectionClosed):
                ws.recv(2)
            self.assertEqual(self.server.bulb.read()["brightness"], 29)

    def test_demo_mapping_modes_preserve_settings_outside_target(self):
        self.server.bulb = DemoBulb()
        self.server.bulb.update({"on": False})
        http_state = self.server.handle_bulb("GET", "/api/bulb", None)
        self.assertTrue(http_state["streamColor"])
        with connect(self.url, origin=self.origin) as ws:
            ws.recv(2)
            for target, expected in (
                ({"brightness": 24}, {"brightness": 24, "mode": "white", "color": "#ff9163"}),
                ({"color": "#426BFF"}, {"brightness": 24, "mode": "color", "color": "#426bff"}),
                ({"color": "#af43de", "brightness": 50}, {"brightness": 50, "mode": "color", "color": "#af43de"}),
            ):
                ws.send(json.dumps(target))
                self.assertEqual(json.loads(ws.recv(2))["type"], "ack")
                state = self.server.bulb.read()
                self.assertEqual({key: state[key] for key in expected}, expected)
                self.assertFalse(state["on"])
                self.assertEqual(state["temperature"], 3200)

    def test_color_targets_use_one_rpc_with_only_the_requested_settings(self):
        for component in ("RGBCCT", "CCT"):
            with self.subTest(component=component):
                self.bulb.info = ("Fixture", component, (2700, 6500), component == "RGBCCT")
                calls = []

                def fixture(ws):
                    for data in ws:
                        frame = json.loads(data)
                        calls.append((frame["method"], frame["params"]))
                        status = {"output": True, "brightness": 55, "mode": "cct", "ct": 3200}
                        result = status if frame["method"].endswith("GetStatus") else None
                        ws.send(json.dumps({"id": frame["id"], "result": result}))

                with serve(fixture, "127.0.0.1", 0) as mock:
                    threading.Thread(target=mock.serve_forever, daemon=True).start()
                    remote = f"ws://127.0.0.1:{mock.socket.getsockname()[1]}/rpc"
                    with patch("brightness_stream.connect", lambda url, **kw: connect(remote, **kw)):
                        with connect(self.url, origin=self.origin) as ws:
                            self.assertEqual(json.loads(ws.recv(2))["type"], "state")
                            self.assertEqual(json.loads(ws.recv(2))["type"], "ready")
                            if component == "CCT":
                                for level in (62, 42):
                                    ws.send(json.dumps({"brightness": level}))
                                    self.assertEqual(json.loads(ws.recv(2)), {"type": "ack", "brightness": level})
                            ws.send('{"color":"#426bff"}')
                            if component == "CCT":
                                self.assertEqual(json.loads(ws.recv(2))["type"], "error")
                                self.assertEqual(calls, [
                                    ("CCT.GetStatus", {"id": 0}),
                                    ("CCT.Set", {"id": 0, "brightness": 62, "transition_duration": 0.5}),
                                    ("CCT.Set", {"id": 0, "brightness": 42, "transition_duration": 0.65}),
                                ])
                                continue
                            self.assertEqual(json.loads(ws.recv(2)), {
                                "type": "ack", "color": "#426bff", "mode": "color",
                            })
                            ws.send('{"brightness":42,"color":"#ff9a32"}')
                            self.assertEqual(json.loads(ws.recv(2)), {
                                "type": "ack", "brightness": 42, "color": "#ff9a32", "mode": "color",
                            })
                    self.assertEqual(calls, [
                        ("RGBCCT.GetStatus", {"id": 0}),
                        ("RGBCCT.Set", {"id": 0, "mode": "rgb", "rgb": [66, 107, 255]}),
                        ("RGBCCT.Set", {"id": 0, "mode": "rgb", "rgb": [255, 154, 50], "brightness": 42}),
                    ])

    def test_extra_data_is_rejected(self):
        self.server.bulb = DemoBulb()
        with connect(self.url, origin=self.origin) as ws:
            ws.recv(2)
            ws.send('{"brightness":62,"other":0}')
            self.assertEqual(json.loads(ws.recv(2))["type"], "error")
            self.assertEqual(self.server.bulb.read()["brightness"], 65)

    def test_warm_sliders_send_one_device_write_per_target(self):
        calls = []

        def fixture(ws):
            for payload in ws:
                frame = json.loads(payload)
                calls.append((frame["method"], frame["params"]))
                state = {"output": True, "brightness": 55, "ct": 3200}
                result = state if frame["method"].endswith("GetStatus") else None
                ws.send(json.dumps({"id": frame["id"], "result": result}))

        with serve(fixture, "127.0.0.1", 0) as mock:
            threading.Thread(target=mock.serve_forever, daemon=True).start()
            remote = f"ws://127.0.0.1:{mock.socket.getsockname()[1]}/rpc"
            with patch("brightness_stream.connect", lambda url, **kw: connect(remote, **kw)):
                with connect(self.origin.replace("http:", "ws:") + "/api/sliders", origin=self.origin) as ws:
                    self.assertEqual(json.loads(ws.recv(2))["type"], "ready")
                    for target in ({"brightness": 41}, {"brightness": 42}, {"temperature": 3517}):
                        ws.send(json.dumps(target))
                        ack = json.loads(ws.recv(2))
                        self.assertEqual(ack["type"], "ack")
                        self.assertLessEqual(target.items(), ack["patch"].items())
                    self.assertEqual(calls, [
                        ("RGBCCT.GetStatus", {"id": 0}),
                        ("RGBCCT.Set", {"id": 0, "brightness": 41}),
                        ("RGBCCT.Set", {"id": 0, "brightness": 42}),
                        ("RGBCCT.Set", {"id": 0, "ct": 3517, "mode": "cct"}),
                    ])

    def test_http_slider_writes_then_reads_back_the_reported_level(self):
        calls = []

        def rpc(method, params):
            calls.append((method, params))
            if method == "RGBCCT.GetStatus":
                return {"output": True, "brightness": 42, "ct": 3200}

        with patch.object(self.bulb, "rpc", rpc):
            state = self.bulb.update({"brightness": 42})
            self.assertEqual(state["brightness"], 42)
            self.assertEqual(calls, [
                ("RGBCCT.Set", {"id": 0, "brightness": 42}),
                ("RGBCCT.GetStatus", {"id": 0}),
            ])
            calls.clear()
            with self.assertRaises(BulbError):
                self.bulb.update({"temperature": 42})
            self.assertEqual(calls, [])

    def test_idle_slider_leaves_profile_running_and_cannot_retarget(self):
        self.server.bulb = DemoBulb()
        self.server.handle_bulb("POST", "/api/profile", {
            "name": "Test", "low": 10, "high": 40, "period": 10, "cycles": 1,
        })
        with connect(self.origin.replace("http:", "ws:") + "/api/sliders", origin=self.origin) as ws:
            self.assertEqual(json.loads(ws.recv(2))["type"], "ready")
            self.assertEqual(self.server.player.status["state"], "running")
            ws.send('{"brightness":27}')
            self.assertEqual(json.loads(ws.recv(2))["sine"]["state"], "stopped")
            self.assertEqual(self.server.bulb.read()["brightness"], 27)
            self.server.handle_bulb("POST", "/api/connection", {"demo": True})
            ws.send('{"brightness":28}')
            self.assertEqual(json.loads(ws.recv(2))["type"], "error")
            self.assertEqual(self.server.bulb.read()["brightness"], 65)


if __name__ == "__main__":
    unittest.main()
