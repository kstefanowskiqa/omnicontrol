import asyncio
import copy
import inspect
import os
import pathlib
import shutil
import subprocess
import time
from typing import Any, AsyncIterator

from core.drivers.ios_driver import find_iproxy
from core.photo_processor import heic_converter_available
from core.settings_store import settings_store


async def _maybe_await(value: Any) -> Any:
    if inspect.isawaitable(value):
        return await value
    return value


async def _call_nonblocking(fn: Any, *args: Any, **kwargs: Any) -> Any:
    """Wywołuje metodę async bezpośrednio, a synchroniczną w wątku roboczym (nie blokuje pętli SSE)."""
    if inspect.iscoroutinefunction(fn):
        return await fn(*args, **kwargs)
    res = await asyncio.to_thread(fn, *args, **kwargs)
    if inspect.isawaitable(res):
        return await res
    return res


def _to_int(val: Any) -> int | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        return int(val)
    except (TypeError, ValueError):
        return None


def _to_bool(val: Any) -> bool | None:
    if isinstance(val, bool):
        return val
    if isinstance(val, int) and val in (0, 1):
        return bool(val)
    return None


def _bytes_to_gb_decimal(val: int | None) -> float | None:
    """Konwersja dziesiętna (10^9 B = 1 GB) używana przez Apple w iOS."""
    if val is None or val < 0:
        return None
    return round(val / 1_000_000_000, 2)


def get_disk_space_info(path_str: str) -> dict[str, Any]:
    """Zwraca wolne i całkowite miejsce na dysku Windows (GiB, zgodnie z Eksploratorem)."""
    raw = pathlib.Path(path_str)
    probe = raw
    while not probe.exists() and probe.parent != probe:
        probe = probe.parent
    try:
        usage = shutil.disk_usage(probe)
        total_gb = round(usage.total / (1024 ** 3), 2)
        free_gb = round(usage.free / (1024 ** 3), 2)
        used_gb = round(usage.used / (1024 ** 3), 2)
        used_pct = round((usage.used / usage.total) * 100.0, 1) if usage.total > 0 else 0.0
        return {
            "path": str(raw),
            "drive": probe.anchor or str(probe),
            "total_gb": total_gb,
            "free_gb": free_gb,
            "used_gb": used_gb,
            "used_pct": used_pct,
            "ok": True,
        }
    except Exception as exc:
        return {
            "path": str(raw),
            "drive": "",
            "total_gb": None,
            "free_gb": None,
            "used_gb": None,
            "used_pct": None,
            "ok": False,
            "error": str(exc),
        }


