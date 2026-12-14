"""Serve Lamplight and relay validated commands to one local bulb."""

import argparse
import getpass
import ipaddress
import json
import mimetypes
import os
import ssl
import threading
import time
from importlib.metadata import PackageNotFoundError, version
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from shelly import BulbError, DemoBulb, LOCAL_NETWORKS, ShellyBulb
from discovery import discover_bulbs
from sine_profile import SinePlayer
from sunrise_timer import SunriseTimer


PUBLIC = Path(__file__).with_name("public")
ASSETS = {
    "/": "index.html",
    "/app.js": "app.js",
    "/shelly-bluetooth.js": "shelly-bluetooth.js",
    "/layout.js": "layout.js",
    "/profiles.js": "profiles.js",
    "/slider-stream.js": "slider-stream.js",
    "/sunrise.js": "sunrise.js",
    "/sunrise.svg": "sunrise.svg",
    "/sunset.svg": "sunset.svg",
    "/pretext.js": "pretext.js",
    "/biofeedback.js": "biofeedback.js",
    "/h10-brightness.svg": "h10-brightness.svg",
    "/h10-color.svg": "h10-color.svg",
    "/h10-both.svg": "h10-both.svg",
    "/h10-faster.svg": "h10-faster.svg",
    "/h10-slower.svg": "h10-slower.svg",
    "/h10-stop.svg": "h10-stop.svg",
    "/excitement.js": "excitement.js",
    "/polar-ecg.js": "polar-ecg.js",
    "/pulse-trend.js": "pulse-trend.js",
    "/ECGaming-LICENSE.txt": "ECGaming-LICENSE.txt",
    "/styles.css": "styles.css",
    "/manifest.webmanifest": "manifest.webmanifest",
    "/sw.js": "sw.js",
    "/icon-192.png": "icon-192.png",
    "/icon-512.png": "icon-512.png",
    "/icon-maskable.png": "icon-maskable.png",
    "/favicon.png": "favicon.png",
}

PAGES_WRITE_PATHS = {"/api/bulb", "/api/profile", "/api/sunrise", "/api/discovery", "/api/connection"}
PAGES_PATHS = PAGES_WRITE_PATHS | {"/api/brightness", "/api/sliders"}


class Server(ThreadingHTTPServer):
    def __init__(self, bind, port, bulb, origin, pages_origin=None, rise_ms=None, fall_ms=None, *, lan_relay=None):
        self.bulb = bulb
        self.lock = threading.Lock()
        self.player = SinePlayer(self.lock)
        self.sunrise = SunriseTimer(self.lock, self.prepare_sunrise)
        self.discovery_lock = threading.Lock()
        self.discovery_until = 0
        self.discovered = []
        self.stream = None
        self.pages_origin = pages_origin
        try:
            self.has_stream = version("websockets").split(".")[0] == "15"
        except PackageNotFoundError:
            self.has_stream = False
        self.rise_seconds = None if rise_ms is None else rise_ms / 1000
        self.fall_seconds = None if fall_ms is None else fall_ms / 1000
        super().__init__((bind, port), Handler)
        port = self.server_port
        self.origins = {f"http://{host}:{port}" for host in ("127.0.0.1", "localhost")}
        if origin:
            self.origins.add(origin)
        self.hosts = {urlsplit(value).netloc for value in self.origins}
        self.lan_relay = lan_relay
        self.lan_host = None
        socket_origins = self.origins.copy()
        if lan_relay:
            self.lan_host = str(lan_relay) if port == 80 else f"{lan_relay}:{port}"
            socket_origins.add(f"http://{self.lan_host}")
        self.socket_origins = " ".join(sorted(origin.replace("http", "ws", 1) for origin in socket_origins))

    def require_discovered(self, body):
        if body.keys() != {"address"}:
            raise BulbError("Select a discovered lamp. Set up device login in the local Lamplight window.", 400)
        with self.discovery_lock:
            if not any(lamp["address"] == body["address"] for lamp in self.discovered):
                raise BulbError("Search again and select a discovered lamp.", 400)

    def handle_bulb(self, method, path, body, *, discovery_only=False):
        if path == "/api/discovery":
            with self.discovery_lock:
                if time.monotonic() >= self.discovery_until:
                    self.discovered = discover_bulbs(self.lan_relay)
                    self.discovery_until = time.monotonic() + 2
                return {"bulbs": self.discovered}
        if discovery_only and path == "/api/connection":
            self.require_discovered(body)
        with self.lock:
            if path == "/api/sunrise":
                if method == "POST":
                    if body.keys() == {"cancel"} and body["cancel"] is True:
                        self.sunrise.stop()
                    elif body.keys() == {"at"}:
                        self.sunrise.schedule(self.bulb, body["at"])
                    elif body.keys() == {"play"} and body["play"] in ("sunrise", "sunset"):
                        self.sunrise.start_effect(self.bulb, body["play"])
                    elif body.keys() == {"stopEffect"} and body["stopEffect"] is True:
                        self.sunrise.stop_effect()
                    else:
                        raise BulbError("Choose a valid sunrise or sunset action.", 400)
                return self.sunrise.status | {"effect": self.sunrise.effect}
            if path == "/api/profile":
                if body == {"stop": True}:
                    self.player.finish()
                else:
                    if self.stream:
                        raise BulbError("Stop H10 control before starting a profile.", 409)
                    self.player.start(self.bulb, body)
                    self.sunrise.stop_playback()
                return self.player.status
            elif method == "GET" or (discovery_only and path == "/api/connection" and self.bulb.address == body["address"]):
                state = self.bulb.read()
            elif path == "/api/bulb":
                self.end_stream()
                self.player.finish()
                state = self.bulb.update(body)
                self.sunrise.stop_playback()
            else:
                if body == {"demo": True}:
                    next_bulb = DemoBulb()
                elif body.keys() <= {"address", "username", "password"}:
                    next_bulb = ShellyBulb(
                        body.get("address"), body.get("username", "admin"), body.get("password", ""),
                    )
                else:
                    raise BulbError("Unexpected connection settings.", 400)
                state = next_bulb.read()
                if self.player.cancel:
                    self.player.finish()
                    state = next_bulb.read()
                self.end_stream()
                self.sunrise.stop()
                self.sunrise.stop_effect()
                self.bulb = next_bulb
                self.player.status = {"state": "idle"}
            support = "ready"
            if not self.has_stream:
                support = "install"
            elif not state["demo"] and not self.bulb.info[1]:
                support = "gen1"
            return state | {
                "sine": self.player.status, "streamSupport": support, "sliderStream": support == "ready",
                "streamColor": support == "ready" and state.get("color") is not None,
            }

    def prepare_sunrise(self):
        self.end_stream()
        self.player.finish()

    def end_stream(self):
        if self.stream:
            self.stream.close(1000, "Manual control selected.")
            self.stream = None

    def server_close(self):
        with self.lock:
            self.sunrise.stop()
            self.sunrise.stop_effect()
            self.player.finish()
        super().server_close()


