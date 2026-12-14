import asyncio
import base64
import inspect
import json
import pathlib
import re
import shutil
import subprocess
import sys
import time
import traceback
from typing import AsyncIterator, Literal

import httpx

from core.base_driver import BaseDeviceDriver, DeviceInfo, DeviceState
from core.settings_store import settings_store

CORE_SYSTEM_APPS = {
    "com.apple.Preferences",
    "com.apple.mobilesafari",
    "com.apple.MobileSMS",
    "com.apple.mobileslideshow",
    "com.apple.camera",
    "com.apple.mobilephone",
    "com.apple.mobilenotes",
    "com.apple.AppStore",
    "com.apple.mobilemail",
    "com.apple.Maps",
    "com.apple.mobiletimer",
    "com.apple.calculator",
    "com.apple.mobilecal",
    "com.apple.weather",
    "com.apple.DocumentsApp",
    "com.apple.Music",
    "com.apple.Health",
    "com.apple.facetime",
    "com.apple.reminders",
    "com.apple.Passbook",
    "com.apple.shortcuts",
    "com.apple.VoiceMemos",
}

ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
from core.runtime_paths import get_bin_dir, pymobile_cmd

LOCAL_BIN_DIR = get_bin_dir()


async def _maybe_await(value):
    if inspect.isawaitable(value):
        return await value
    return value


def find_iproxy() -> pathlib.Path | None:
    local_exe = LOCAL_BIN_DIR / "iproxy.exe"
    if local_exe.is_file():
        return local_exe
    found = shutil.which("iproxy") or shutil.which("iproxy.exe")
    return pathlib.Path(found) if found else None


_find_iproxy = find_iproxy
find_iproxy_path = find_iproxy


def _detect_iproxy_modern(iproxy_path: pathlib.Path) -> bool:
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(
            [str(iproxy_path), "--help"],
            cwd=str(iproxy_path.parent),
            capture_output=True,
            text=True,
            timeout=3,
            creationflags=creationflags,
        )
        out = f"{proc.stdout}\n{proc.stderr}".lower()
        return "local_port:device_port" in out or "--udid" in out
    except Exception:
        return False


def _list_installed_apps_cli(udid: str) -> tuple[dict[str, dict], dict[str, str]]:
    """Pobiera aplikacje użytkownika i podstawowe aplikacje Apple przez pymobiledevice3."""
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    raw = ""
    for args in (
        pymobile_cmd("apps", "list", "--udid", udid),
        pymobile_cmd("apps", "list"),
    ):
        try:
            proc = subprocess.run(
                args,
                capture_output=True,
                text=True,
                timeout=20,
                creationflags=creationflags,
            )
            if proc.returncode == 0 and proc.stdout:
                raw = ANSI_RE.sub("", proc.stdout).strip()
                break
        except Exception:
            pass

    start = raw.find("{")
    if start == -1:
        return {}, {}

    try:
        data = json.loads(raw[start:])
    except Exception:
        return {}, {}

    filtered: dict[str, dict] = {}
    all_names: dict[str, str] = {}
    if not isinstance(data, dict):
        return {}, {}

    for bundle_id, meta in data.items():
        if not isinstance(meta, dict):
            continue
        low = bundle_id.lower()
        if "webdriveragent" in low or "xctrunner" in low:
            continue
        name = str(
            meta.get("CFBundleDisplayName")
            or meta.get("CFBundleName")
            or bundle_id.split(".")[-1]
        ).strip()
        all_names[bundle_id] = name
        app_type = str(meta.get("ApplicationType", ""))
        if app_type == "User" or bundle_id in CORE_SYSTEM_APPS:
            filtered[bundle_id] = {
                "bundle_id": bundle_id,
                "name": name,
                "system": app_type != "User",
            }
    return filtered, all_names


