import http.client
import json
import threading
import unittest
from unittest.mock import patch

from server import Server
from shelly import DemoBulb


class PagesDiscoveryTest(unittest.TestCase):
    def test_only_the_configured_pages_site_can_select_an_advertised_lamp(self):
        pages_origin = "https://example.github.io"
        lamp = {"address": "192.168.1.42", "name": "Fixture"}
        server = Server("127.0.0.1", 0, DemoBulb(), None, pages_origin)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def request(path, origin, body=None, method="POST"):
            client = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=2)
            self.addCleanup(client.close)
            client.request(method, "/api/" + path, json.dumps(body) if body is not None else None,
                           {"Origin": origin, "Content-Type": "application/json"})
            response = client.getresponse()
            payload = response.read()
            return response.status, response.getheader("Access-Control-Allow-Origin"), payload

        with patch("server.discover_bulbs", return_value=[lamp]) as discover:
            response = request("discovery", "https://elsewhere.github.io", {})
            self.assertEqual(response[:2], (403, None))
            discover.assert_not_called()
            response = request("discovery", pages_origin, method="OPTIONS")
            self.assertEqual(response[:2], (204, pages_origin))
            self.assertEqual(request("connection", pages_origin, {"address": lamp["address"]})[0], 400)
            response = request("discovery", pages_origin, {})
            self.assertEqual(response[:2], (200, pages_origin))
            self.assertEqual(json.loads(response[2]), {"bulbs": [lamp]})

        with patch("server.ShellyBulb") as adapter:
            self.assertEqual(request("connection", pages_origin, {"address": "192.168.1.99"})[0], 400)
            self.assertEqual(request("connection", pages_origin, {"address": lamp["address"], "username": "admin"})[0], 400)
            self.assertEqual(request("connection", "https://elsewhere.github.io", {"address": lamp["address"]})[0], 403)
            adapter.assert_not_called()
            bulb = adapter.return_value
            bulb.address = lamp["address"]
            bulb.info = ("Fixture", "RGBCCT", (2700, 6500), True)
            bulb.read.return_value = {"address": bulb.address, "demo": False}
            response = request("connection", pages_origin, {"address": lamp["address"]})
            self.assertEqual(response[:2], (200, pages_origin))
            self.assertEqual(json.loads(response[2])["address"], lamp["address"])
            self.assertIs(server.bulb, bulb)
            self.assertEqual(request("connection", pages_origin, {"address": lamp["address"]})[0], 200)
            adapter.assert_called_once_with(lamp["address"], "admin", "")