def check_apple_mobile_device_service() -> dict[str, Any]:
    """Sprawdza status usługi Apple Mobile Device Service na Windows."""
    if os.name != "nt":
        return {"installed": True, "running": True, "state": "non_windows"}

    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(
            ["sc", "query", "Apple Mobile Device Service"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=5,
            creationflags=creationflags,
            check=False,
        )
        out = f"{proc.stdout or ''}\n{proc.stderr or ''}"
        if proc.returncode == 1060 or "1060" in out:
            return {"installed": False, "running": False, "state": "not_installed"}
        if "4  RUNNING" in out or "RUNNING" in out.upper():
            return {"installed": True, "running": True, "state": "running"}
        if "1  STOPPED" in out or "STOPPED" in out.upper():
            return {"installed": True, "running": False, "state": "stopped"}
        return {"installed": proc.returncode == 0, "running": False, "state": "unknown"}
    except Exception as exc:
        return {"installed": False, "running": False, "state": f"error: {exc}"}


async def _check_usbmux_reachable() -> tuple[bool, str | None]:
    try:
        from pymobiledevice3 import usbmux

        await _maybe_await(usbmux.list_devices())
        return True, None
    except Exception as exc:
        return False, str(exc)


def check_recovery_mode_sync() -> dict[str, Any]:
    """Sprawdza, czy podłączony jest iPhone w trybie Recovery / DFU."""
    try:
        from pymobiledevice3.irecv import IRecv
    except Exception as exc:
        return {"supported": False, "in_recovery": False, "error": str(exc)}

    try:
        irecv = IRecv()
        try:
            mode = getattr(irecv, "mode", None)
            mode_str = str(getattr(mode, "name", mode) or "Recovery")
            ecid = getattr(irecv, "ecid", None)
            product = getattr(irecv, "product_type", None) or getattr(irecv, "hardware_model", None)
            return {
                "supported": True,
                "in_recovery": True,
                "mode": mode_str,
                "ecid": str(ecid) if ecid is not None else None,
                "product": str(product) if product else None,
            }
        finally:
            if hasattr(irecv, "close") and callable(getattr(irecv, "close")):
                try:
                    irecv.close()
                except Exception:
                    pass
    except Exception:
        return {"supported": True, "in_recovery": False}


def exit_recovery_mode_sync() -> dict[str, Any]:
    """Wysyła polecenie wyjścia z trybu Recovery (auto-boot=true + reboot)."""
    try:
        from pymobiledevice3.irecv import IRecv
    except Exception as exc:
        return {"ok": False, "message": f"Moduł IRecv niedostępny: {exc}"}

    try:
        irecv = IRecv()
        try:
            if hasattr(irecv, "set_autoboot"):
                irecv.set_autoboot(True)
            elif hasattr(irecv, "send_command"):
                irecv.send_command("setenv auto-boot true")
                irecv.send_command("saveenv")
            if hasattr(irecv, "reboot"):
                irecv.reboot()
            elif hasattr(irecv, "send_command"):
                irecv.send_command("reboot")
            return {
                "ok": True,
                "message": "Wysłano polecenie wyjścia z trybu Recovery. Poczekaj ok. 30 sekund na restart iPhone’a.",
            }
        finally:
            if hasattr(irecv, "close") and callable(getattr(irecv, "close")):
                try:
                    irecv.close()
                except Exception:
                    pass
    except Exception as exc:
        return {
            "ok": False,
            "message": f"Nie wykryto urządzenia w trybie Recovery lub nie udało się wyjść: {exc}",
        }


async def check_recovery_mode() -> dict[str, Any]:
    return await asyncio.to_thread(check_recovery_mode_sync)


async def exit_recovery_mode() -> dict[str, Any]:
    return await asyncio.to_thread(exit_recovery_mode_sync)


async def get_preflight_status() -> dict[str, Any]:
    """Zwraca ogólny stan środowiska Windows (sterowniki Apple, usbmux, iproxy, HEIC, dyski)."""
    cfg = settings_store.get()
    amds = await asyncio.to_thread(check_apple_mobile_device_service)
    usbmux_ok, usbmux_err = await _check_usbmux_reachable()
    recovery = await check_recovery_mode()
    backups_disk = await asyncio.to_thread(get_disk_space_info, cfg.files.backups_dir)
    photos_disk = await asyncio.to_thread(get_disk_space_info, cfg.files.photos_dir)
    iproxy_path = find_iproxy()

    apple_drivers_ready = bool(usbmux_ok or amds.get("running"))
    warnings: list[str] = []
    if not apple_drivers_ready:
        warnings.append(
            "Brak działającej usługi Apple Mobile Device Service (sterowników USB Apple). Zainstaluj aplikację „Urządzenia Apple” (Microsoft Store) lub iTunes, aby wykrywać iPhone’y."
        )
    if backups_disk.get("free_gb") is not None and backups_disk["free_gb"] < 10.0:
        warnings.append(
            f"Mało wolnego miejsca na dysku dla kopii zapasowych ({backups_disk['free_gb']} GB wolne)."
        )

    return {
        "apple_drivers_ready": apple_drivers_ready,
        "amds": amds,
        "usbmux_ok": usbmux_ok,
        "usbmux_error": usbmux_err,
        "iproxy_available": iproxy_path is not None,
        "heic_converter_available": heic_converter_available(),
        "recovery": recovery,
        "disks": {
            "backups": backups_disk,
            "photos": photos_disk,
        },
        "warnings": warnings,
    }


def _empty_health(udid: str) -> dict[str, Any]:
    empty_disk = {
        "path": "",
        "drive": "",
        "total_gb": None,
        "free_gb": None,
        "used_gb": None,
        "used_pct": None,
        "ok": False,
    }
    return {
        "udid": udid,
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
        "pc_disks": {
            "backups": dict(empty_disk),
            "photos": dict(empty_disk),
        },
        "backup_space_warning": False,
    }


async def stream_ios_device_health(udid: str, deep: bool = False) -> AsyncIterator[dict[str, Any]]:
    """Strumieniuje na żywo wyłącznie zweryfikowane odczyty USB (pamięć fizyczna NAND, bateria, dysk PC)."""
    del deep  # Zachowane dla zgodności sygnatury endpointu
    t0 = time.perf_counter()
    cfg = settings_store.get()
    result = _empty_health(udid)
    completed_steps: list[dict[str, Any]] = []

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

    lockdown = None
    try:
        from pymobiledevice3.lockdown import create_using_usbmux
        from pymobiledevice3.services.diagnostics import DiagnosticsService

        # 2. Połączenie Lockdown po USB
        t_step = time.perf_counter()
        yield make_event("step", "lockdown", "Łączenie z iPhone po USB (Lockdown)...")
        lockdown = await _call_nonblocking(create_using_usbmux, serial=udid, autopair=False)
        result["available"] = True
        completed_steps.append(
            {"id": "lockdown", "label": "Połączenie USB", "duration_s": round(time.perf_counter() - t_step, 2)}
        )

        # 3. Poziom naładowania baterii
        t_step = time.perf_counter()
        yield make_event("step", "battery_basic", "Odczyt poziomu naładowania baterii...")
        batt = result["battery"]
        try:
            b_basic = await _call_nonblocking(lockdown.get_value, domain="com.apple.mobile.battery")
            if isinstance(b_basic, dict):
                batt["level_pct"] = _to_int(b_basic.get("BatteryCurrentCapacity"))
                batt["is_charging"] = _to_bool(b_basic.get("BatteryIsCharging"))
                batt["external_connected"] = _to_bool(b_basic.get("ExternalConnected"))
                batt["fully_charged"] = _to_bool(b_basic.get("FullyCharged"))
        except Exception:
            pass
        completed_steps.append(
            {"id": "battery_basic", "label": "Naładowanie", "duration_s": round(time.perf_counter() - t_step, 2)}
        )
        yield make_event("update", "battery_basic", "Odczytano poziom naładowania")

        # 4. Szczegółowa kondycja baterii (cykle, pojemność mAh, temperatura)
        t_step = time.perf_counter()
        yield make_event("step", "battery_diag", "Odczyt kondycji baterii (cykle, mAh)...")
        try:
            diag = DiagnosticsService(lockdown=lockdown)
            raw_batt: dict[str, Any] = {}
            try:
                b_diag = await _call_nonblocking(diag.get_battery)
                if isinstance(b_diag, dict):
                    raw_batt.update(b_diag)
            except Exception:
                pass

            if not isinstance(raw_batt.get("BatteryData"), dict) and hasattr(diag, "ioregistry"):
                try:
                    io_batt = await _call_nonblocking(diag.ioregistry, name="AppleSmartBattery")
                    if isinstance(io_batt, dict):
                        raw_batt.update(io_batt)
                except Exception:
                    pass

            batt_data = raw_batt.get("BatteryData")
            if not isinstance(batt_data, dict):
                batt_data = {}

            if batt["level_pct"] is None:
                batt["level_pct"] = _to_int(
                    raw_batt.get("CurrentCapacity")
                    or batt_data.get("CurrentCapacity")
                    or raw_batt.get("BatteryCurrentCapacity")
                )
            if batt["is_charging"] is None:
                batt["is_charging"] = _to_bool(raw_batt.get("IsCharging"))
            if batt["external_connected"] is None:
                batt["external_connected"] = _to_bool(raw_batt.get("ExternalConnected"))
            if batt["fully_charged"] is None:
                batt["fully_charged"] = _to_bool(
                    raw_batt.get("FullyCharged")
                    if raw_batt.get("FullyCharged") is not None
                    else batt_data.get("FullyCharged")
                )

            adapter = raw_batt.get("AdapterDetails")
            if isinstance(adapter, dict) and batt["external_connected"]:
                watts = _to_int(adapter.get("Watts"))
                if watts and watts > 0:
                    batt["adapter_watts"] = watts

            cycles = _to_int(raw_batt.get("CycleCount") or batt_data.get("CycleCount"))
            design = _to_int(raw_batt.get("DesignCapacity") or batt_data.get("DesignCapacity"))
            nominal = (
                _to_int(batt_data.get("NominalChargeCapacity"))
                or _to_int(raw_batt.get("NominalChargeCapacity"))
                or _to_int(batt_data.get("AppleRawMaxCapacity"))
                or _to_int(raw_batt.get("AppleRawMaxCapacity"))
                or _to_int(batt_data.get("FullChargeCapacity"))
                or _to_int(raw_batt.get("FullChargeCapacity"))
            )

            health_pct: float | None = None
            if design and design > 0 and nominal and nominal > 0:
                health_pct = round(min(105.0, (nominal / design) * 100.0), 1)
            else:
                explicit_pct = _to_int(
                    batt_data.get("MaximumCapacityPercent")
                    or raw_batt.get("MaximumCapacityPercent")
                )
                if explicit_pct is not None and 1 <= explicit_pct <= 105:
                    health_pct = float(explicit_pct)

            temp_raw = _to_int(raw_batt.get("Temperature") or batt_data.get("Temperature"))
            temp_c: float | None = None
            if temp_raw is not None and 0 < temp_raw < 10000:
                temp_c = round(temp_raw / 100.0, 1)

            batt["cycle_count"] = cycles
            batt["design_capacity_mah"] = design
            batt["nominal_capacity_mah"] = nominal
            batt["health_pct"] = health_pct
            batt["temperature_c"] = temp_c
        except Exception:
            pass
        completed_steps.append(
            {"id": "battery_diag", "label": "Kondycja baterii", "duration_s": round(time.perf_counter() - t_step, 2)}
        )
        yield make_event("update", "battery_diag", "Odczytano kondycję baterii")

        # 5. Fizyczny stan pamięci NAND (com.apple.disk_usage — bez zgadywania CacheDelete)
        t_step = time.perf_counter()
        yield make_event("step", "storage_fast", "Odczyt pamięci NAND (com.apple.disk_usage)...")
        storage = result["storage"]
        try:
            disk = await _call_nonblocking(lockdown.get_value, domain="com.apple.disk_usage")
            if isinstance(disk, dict):
                total_disk = _to_int(disk.get("TotalDiskCapacity"))
                data_cap = _to_int(disk.get("TotalDataCapacity"))
                sys_cap = _to_int(disk.get("TotalSystemCapacity"))
                amount_avail = _to_int(disk.get("AmountDataAvailable"))

                total_gb = _bytes_to_gb_decimal(total_disk)
                data_cap_gb = _bytes_to_gb_decimal(data_cap)
                system_gb = _bytes_to_gb_decimal(sys_cap)
                free_phys_gb = _bytes_to_gb_decimal(amount_avail)

                base_cap = total_disk or data_cap
                used_phys_gb: float | None = None
                used_phys_pct: float | None = None
                if base_cap is not None and amount_avail is not None and base_cap > 0:
                    used_bytes = max(0, base_cap - amount_avail)
                    used_phys_gb = _bytes_to_gb_decimal(used_bytes)
                    used_phys_pct = round((used_bytes / base_cap) * 100.0, 1)

                low_warn = bool(free_phys_gb is not None and free_phys_gb < 3.0)

                storage.update(
                    {
                        "total_gb": total_gb,
                        "data_capacity_gb": data_cap_gb,
                        "system_gb": system_gb,
                        "used_gb": used_phys_gb,
                        "free_gb": free_phys_gb,
                        "used_pct": used_phys_pct,
                        "used_physical_gb": used_phys_gb,
                        "free_physical_gb": free_phys_gb,
                        "used_physical_pct": used_phys_pct,
                        "low_storage_warning": low_warn,
                    }
                )

                # Ostrożny próg ostrzeżenia dysku PC pod kopię zapasową
                if used_phys_gb is not None and backups_disk.get("free_gb") is not None:
                    result["backup_space_warning"] = bool(backups_disk["free_gb"] < used_phys_gb)
        except Exception:
            pass
        completed_steps.append(
            {"id": "storage_fast", "label": "Pamięć NAND", "duration_s": round(time.perf_counter() - t_step, 2)}
        )
        yield make_event("update", "storage_fast", "Odczytano pamięć fizyczną NAND")
        yield make_event("done", "done", "Diagnostyka aktualna")

    except Exception as exc:
        err = str(exc)
        low = err.lower()
        if "password" in low or "locked" in low:
            result["error"] = "Telefon jest zablokowany — odblokuj, aby odczytać pamięć i baterię."
        elif "pair" in low or "trust" in low:
            result["error"] = "Komputer nie jest jeszcze zatwierdzony na telefonie."
        else:
            result["error"] = err[:160]
        yield make_event("error", "error", result["error"])
    finally:
        try:
            if (
                lockdown is not None
                and hasattr(lockdown, "close")
                and callable(getattr(lockdown, "close"))
            ):
                await _maybe_await(lockdown.close())
        except Exception:
            pass


async def get_ios_device_health(udid: str, deep: bool = False) -> dict[str, Any]:
    """Zwraca końcowy obiekt diagnostyki iPhone'a."""
    final_health = _empty_health(udid)
    async for ev in stream_ios_device_health(udid, deep=deep):
        if isinstance(ev.get("health"), dict):
            final_health = ev["health"]
    return final_health