class Handler(BaseHTTPRequestHandler):
    disable_nagle_algorithm = True
    def setup(self):
        super().setup()
        self.connection.settimeout(8)

    def log_request(self, *args):
        pass

    def reply(self, body, content_type, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if self.from_pages() and urlsplit(self.path).path in PAGES_PATHS:
            self.send_header("Access-Control-Allow-Origin", self.server.pages_origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; "
            f"base-uri 'none'; form-action 'self'; connect-src 'self' {self.server.socket_origins}",
        )
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def json_reply(self, data, status=200):
        self.reply(json.dumps(data).encode(), "application/json", status)

    def from_pages(self):
        return bool(self.server.pages_origin and self.headers.get("Origin") == self.server.pages_origin)

    def handle_request(self):
        host = self.headers.get("Host", "").lower()
        path = urlsplit(self.path).path
        origin = self.headers.get("Origin", "")
        pages = self.from_pages()
        destination = ipaddress.IPv4Address(self.connection.getsockname()[0]) if self.server.lan_relay else None
        on_lan = destination is not None and not destination.is_loopback
        if on_lan:
            peer = ipaddress.IPv4Address(self.client_address[0])
            local_origin = origin == f"http://{self.server.lan_host}"
            # Same-origin GET requests and page navigations can omit Origin.
            local_read = not origin and self.command in {"GET", "HEAD"}
            local_path = path in ASSETS or path in PAGES_PATHS
            if (host != self.server.lan_host or destination != self.server.lan_relay
                    or not any(peer in network for network in LOCAL_NETWORKS)
                    or not ((pages and path in PAGES_PATHS) or (local_path and (local_origin or local_read)))):
                self.json_reply({"error": "Open Lamplight at its configured address."}, 403)
                return
        else:
            if host not in self.server.hosts:
                self.json_reply({"error": "Open Lamplight at its configured address."}, 403)
                return
            local_origin = origin in self.server.origins and urlsplit(origin).netloc == host
        if self.command == "OPTIONS" and path in PAGES_PATHS and pages:
            self.reply(b"", "text/plain", 204)
            return
        if self.command == "GET" and path in {"/api/brightness", "/api/sliders"}:
            self.protocol_version = "HTTP/1.1"
            self.close_connection = True
            if not (local_origin or pages):
                self.json_reply({"error": "Brightness stream origin is not allowed."}, 403)
                return
            if self.headers.get("Upgrade", "").lower() != "websocket":
                self.json_reply({"error": "Open a WebSocket for the brightness stream."}, 400)
                return
            if not self.server.has_stream:
                self.json_reply({"error": "Install requirements.txt for H10 control."}, 503)
                return
            from brightness_stream import serve_stream
            serve_stream(self, manual=path == "/api/sliders")
            return
        if self.command in {"GET", "HEAD"} and path in ASSETS:
            asset = PUBLIC / ASSETS[path]
            content_type = mimetypes.guess_type(asset)[0] or "application/octet-stream"
            self.reply(asset.read_bytes(), content_type)
            return

        if (self.command, path) not in {
            ("GET", "/api/bulb"), ("POST", "/api/bulb"), ("POST", "/api/connection"),
            ("POST", "/api/discovery"), ("POST", "/api/profile"),
            ("GET", "/api/sunrise"), ("POST", "/api/sunrise"),
        }:
            self.json_reply({"error": "Page not found."}, 404)
            return

        try:
            body = None
            if self.command == "POST":
                if not (local_origin or (path in PAGES_WRITE_PATHS and pages)):
                    raise BulbError("Open Lamplight directly to send commands.", 403)
                if self.headers.get_content_type() != "application/json":
                    raise BulbError("Expected a JSON request.", 415)
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    if not 0 < length <= 2048:
                        raise ValueError
                    body = json.loads(self.rfile.read(length))
                    if not isinstance(body, dict):
                        raise ValueError
                except (ValueError, TimeoutError) as exc:
                    raise BulbError("Invalid request body.", 400) from exc

            state = self.server.handle_bulb(self.command, path, body, discovery_only=pages or on_lan)
            self.json_reply(state)
        except BulbError as exc:
            self.json_reply({"error": str(exc)}, exc.status)

    do_GET = handle_request
    do_HEAD = handle_request
    do_POST = handle_request
    do_OPTIONS = handle_request


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bulb-ip", help="start with this local Shelly IPv4 address")
    parser.add_argument("--username", default="admin", help="bulb username")
    parser.add_argument("--ask-password", action="store_true", help="prompt for the bulb password")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--bind", type=ipaddress.IPv4Address, default="127.0.0.1")
    parser.add_argument("--origin", help="browser-facing HTTPS origin for phone access")
    parser.add_argument("--pages-origin", help="allow bulb control from this exact GitHub Pages HTTPS origin")
    parser.add_argument("--lan-relay", type=ipaddress.IPv4Address, help="allow the Pages app on Wi-Fi via this computer’s local IPv4 address")
    parser.add_argument("--rise-ms", type=int, help="H10 fade in milliseconds for color and rising brightness")
    parser.add_argument("--fall-ms", type=int, help="H10 fade in milliseconds for falling brightness")
    parser.add_argument("--cert", type=Path, help="PEM certificate for built-in HTTPS")
    parser.add_argument("--key", type=Path, help="PEM private key for built-in HTTPS")
    args = parser.parse_args()
    if args.pages_origin:
        pages = urlsplit(args.pages_origin)
        if (pages.scheme != "https" or not pages.hostname or not pages.hostname.endswith(".github.io")
                or pages.netloc != pages.hostname or pages.path not in ("", "/") or pages.query or pages.fragment):
            parser.error("--pages-origin requires an exact HTTPS github.io origin without a project path")
        args.pages_origin = f"https://{pages.hostname}"
    if not all(ms is None or 0 <= ms <= 5000 for ms in (args.rise_ms, args.fall_ms)):
        parser.error("Fade durations must be between 0 and 5000 milliseconds.")
    if args.origin:
        parsed = urlsplit(args.origin)
        if (
            parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
            or parsed.path not in {"", "/"} or parsed.query or parsed.fragment
        ):
            parser.error("--origin must be an HTTPS address with no path")
        try:
            port = parsed.port
        except ValueError:
            parser.error("--origin has an invalid port")
        authority = f"[{parsed.hostname}]" if ":" in parsed.hostname else parsed.hostname
        if port not in {None, 443}:
            authority += f":{port}"
        args.origin = f"https://{authority}"
    if bool(args.cert) != bool(args.key) or (args.cert and not args.origin):
        parser.error("--cert and --key require each other and --origin")
    if args.lan_relay and (not args.pages_origin or args.origin or args.cert or not args.bind.is_loopback
                           or not any(args.lan_relay in network for network in LOCAL_NETWORKS)):
        parser.error("--lan-relay requires a private IPv4 address and --pages-origin alongside the default HTTP listener")
    if not args.bind.is_loopback and not args.cert:
        parser.error("Use --cert, --key and --origin to listen outside localhost.")

    bulb = DemoBulb()
    if args.bulb_ip:
        password = getpass.getpass("Bulb password: ") if args.ask_password else os.environ.get("SHELLY_PASSWORD", "")
        try:
            bulb = ShellyBulb(args.bulb_ip, args.username, password)
        except BulbError as exc:
            parser.error(str(exc))
    elif args.ask_password:
        parser.error("--ask-password requires --bulb-ip")

    bind = "0.0.0.0" if args.lan_relay else str(args.bind)
    with Server(bind, args.port, bulb, args.origin, args.pages_origin, args.rise_ms, args.fall_ms,
                lan_relay=args.lan_relay) as server:
        if args.cert:
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(args.cert, args.key)
            server.socket = context.wrap_socket(server.socket, server_side=True)
        address = args.origin or f"http://{args.bind}:{server.server_port}"
        print(f"Lamplight is running at {address}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
