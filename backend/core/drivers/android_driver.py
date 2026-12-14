import asyncio
import copy
import os
import pathlib
import re
import shutil
import subprocess
import time
from typing import Any, AsyncIterator

from core.device_health import get_disk_space_info
from core.runtime_paths import get_bin_dir, get_resources_dir, get_tools_dir
from core.settings_store import settings_store

try:
    from core.drivers.base import DeviceInfo
except Exception:
    from core.drivers.ios_driver import DeviceInfo  # type: ignore[no-redef]


_WINGET_CACHE: dict[str, str | None] = {}
_WINGET_CACHE_TS: float = 0.0


def _search_winget_binary(exe_name: str) -> str | None:
    """Przeszukuje katalog pakietów WinGet (np. Genymobile.scrcpy) z krótkim cache."""
    global _WINGET_CACHE_TS
    now = time.time()
    if now - _WINGET_CACHE_TS > 30.0:
        _WINGET_CACHE.clear()
        _WINGET_CACHE_TS = now
    if exe_name in _WINGET_CACHE:
        return _WINGET_CACHE[exe_name]

    local_app = os.environ.get("LOCALAPPDATA", "")
    if not local_app:
        _WINGET_CACHE[exe_name] = None
        return None

    winget_root = pathlib.Path(local_app) / "Microsoft" / "WinGet" / "Packages"
    if not winget_root.is_dir():
        _WINGET_CACHE[exe_name] = None
        return None

    found: str | None = None
    try:
        for pkg in winget_root.iterdir():
            name_low = pkg.name.lower()
            if "scrcpy" not in name_low and "platformtools" not in name_low and "android" not in name_low:
                continue
            for match in pkg.rglob(exe_name):
                if match.is_file():
                    found = str(match)
                    break
            if found:
                break
    except OSError:
        found = None

    _WINGET_CACHE[exe_name] = found
    return found


def find_scrcpy() -> str | None:
    """Odszukuje scrcpy.exe w folderze projektu, PATH oraz typowych ścieżkach Windows."""
    local_app = os.environ.get("LOCALAPPDATA", "")
    user_profile = os.environ.get("USERPROFILE", "")
    candidates = [
        get_tools_dir() / "scrcpy" / "scrcpy.exe",
        get_tools_dir() / "scrcpy.exe",
        get_bin_dir() / "scrcpy.exe",
        pathlib.Path(r"C:\scrcpy\scrcpy.exe"),
        pathlib.Path(r"C:\Tools\scrcpy\scrcpy.exe"),
    ]
    if user_profile:
        candidates.append(pathlib.Path(user_profile) / "scoop" / "shims" / "scrcpy.exe")
    if local_app:
        candidates.append(pathlib.Path(local_app) / "Microsoft" / "WinGet" / "Links" / "scrcpy.exe")

    for path in candidates:
        if path.is_file():
            return str(path)

    which_path = shutil.which("scrcpy")
    if which_path:
        return which_path

    return _search_winget_binary("scrcpy.exe")


def find_adb() -> str | None:
    """Odszukuje adb.exe w folderze projektu, przy scrcpy.exe, w PATH lub Android SDK."""
    local_app = os.environ.get("LOCALAPPDATA", "")
    user_profile = os.environ.get("USERPROFILE", "")
    candidates = [
        get_tools_dir() / "platform-tools" / "adb.exe",
        get_tools_dir() / "scrcpy" / "adb.exe",
        get_tools_dir() / "adb.exe",
        get_bin_dir() / "adb.exe",
        pathlib.Path(r"C:\platform-tools\adb.exe"),
        pathlib.Path(r"C:\scrcpy\adb.exe"),
    ]
    if local_app:
        candidates.extend(
            [
                pathlib.Path(local_app) / "Android" / "Sdk" / "platform-tools" / "adb.exe",
                pathlib.Path(local_app) / "Microsoft" / "WinGet" / "Links" / "adb.exe",
            ]
        )
    if user_profile:
        candidates.append(pathlib.Path(user_profile) / "scoop" / "shims" / "adb.exe")

    scrcpy_exe = find_scrcpy()
    if scrcpy_exe:
        candidates.insert(0, pathlib.Path(scrcpy_exe).parent / "adb.exe")

    for path in candidates:
        if path.is_file():
            return str(path)

    which_path = shutil.which("adb")
    if which_path:
        return which_path

    return _search_winget_binary("adb.exe")


