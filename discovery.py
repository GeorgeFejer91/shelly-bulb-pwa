"""Find advertised Shelly bulbs on the relay's LAN using multicast DNS."""

import threading
from concurrent.futures import ThreadPoolExecutor
from time import sleep

from shelly import BulbError, GEN1_MODELS, MODEL_NAMES, ShellyBulb


def discover_bulbs(interface=None):
    try:
        from zeroconf import InterfaceChoice, IPVersion, ServiceBrowser, ServiceStateChange, Zeroconf
    except ImportError as exc:
        raise BulbError("Install requirements.txt on the Lamplight server to enable discovery.", 503) from exc

    services = set()
    lock = threading.Lock()

    def advertised(zeroconf, service_type, name, state_change):
        if service_type == "_http._tcp.local." and not name.lower().startswith("shelly"):
            return
        with lock:
            if state_change == ServiceStateChange.Removed:
                services.discard((service_type, name))
            elif len(services) < 128:
                services.add((service_type, name))

    try:
        interfaces = [str(interface)] if interface else InterfaceChoice.All
        with Zeroconf(interfaces=interfaces, ip_version=IPVersion.V4Only) as mdns:
            browser = ServiceBrowser(mdns, ["_shelly._tcp.local.", "_http._tcp.local."], handlers=[advertised])
            try:
                sleep(2.5)
                with lock:
                    entries = sorted(services)
                def resolve(entry):
                    info = mdns.get_service_info(*entry, timeout=600)
                    return info.parsed_addresses(IPVersion.V4Only) if info and info.port == 80 else []
                with ThreadPoolExecutor(max_workers=12) as pool:
                    addresses = {address for group in pool.map(resolve, entries) for address in group}
            finally:
                browser.cancel()
    except OSError as exc:
        raise BulbError("Local network discovery is unavailable. You can enter the bulb IP below.", 503) from exc

    def identify(address):
        try:
            bulb = ShellyBulb(address)
            info = bulb.request("/shelly")
            family = MODEL_NAMES.get(info.get("app")) if info.get("gen") == 3 else None
            if not family and info.get("type") in GEN1_MODELS:
                family = GEN1_MODELS[info["type"]][0]
            if family:
                name = info.get("name")
                lamp = {"address": address, "name": name[:80] if isinstance(name, str) and name.strip() else family}
                device_id = info.get("id")
                if info.get("gen") == 3 and isinstance(device_id, str):
                    lamp["id"] = device_id
                return lamp
        except (BulbError, TypeError):
            pass
        return None

    with ThreadPoolExecutor(max_workers=12) as pool:
        lamps = [lamp for lamp in pool.map(identify, sorted(addresses)) if lamp]
    return sorted(lamps, key=lambda lamp: (lamp["name"].casefold(), lamp["address"]))