def _discover_via_cli() -> list[DeviceInfo]:
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(
            pymobile_cmd("usbmux", "list"),
            capture_output=True,
            text=True,
            timeout=8,
            creationflags=creationflags,
        )
        raw = ANSI_RE.sub("", proc.stdout or "").strip()
        start = raw.find("[")
        if start == -1:
            return []
        items = json.loads(raw[start:])
    except Exception:
        traceback.print_exc()
        return []

    found: list[DeviceInfo] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        conn = str(item.get("ConnectionType", "")).upper()
        if conn and "USB" not in conn:
            continue
        udid = item.get("Identifier") or item.get("UniqueDeviceID") or item.get("SerialNumber")
        if not udid:
            continue
        name = item.get("DeviceName") or "iPhone"
        model = item.get("ProductType") or "Urządzenie Apple"
        ver = item.get("ProductVersion")
        os_version = f"iOS {ver}" if ver else "iOS"
        found.append(
            DeviceInfo(
                id=str(udid),
                name=str(name),
                platform="ios",
                model=str(model),
                os_version=os_version,
                battery=None,
                state="needs_agent",
                connection="usb",
            )
        )
    return found


async def discover_ios_devices() -> list[DeviceInfo]:
    """Skanuje magistralę USB (usbmuxd) i zwraca listę podłączonych iPhone'ów."""
    try:
        from pymobiledevice3 import usbmux
        from pymobiledevice3.lockdown import create_using_usbmux
        from pymobiledevice3.services.diagnostics import DiagnosticsService

        mux_devices = await _maybe_await(usbmux.list_devices())
        found: list[DeviceInfo] = []

        for dev in mux_devices:
            conn = str(getattr(dev, "connection_type", "") or "").upper()
            is_usb = getattr(dev, "is_usb", None)
            if is_usb is False or (conn and "USB" not in conn):
                continue

            udid = getattr(dev, "serial", None) or getattr(dev, "udid", None)
            if not udid:
                continue

            name = "iPhone"
            model = "Urządzenie Apple"
            os_version = "iOS"
            battery: int | None = None
            state: DeviceState = "needs_agent"

            try:
                lockdown = await _maybe_await(create_using_usbmux(serial=udid, autopair=False))
                name = getattr(lockdown, "display_name", None) or name
                model = getattr(lockdown, "product_type", None) or model
                ver = getattr(lockdown, "product_version", None)
                if ver:
                    os_version = f"iOS {ver}"
                try:
                    diag = DiagnosticsService(lockdown=lockdown)
                    batt_info = await _maybe_await(diag.get_battery())
                    if isinstance(batt_info, dict) and "BatteryCurrentCapacity" in batt_info:
                        battery = int(batt_info["BatteryCurrentCapacity"])
                except Exception:
                    battery = None
            except Exception as exc:
                err = str(exc).lower()
                if "password" in err or "locked" in err:
                    state = "locked"
                elif "pair" in err or "trust" in err:
                    state = "untrusted"

            found.append(
                DeviceInfo(
                    id=str(udid),
                    name=str(name),
                    platform="ios",
                    model=str(model),
                    os_version=os_version,
                    battery=battery,
                    state=state,
                    connection="usb",
                )
            )

        if found:
            return found
    except Exception:
        traceback.print_exc()

    return await asyncio.to_thread(_discover_via_cli)