def run_adb_sync(
    args: list[str],
    serial: str | None = None,
    timeout: float = 8.0,
) -> tuple[int, str, str]:
    """Wykonuje polecenie adb w trybie tekstowym bez otwierania okna konsoli."""
    adb_exe = find_adb()
    if not adb_exe:
        return -1, "", "Brak pliku adb.exe"

    cmd = [adb_exe]
    if serial:
        cmd.extend(["-s", serial])
    cmd.extend(args)

    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            creationflags=creationflags,
            check=False,
        )
        return proc.returncode, proc.stdout or "", proc.stderr or ""
    except subprocess.TimeoutExpired:
        return -2, "", "Przekroczono czas odpowiedzi ADB"
    except Exception as exc:
        return -3, "", str(exc)


def parse_adb_devices_output(stdout: str) -> list[dict[str, Any]]:
    """Parsuje wyjście `adb devices -l` na listę wykrytych urządzeń Android."""
    devices: list[dict[str, Any]] = []
    for raw in (stdout or "").splitlines():
        line = raw.strip()
        if not line or line.startswith("List of devices") or line.startswith("*"):
            continue
        parts = line.split()
        if len(parts) < 2:
            continue
        serial = parts[0]
        adb_state = parts[1].lower()
        meta: dict[str, str] = {}
        for token in parts[2:]:
            if ":" in token:
                k, v = token.split(":", 1)
                meta[k] = v

        is_wifi = ":" in serial or "._adb-tls-connect." in serial
        devices.append(
            {
                "serial": serial,
                "adb_state": adb_state,
                "connection": "wifi" if is_wifi else "usb",
                "model_hint": meta.get("model", "").replace("_", " "),
                "device_hint": meta.get("device", ""),
                "product_hint": meta.get("product", ""),
            }
        )
    return devices


def _probe_android_props_sync(serial: str) -> dict[str, Any]:
    """Pobiera podstawowe właściwości Androida w jednym wywołaniu adb shell."""
    shell_cmd = (
        'echo "BRAND=$(getprop ro.product.brand)"; '
        'echo "MODEL=$(getprop ro.product.model)"; '
        'echo "NAME=$(settings get global device_name 2>/dev/null)"; '
        'echo "RELEASE=$(getprop ro.build.version.release)"; '
        'echo "SIZE=$(wm size 2>/dev/null | tail -n 1)"; '
        'echo "BATT=$(dumpsys battery 2>/dev/null | grep -m1 level:)"'
    )
    code, out, _ = run_adb_sync(["shell", shell_cmd], serial=serial, timeout=5.0)
    info: dict[str, Any] = {
        "brand": "",
        "model": "",
        "name": "",
        "release": "",
        "screen_width": 1080,
        "screen_height": 2400,
        "battery": None,
    }
    if code != 0:
        return info

    for line in out.splitlines():
        if "=" not in line:
            continue
        k, v = line.split("=", 1)
        v = v.strip()
        if k == "BRAND":
            info["brand"] = v
        elif k == "MODEL":
            info["model"] = v
        elif k == "NAME" and v and v.lower() != "null":
            info["name"] = v
        elif k == "RELEASE":
            info["release"] = v
        elif k == "SIZE":
            m = re.search(r"(\d+)\s*x\s*(\d+)", v)
            if m:
                info["screen_width"] = int(m.group(1))
                info["screen_height"] = int(m.group(2))
        elif k == "BATT":
            m = re.search(r"(\d+)", v)
            if m:
                lvl = int(m.group(1))
                if 0 <= lvl <= 100:
                    info["battery"] = lvl
    return info


def _discover_android_devices_sync() -> list[DeviceInfo]:
    if not find_adb():
        return []
    code, out, _ = run_adb_sync(["devices", "-l"], timeout=5.0)
    if code != 0:
        return []

    parsed = parse_adb_devices_output(out)
    results: list[DeviceInfo] = []

    for item in parsed:
        serial = item["serial"]
        adb_state = item["adb_state"]
        model_hint = item["model_hint"] or item["device_hint"] or "Android"

        if adb_state == "device":
            props = _probe_android_props_sync(serial)
            brand = props["brand"]
            model = props["model"] or model_hint
            if brand and model and not model.lower().startswith(brand.lower()):
                display_model = f"{brand} {model}"
            else:
                display_model = model
            name = props["name"] or display_model
            os_ver = f"Android {props['release']}" if props["release"] else "Android"
            results.append(
                DeviceInfo(
                    id=serial,
                    name=name,
                    platform="android",
                    model=display_model,
                    os_version=os_ver,
                    battery=props["battery"],
                    state="needs_agent",
                    connection=item["connection"],
                    screen_width=props["screen_width"],
                    screen_height=props["screen_height"],
                )
            )
        else:
            # unauthorized / offline / recovery — wymaga akceptacji debugowania USB na ekranie
            results.append(
                DeviceInfo(
                    id=serial,
                    name=model_hint,
                    platform="android",
                    model=model_hint,
                    os_version=f"Android ({adb_state})",
                    battery=None,
                    state="untrusted",
                    connection=item["connection"],
                    screen_width=1080,
                    screen_height=2400,
                )
            )

    return results


async def discover_android_devices() -> list[DeviceInfo]:
    """Asynchronicznie zwraca listę podłączonych urządzeń Android (ADB)."""
    return await asyncio.to_thread(_discover_android_devices_sync)


def _parse_android_battery(text: str) -> dict[str, Any]:
    out: dict[str, Any] = {
        "level_pct": None,
        "is_charging": None,
        "external_connected": None,
        "fully_charged": None,
        "adapter_watts": None,
        "cycle_count": None,
        "design_capacity_mah": None,
        "nominal_capacity_mah": None,
        "health_pct": None,
        "temperature_c": None,
    }
    ac = usb = wireless = False
    for raw in (text or "").splitlines():
        line = raw.strip()
        if ":" not in line:
            continue
        k, v = [p.strip() for p in line.split(":", 1)]
        kl = k.lower()
        if kl == "level":
            try:
                out["level_pct"] = int(v)
            except ValueError:
                pass
        elif kl == "status":
            # Android BatteryManager: 2=CHARGING, 5=FULL
            if v == "2":
                out["is_charging"] = True
            elif v == "5":
                out["is_charging"] = False
                out["fully_charged"] = True
            elif v in ("3", "4"):
                out["is_charging"] = False
        elif kl == "ac powered":
            ac = v.lower() == "true"
        elif kl == "usb powered":
            usb = v.lower() == "true"
        elif kl == "wireless powered":
            wireless = v.lower() == "true"
        elif kl == "temperature":
            try:
                t_raw = int(v)
                if 0 < t_raw < 1000:
                    out["temperature_c"] = round(t_raw / 10.0, 1)
            except ValueError:
                pass
    out["external_connected"] = bool(ac or usb or wireless)
    return out


def _parse_android_df_kb(text: str) -> dict[str, Any]:
    """Parsuje wyjście `df -k /data` do wartości GB."""
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    if len(lines) < 2:
        return {}
    # Ostatnia linia z 4+ kolumnami liczbowymi
    for line in reversed(lines[1:]):
        cols = line.split()
        nums: list[int] = []
        for token in cols:
            if token.isdigit():
                nums.append(int(token))
        if len(nums) >= 3:
            total_kb, used_kb, avail_kb = nums[0], nums[1], nums[2]
            if total_kb > 0:
                total_gb = round((total_kb * 1024) / (1024 ** 3), 2)
                used_gb = round((used_kb * 1024) / (1024 ** 3), 2)
                free_gb = round((avail_kb * 1024) / (1024 ** 3), 2)
                used_pct = round((used_kb / total_kb) * 100.0, 1)
                return {
                    "total_gb": total_gb,
                    "data_capacity_gb": total_gb,
                    "used_gb": used_gb,
                    "free_gb": free_gb,
                    "used_pct": used_pct,
                    "used_physical_gb": used_gb,
                    "free_physical_gb": free_gb,
                    "used_physical_pct": used_pct,
                    "low_storage_warning": bool(free_gb < 3.0),
                }
    return {}