class IOSDeviceDriver(BaseDeviceDriver):
    """Sterownik iOS po USB z wyborem natywnego iproxy lub tunelu Python i integracją ustawień."""

    def __init__(self, device_info: DeviceInfo, wda_port: int = 8100, mjpeg_port: int = 9100):
        stream_cfg = settings_store.get().stream
        device_info.stream_fps = stream_cfg.default_fps
        device_info.stream_scale = stream_cfg.default_scale
        device_info.stream_quality = stream_cfg.default_quality

        self.info = device_info
        self.wda_port = wda_port
        self.mjpeg_port = mjpeg_port
        self.wda_url = f"http://127.0.0.1:{wda_port}"
        self.mjpeg_url = f"http://127.0.0.1:{mjpeg_port}"
        self.session_id: str | None = None
        self._tunnel_backend: Literal["iproxy", "python"] = "python"
        self._tunnels: list[subprocess.Popen] = []
        self._client = httpx.AsyncClient(timeout=5.0)
        self._typing_lock = asyncio.Lock()
        self._apps_cache: dict[str, dict] = {}
        self._all_app_names: dict[str, str] = {}
        self._apps_cache_ts: float = 0.0
        self._recent_bundles: list[str] = []

    def _stop_tunnels(self) -> None:
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        for proc in self._tunnels:
            if proc.poll() is not None:
                continue
            try:
                subprocess.run(
                    ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=creationflags,
                    timeout=4,
                    check=False,
                )
            except Exception:
                try:
                    proc.terminate()
                except Exception:
                    pass
        self._tunnels.clear()

    def _spawn_commands(self, commands: list[list[str]], cwd: str | None = None) -> None:
        self._stop_tunnels()
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        for cmd in commands:
            proc = subprocess.Popen(
                cmd,
                cwd=cwd,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=creationflags,
            )
            self._tunnels.append(proc)

    async def _try_iproxy(self, iproxy_path: pathlib.Path) -> bool:
        ports = ((self.wda_port, 8100), (self.mjpeg_port, 9100))
        modern = _detect_iproxy_modern(iproxy_path)

        variants: list[list[list[str]]] = []
        if modern:
            variants.append([[str(iproxy_path), "-u", self.info.id, f"{lp}:{rp}"] for lp, rp in ports])
            variants.append([[str(iproxy_path), f"{lp}:{rp}"] for lp, rp in ports])
        variants.append([[str(iproxy_path), str(lp), str(rp), self.info.id] for lp, rp in ports])
        variants.append([[str(iproxy_path), str(lp), str(rp)] for lp, rp in ports])

        for cmds in variants:
            self._spawn_commands(cmds, cwd=str(iproxy_path.parent))
            await asyncio.sleep(0.55)
            if self._tunnels and all(p.poll() is None for p in self._tunnels):
                self._tunnel_backend = "iproxy"
                self.info.tunnel_backend = "iproxy"
                print(f"[OmniControl] Aktywny natywny tunel iproxy: {iproxy_path}")
                return True

        self._stop_tunnels()
        return False

    async def _spawn_python_tunnels(self) -> None:
        ports = ((self.wda_port, 8100), (self.mjpeg_port, 9100))
        cmds_serial = [
            pymobile_cmd("usbmux", "forward", "--serial", self.info.id, str(lp), str(rp))
            for lp, rp in ports
        ]
        self._spawn_commands(cmds_serial)
        await asyncio.sleep(0.9)

        if any(p.poll() is not None for p in self._tunnels):
            cmds_plain = [
                pymobile_cmd("usbmux", "forward", str(lp), str(rp))
                for lp, rp in ports
            ]
            self._spawn_commands(cmds_plain)
            await asyncio.sleep(0.9)

        self._tunnel_backend = "python"
        self.info.tunnel_backend = "python"
        print("[OmniControl] Aktywny tunel Python (pymobiledevice3)")

    async def _ensure_tunnels(self) -> None:
        pref = settings_store.get().stream.preferred_tunnel
        iproxy_path = find_iproxy()
        tunnels_alive = bool(self._tunnels) and all(p.poll() is None for p in self._tunnels)

        if pref == "python":
            if tunnels_alive and self._tunnel_backend == "python":
                self.info.tunnel_backend = "python"
                return
            await self._spawn_python_tunnels()
            return

        if tunnels_alive and self._tunnel_backend == "iproxy":
            self.info.tunnel_backend = "iproxy"
            return

        if iproxy_path and await self._try_iproxy(iproxy_path):
            return

        if pref == "iproxy":
            print("[OmniControl] Uwaga: wybrano iproxy, ale nie udało się go uruchomić — powrót do Pythona.")

        if tunnels_alive and self._tunnel_backend == "python":
            self.info.tunnel_backend = "python"
            return

        await self._spawn_python_tunnels()

    async def restart_tunnels(self) -> DeviceInfo:
        """Wymusza restart tuneli USB (np. po zmianie preferowanego tunelu w ustawieniach)."""
        self._stop_tunnels()
        await asyncio.sleep(0.25)
        return await self.connect()

    def clear_apps_cache(self) -> None:
        self._apps_cache.clear()
        self._all_app_names.clear()
        self._apps_cache_ts = 0.0

    async def _create_wda_session(self) -> str | None:
        try:
            sess_resp = await self._client.post(f"{self.wda_url}/session", json={"capabilities": {}})
            if 200 <= sess_resp.status_code < 300:
                sess_data = sess_resp.json()
                sid = sess_data.get("sessionId") or sess_data.get("value", {}).get("sessionId")
                if sid:
                    self.session_id = sid
                    return sid
        except Exception:
            traceback.print_exc()
        return None

    async def connect(self) -> DeviceInfo:
        if self.info.state in ("locked", "untrusted"):
            return self.info

        await self._ensure_tunnels()
        self.info.tunnel_backend = self._tunnel_backend

        status_resp = None
        for _ in range(12):
            try:
                resp = await self._client.get(f"{self.wda_url}/status")
                if resp.status_code == 200:
                    status_resp = resp
                    break
            except Exception:
                pass
            await asyncio.sleep(0.5)

        if status_resp is None:
            self.info.state = "needs_agent"
            return self.info

        try:
            status_json = status_resp.json()
            self.session_id = status_json.get("sessionId")
            if not self.session_id:
                await self._create_wda_session()

            size_url = (
                f"{self.wda_url}/session/{self.session_id}/window/size"
                if self.session_id
                else f"{self.wda_url}/window/size"
            )
            size_resp = await self._client.get(size_url)
            if size_resp.status_code >= 400:
                await self._create_wda_session()
                size_url = (
                    f"{self.wda_url}/session/{self.session_id}/window/size"
                    if self.session_id
                    else f"{self.wda_url}/window/size"
                )
                size_resp = await self._client.get(size_url)

            size_data = size_resp.json().get("value", {})
            self.info.screen_width = int(size_data.get("width", 390))
            self.info.screen_height = int(size_data.get("height", 844))
            self.info.stream_url = self.mjpeg_url
            self.info.tunnel_backend = self._tunnel_backend
            await self.update_stream_settings(
                self.info.stream_fps,
                self.info.stream_scale,
                self.info.stream_quality,
                persist=False,
            )
            self.info.state = "ready"
        except Exception:
            traceback.print_exc()
            self.info.state = "needs_agent"

        return self.info

    async def update_stream_settings(
        self, fps: int, scale: int, quality: int, persist: bool = True
    ) -> DeviceInfo:
        fps = max(15, min(60, int(fps)))
        scale = max(25, min(100, int(scale)))
        quality = max(15, min(80, int(quality)))

        self.info.stream_fps = fps
        self.info.stream_scale = scale
        self.info.stream_quality = quality
        self.info.tunnel_backend = self._tunnel_backend

        if persist and settings_store.get().stream.remember_last_stream:
            try:
                settings_store.update(
                    {
                        "stream": {
                            "default_fps": fps,
                            "default_scale": scale,
                            "default_quality": quality,
                        }
                    }
                )
            except Exception:
                pass

        settings = {
            "mjpegServerFramerate": fps,
            "mjpegScalingFactor": scale,
            "mjpegServerScreenshotQuality": quality,
            "waitForIdleTimeout": 0,
            "animationCoolOffTimeout": 0,
            "shouldUseCompactResponses": True,
        }

        paths: list[str] = []
        if self.session_id:
            paths.append(f"/session/{self.session_id}/appium/settings")
        paths.append("/appium/settings")

        ok = await self._post_wda_any(paths, {"settings": settings})
        if not ok:
            sid = await self._create_wda_session()
            if sid:
                ok = await self._post_wda_any([f"/session/{sid}/appium/settings"], {"settings": settings})

        print(f"[OmniControl] Ustawienia WDA: fps={fps} scale={scale} quality={quality} ok={ok}")
        return self.info

    async def disconnect(self) -> None:
        self._stop_tunnels()
        await self._client.aclose()

    async def _get_wda_any(self, paths: list[str]) -> dict | None:
        for path in paths:
            try:
                resp = await self._client.get(f"{self.wda_url}{path}")
                if 200 <= resp.status_code < 300:
                    return resp.json()
            except Exception:
                pass
        return None

    async def _post_wda_any(self, paths: list[str], payload: dict | None = None) -> bool:
        for path in paths:
            try:
                resp = await self._client.post(f"{self.wda_url}{path}", json=payload or {})
                if 200 <= resp.status_code < 300:
                    return True
            except Exception:
                pass
        return False

    async def _send_pointer(self, actions: list[dict]) -> None:
        if not self.session_id:
            await self.connect()
        if not self.session_id:
            return
        payload = {
            "actions": [
                {
                    "type": "pointer",
                    "id": "finger1",
                    "parameters": {"pointerType": "touch"},
                    "actions": actions,
                }
            ]
        }
        ok = await self._post_wda_any([f"/session/{self.session_id}/actions"], payload)
        if not ok:
            sid = await self._create_wda_session()
            if sid:
                await self._post_wda_any([f"/session/{sid}/actions"], payload)

    async def tap(self, x: int, y: int, hold_ms: int = 40) -> None:
        await self._send_pointer(
            [
                {"type": "pointerMove", "duration": 0, "x": x, "y": y},
                {"type": "pointerDown", "button": 0},
                {"type": "pause", "duration": max(30, min(hold_ms, 2000))},
                {"type": "pointerUp", "button": 0},
            ]
        )

    async def swipe(self, x1: int, y1: int, x2: int, y2: int, duration_ms: int = 240) -> None:
        await self._send_pointer(
            [
                {"type": "pointerMove", "duration": 0, "x": x1, "y": y1},
                {"type": "pointerDown", "button": 0},
                {"type": "pause", "duration": 25},
                {"type": "pointerMove", "duration": max(80, min(duration_ms, 1500)), "x": x2, "y": y2},
                {"type": "pointerUp", "button": 0},
            ]
        )

    async def press_button(self, button: str) -> None:
        if not self.session_id:
            await self.connect()
        sid = self.session_id

        if button == "back":
            cy = self.info.screen_height // 2
            await self.swipe(4, cy, int(self.info.screen_width * 0.78), cy, duration_ms=200)
            return

        if button == "appSwitcher":
            cx = self.info.screen_width // 2
            await self._send_pointer(
                [
                    {"type": "pointerMove", "duration": 0, "x": cx, "y": self.info.screen_height - 4},
                    {"type": "pointerDown", "button": 0},
                    {"type": "pause", "duration": 20},
                    {"type": "pointerMove", "duration": 260, "x": cx, "y": int(self.info.screen_height * 0.62)},
                    {"type": "pause", "duration": 420},
                    {"type": "pointerUp", "button": 0},
                ]
            )
            return

        if button == "home":
            paths = ["/wda/homescreen"]
            if sid:
                paths.append(f"/session/{sid}/wda/homescreen")
            if await self._post_wda_any(paths):
                return
            btn_paths = [f"/session/{sid}/wda/pressButton"] if sid else []
            btn_paths.append("/wda/pressButton")
            if await self._post_wda_any(btn_paths, {"name": "home"}):
                return
            cx = self.info.screen_width // 2
            await self.swipe(cx, self.info.screen_height - 4, cx, int(self.info.screen_height * 0.45), duration_ms=180)
            return

        if button in ("lock", "unlock"):
            paths = [f"/wda/{button}"]
            if sid:
                paths.append(f"/session/{sid}/wda/{button}")
            await self._post_wda_any(paths)
            return

        if button in ("volumeUp", "volumeDown"):
            paths = [f"/session/{sid}/wda/pressButton"] if sid else []
            paths.append("/wda/pressButton")
            await self._post_wda_any(paths, {"name": button})

    async def type_text(self, text: str) -> None:
        if not text:
            return
        async with self._typing_lock:
            if not self.session_id:
                await self.connect()
            if not self.session_id:
                return
            payload = {"value": list(text)}
            ok = await self._post_wda_any(
                [f"/session/{self.session_id}/wda/keys", "/wda/keys"],
                payload,
            )
            if not ok:
                sid = await self._create_wda_session()
                if sid:
                    await self._post_wda_any([f"/session/{sid}/wda/keys"], payload)

    def _remember_recent(self, bundle_id: str | None) -> None:
        if not bundle_id:
            return
        low = bundle_id.lower()
        if "springboard" in low or "webdriveragent" in low or "xctrunner" in low:
            return
        self._recent_bundles = [b for b in self._recent_bundles if b != bundle_id]
        self._recent_bundles.insert(0, bundle_id)
        self._recent_bundles = self._recent_bundles[:15]

    async def list_apps(self, force_refresh: bool = False) -> list[dict]:
        if not self.session_id:
            await self.connect()
        sid = self.session_id

        active_bundle: str | None = None
        active_name: str | None = None
        info_paths = [f"/session/{sid}/wda/activeAppInfo"] if sid else []
        info_paths.append("/wda/activeAppInfo")
        active_data = await self._get_wda_any(info_paths)
        if isinstance(active_data, dict):
            val = active_data.get("value")
            if isinstance(val, dict):
                active_bundle = val.get("bundleId")
                active_name = val.get("name")
                self._remember_recent(active_bundle)

        running_bundles: set[str] = set()
        list_paths = [f"/session/{sid}/wda/apps/list"] if sid else []
        list_paths.append("/wda/apps/list")
        running_data = await self._get_wda_any(list_paths)
        if isinstance(running_data, dict) and isinstance(running_data.get("value"), list):
            for entry in running_data["value"]:
                if isinstance(entry, dict) and entry.get("bundleId"):
                    bid = str(entry["bundleId"])
                    low = bid.lower()
                    if "springboard" not in low and "webdriveragent" not in low and "xctrunner" not in low:
                        running_bundles.add(bid)

        now = time.time()
        if force_refresh or not self._apps_cache or (now - self._apps_cache_ts > 120):
            filtered, all_names = await asyncio.to_thread(_list_installed_apps_cli, self.info.id)
            if filtered:
                self._apps_cache = filtered
                self._all_app_names = all_names
                self._apps_cache_ts = now

        merged: dict[str, dict] = {bid: dict(meta) for bid, meta in self._apps_cache.items()}
        extra_bids = list(running_bundles) + list(self._recent_bundles)
        if active_bundle:
            extra_bids.append(active_bundle)

        for bid in extra_bids:
            low = bid.lower()
            if "springboard" in low or "webdriveragent" in low or "xctrunner" in low:
                continue
            if bid not in merged:
                fallback_name = (
                    active_name if bid == active_bundle and active_name else None
                ) or self._all_app_names.get(bid) or bid.split(".")[-1]
                merged[bid] = {
                    "bundle_id": bid,
                    "name": str(fallback_name),
                    "system": bid.startswith("com.apple."),
                }

        recent_rank = {bid: idx for idx, bid in enumerate(self._recent_bundles)}
        items: list[dict] = []
        for bid, meta in merged.items():
            is_active = bid == active_bundle
            is_running = is_active or (bid in running_bundles)
            items.append(
                {
                    "bundle_id": bid,
                    "name": meta["name"],
                    "active": is_active,
                    "running": is_running,
                    "recent": bid in recent_rank,
                    "system": bool(meta.get("system", False)),
                }
            )

        items.sort(
            key=lambda x: (
                0 if x["active"] else 1,
                0 if x["running"] else 1,
                recent_rank.get(x["bundle_id"], 999),
                x["name"].lower(),
            )
        )
        return items

    async def activate_app(self, bundle_id: str) -> bool:
        if not self.session_id:
            await self.connect()
        sid = self.session_id
        payload = {"bundleId": bundle_id}
        paths = [f"/session/{sid}/wda/apps/activate"] if sid else []
        paths.extend(["/wda/apps/activate"])
        if sid:
            paths.append(f"/session/{sid}/wda/apps/launch")
        ok = await self._post_wda_any(paths, payload)
        if not ok:
            sid = await self._create_wda_session()
            if sid:
                ok = await self._post_wda_any(
                    [f"/session/{sid}/wda/apps/activate", f"/session/{sid}/wda/apps/launch"],
                    payload,
                )
        if ok:
            self._remember_recent(bundle_id)
        return ok

    async def terminate_app(self, bundle_id: str) -> bool:
        if not self.session_id:
            await self.connect()
        sid = self.session_id
        payload = {"bundleId": bundle_id}
        paths = [f"/session/{sid}/wda/apps/terminate"] if sid else []
        paths.append("/wda/apps/terminate")
        ok = await self._post_wda_any(paths, payload)
        if not ok:
            sid = await self._create_wda_session()
            if sid:
                ok = await self._post_wda_any([f"/session/{sid}/wda/apps/terminate"], payload)
        if ok:
            self._recent_bundles = [b for b in self._recent_bundles if b != bundle_id]
        return ok

    async def screenshot(self) -> bytes:
        resp = await self._client.get(f"{self.wda_url}/screenshot")
        b64 = resp.json().get("value", "")
        return base64.b64decode(b64)

    async def stream_mjpeg(self) -> tuple[str, AsyncIterator[bytes]]:
        stream_client = httpx.AsyncClient(timeout=None)
        req = stream_client.build_request("GET", self.mjpeg_url)
        resp = await stream_client.send(req, stream=True)
        content_type = resp.headers.get(
            "content-type", "multipart/x-mixed-replace; boundary=--BoundaryString"
        )

        async def generator() -> AsyncIterator[bytes]:
            try:
                async for chunk in resp.aiter_bytes(chunk_size=16384):
                    yield chunk
            finally:
                await resp.aclose()
                await stream_client.aclose()

        return content_type, generator()