async def stream_android_device_health(serial: str) -> AsyncIterator[dict[str, Any]]:
    """Strumieniuje LIVE diagnostykę Androida (pamięć, bateria, dysk PC) w formacie zgodnym z iOS."""
    t0 = time.perf_counter()
    cfg = settings_store.get()
    completed_steps: list[dict[str, Any]] = []

    result: dict[str, Any] = {
        "udid": serial,
        "available": False,
        "error": None,
        "storage": {
            "total_gb": None,
            "data_capacity_gb": None,
            "system_gb": None,
            "used_gb": None,
            "free_gb": None,
            "used_pct": None,
            "used_physical_gb": None,
            "free_physical_gb": None,
            "used_physical_pct": None,
            "low_storage_warning": False,
        },
        "battery": {
            "level_pct": None,
            "is_charging": None,
            "external_connected": None,
            "fully_charged": None,
            "adapter_watts": None,
            "cycle_count": None,
            "design_capacity_mah": None,
            "nominal_capacity_mah": None,
            "health_pct": None,
            "temperature_c": None,
        },
        "pc_disks": {"backups": {}, "photos": {}},
        "backup_space_warning": False,
    }

    def make_event(ev_type: str, step: str, label: str) -> dict[str, Any]:
        return {
            "type": ev_type,
            "step": step,
            "label": label,
            "deep": False,
            "elapsed_s": round(time.perf_counter() - t0, 2),
            "completed_steps": list(completed_steps),
            "health": copy.deepcopy(result),
        }

    # 1. Dyski PC
    t_step = time.perf_counter()
    yield make_event("step", "pc_disks", "Sprawdzanie wolnego miejsca na dyskach PC...")
    backups_disk = await asyncio.to_thread(get_disk_space_info, cfg.files.backups_dir)
    photos_disk = await asyncio.to_thread(get_disk_space_info, cfg.files.photos_dir)
    result["pc_disks"] = {"backups": backups_disk, "photos": photos_disk}
    completed_steps.append(
        {"id": "pc_disks", "label": "Dysk PC", "duration_s": round(time.perf_counter() - t_step, 2)}
    )
    yield make_event("update", "pc_disks", "Odczytano dyski PC")

    # 2. Bateria ADB
    t_step = time.perf_counter()
    yield make_event("step", "battery_adb", "Odczyt baterii Androida (ADB)...")
    rc_b, out_b, err_b = await asyncio.to_thread(run_adb_sync, ["shell", "dumpsys", "battery"], serial, 5.0)
    if rc_b != 0:
        err_low = err_b.lower()
        if "unauthorized" in err_low:
            result["error"] = "Zatwierdź komunikat „Zezwól na debugowanie USB” na ekranie telefonu."
        else:
            result["error"] = (err_b or "Brak połączenia ADB z urządzeniem.")[:160]
        yield make_event("error", "error", result["error"])
        return

    result["available"] = True
    result["battery"] = _parse_android_battery(out_b)
    completed_steps.append(
        {"id": "battery_adb", "label": "Bateria ADB", "duration_s": round(time.perf_counter() - t_step, 2)}
    )
    yield make_event("update", "battery_adb", "Odczytano stan baterii")

    # 3. Pamięć wewnętrzna ADB
    t_step = time.perf_counter()
    yield make_event("step", "storage_adb", "Odczyt pamięci wewnętrznej (/data)...")
    rc_s, out_s, _ = await asyncio.to_thread(run_adb_sync, ["shell", "df", "-k", "/data"], serial, 5.0)
    if rc_s == 0:
        parsed_st = _parse_android_df_kb(out_s)
        if parsed_st:
            result["storage"].update(parsed_st)
            if (
                parsed_st.get("used_gb") is not None
                and photos_disk.get("free_gb") is not None
            ):
                result["backup_space_warning"] = bool(photos_disk["free_gb"] < parsed_st["used_gb"])
    completed_steps.append(
        {"id": "storage_adb", "label": "Pamięć ADB", "duration_s": round(time.perf_counter() - t_step, 2)}
    )
    yield make_event("update", "storage_adb", "Odczytano pamięć telefonu")
    yield make_event("done", "done", "Diagnostyka Androida aktualna")


async def get_android_device_health(serial: str) -> dict[str, Any]:
    final_health: dict[str, Any] = {}
    async for ev in stream_android_device_health(serial):
        if isinstance(ev.get("health"), dict):
            final_health = ev["health"]
    return final_health


def capture_android_screenshot_sync(serial: str) -> bytes:
    """Wykonuje zrzut ekranu PNG z Androida przez `adb exec-out screencap -p`."""
    adb_exe = find_adb()
    if not adb_exe:
        raise RuntimeError("Nie znaleziono adb.exe.")
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.run(
        [adb_exe, "-s", serial, "exec-out", "screencap", "-p"],
        capture_output=True,
        timeout=10,
        creationflags=creationflags,
        check=False,
    )
    data = proc.stdout or b""
    if proc.returncode != 0 or not data.startswith(b"\x89PNG\r\n\x1a\n"):
        err = (proc.stderr or b"").decode("utf-8", errors="replace").strip()
        raise RuntimeError(err or "Nie udało się pobrać zrzutu ekranu z Androida.")
    return data


ANDROID_KEYEVENTS: dict[str, str] = {
    "home": "KEYCODE_HOME",
    "back": "KEYCODE_BACK",
    "appSwitcher": "KEYCODE_APP_SWITCH",
    "lock": "KEYCODE_SLEEP",
    "unlock": "KEYCODE_WAKEUP",
    "volumeUp": "KEYCODE_VOLUME_UP",
    "volumeDown": "KEYCODE_VOLUME_DOWN",
}


async def send_android_button(serial: str, button: str) -> bool:
    keycode = ANDROID_KEYEVENTS.get(button)
    if not keycode:
        return False
    code, _, _ = await asyncio.to_thread(
        run_adb_sync, ["shell", "input", "keyevent", keycode], serial, 5.0
    )
    return code == 0
