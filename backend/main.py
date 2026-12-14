import asyncio
from contextlib import asynccontextmanager
from datetime import datetime
import json
import pathlib
import re
import tempfile
import traceback
from typing import Any, Literal

from fastapi import Body, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, ValidationError

from core.base_driver import BaseDeviceDriver, DeviceInfo
from core.drivers.ios_driver import IOSDeviceDriver, discover_ios_devices, find_iproxy
from core.drivers.ios_services import (
    backup_manager,
    browse_folder_dialog,
    copy_png_to_clipboard,
    is_tunneld_running,
    launch_tunneld_elevated,
    configure_backup_encryption_sync,
    get_backup_encryption_status,
    open_directory,
    photos_manager,
    read_tail_log,
    restore_manager,
    wda_manager,
)
from core.backup_explorer import (
    BackupExplorerError,
    BackupPasswordRequiredError,
    WrongBackupPasswordError,
    export_backup_data,
    get_backup_calls,
    get_backup_chat_messages,
    get_backup_chats,
    get_backup_contacts,
    get_backup_notes,
    get_backup_summary,
    list_local_backups,
    resolve_backup_dir,
)
from core.house_arrest import (
    APP_FILES_DIR,
    download_app_file,
    list_app_files,
    list_file_sharing_apps,
    upload_app_file,
)
from core.device_health import (
    check_recovery_mode,
    exit_recovery_mode,
    get_ios_device_health,
    get_preflight_status,
    stream_ios_device_health,
)
from core.photo_processor import heic_converter_available
from core.android_services import (
    AndroidExportScope,
    android_export_manager,
    scrcpy_manager,
)
from core.drivers.android_driver import (
    capture_android_screenshot_sync,
    discover_android_devices,
    find_adb,
    find_scrcpy,
    get_android_device_health,
    send_android_button,
    stream_android_device_health,
)
from core.screen_recorder import (
    QUICK_ACTIONS,
    execute_ios_quick_action,
    find_ffmpeg_exe,
    recording_manager,
)
from core.settings_store import ROOT_DIR, settings_store

active_drivers: dict[str, BaseDeviceDriver] = {}

_last_android_devices: dict[str, Any] = {}


async def _find_android_device(device_id: str) -> Any | None:
    cached = _last_android_devices.get(device_id)
    if cached is not None:
        return cached
    try:
        devs = await discover_android_devices()
    except Exception:
        return None
    _last_android_devices.clear()
    for d in devs:
        _last_android_devices[d.id] = d
    return _last_android_devices.get(device_id)

_boot_ios_cfg = settings_store.get().ios_engine
BOOT_ENGINE_PORT = _boot_ios_cfg.engine_port
BOOT_WDA_BASE_PORT = _boot_ios_cfg.wda_base_port
BOOT_MJPEG_BASE_PORT = _boot_ios_cfg.mjpeg_base_port


def _merge_driver_info(driver: IOSDeviceDriver, fresh: DeviceInfo) -> None:
    """Zachowuje aktywny tunel i ustawienia strumienia przy odświeżaniu obiektu urządzenia."""
    prev = driver.info
    fresh.tunnel_backend = driver._tunnel_backend
    fresh.stream_fps = prev.stream_fps
    fresh.stream_scale = prev.stream_scale
    fresh.stream_quality = prev.stream_quality
    fresh.stream_url = prev.stream_url
    driver.info = fresh


def _settings_payload() -> dict[str, Any]:
    cfg = settings_store.get()
    restart_required = (
        cfg.ios_engine.engine_port != BOOT_ENGINE_PORT
        or cfg.ios_engine.wda_base_port != BOOT_WDA_BASE_PORT
        or cfg.ios_engine.mjpeg_base_port != BOOT_MJPEG_BASE_PORT
    )
    return {
        "settings": cfg.model_dump(),
        "active_ports": {
            "engine_port": BOOT_ENGINE_PORT,
            "wda_base_port": BOOT_WDA_BASE_PORT,
            "mjpeg_base_port": BOOT_MJPEG_BASE_PORT,
        },
        "restart_required": restart_required,
    }


def _create_ios_driver(device: DeviceInfo) -> IOSDeviceDriver:
    offset = len(active_drivers)
    return IOSDeviceDriver(
        device,
        wda_port=BOOT_WDA_BASE_PORT + offset,
        mjpeg_port=BOOT_MJPEG_BASE_PORT + offset,
    )


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    wda_manager.shutdown_all()
    backup_manager.shutdown_all()
    photos_manager.shutdown_all()
    restore_manager.shutdown_all()
    recording_manager.shutdown_all()
    scrcpy_manager.shutdown_all()
    android_export_manager.shutdown_all()
    for driver in list(active_drivers.values()):
        await driver.disconnect()
    active_drivers.clear()


app = FastAPI(title="OmniControl Engine", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:1420", "tauri://localhost", "http://tauri.localhost"],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|tauri\.localhost)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class TouchPayload(BaseModel):
    kind: Literal["tap", "swipe"]
    x1: int
    y1: int
    x2: int | None = None
    y2: int | None = None
    duration_ms: int = 40


class ButtonPayload(BaseModel):
    button: Literal["home", "lock", "unlock", "volumeUp", "volumeDown", "back", "appSwitcher"]


class TypePayload(BaseModel):
    text: str


class StreamSettingsPayload(BaseModel):
    fps: int
    scale: int
    quality: int


class BackupPayload(BaseModel):
    full: bool = False


class PhotosExportPayload(BaseModel):
    media_filter: Literal["all", "photos", "videos"] = "all"
    skip_existing: bool = True
    organize_by_date: bool = False
    convert_heic: bool = False


class WdaStartPayload(BaseModel):
    force_redetect: bool = False


class AppActionPayload(BaseModel):
    bundle_id: str


class BrowseFolderPayload(BaseModel):
    initial_dir: str = ""


class OpenFolderPayload(BaseModel):
    target: Literal["backups", "screenshots", "photos", "recordings", "app_files", "root"] | None = None
    path: str | None = None


@app.get("/api/health")
async def health():
    return {"status": "ok", "engine_port": BOOT_ENGINE_PORT}


@app.get("/api/settings")
async def get_settings():
    return _settings_payload()


@app.patch("/api/settings")
async def patch_settings(payload: dict[str, Any] = Body(...)):
    prev = settings_store.get()
    try:
        updated = settings_store.update(payload)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors())

    tunnels_restarted = False
    if updated.stream.preferred_tunnel != prev.stream.preferred_tunnel:
        for driver in list(active_drivers.values()):
            if isinstance(driver, IOSDeviceDriver) and driver.info.state == "ready":
                await driver.restart_tunnels()
                tunnels_restarted = True
    elif isinstance(payload.get("stream"), dict) and any(
        k in payload["stream"] for k in ("default_fps", "default_scale", "default_quality")
    ):
        for driver in list(active_drivers.values()):
            if isinstance(driver, IOSDeviceDriver) and driver.info.state == "ready":
                await driver.update_stream_settings(
                    updated.stream.default_fps,
                    updated.stream.default_scale,
                    updated.stream.default_quality,
                    persist=False,
                )

    result = _settings_payload()
    result["tunnels_restarted"] = tunnels_restarted
    return result


@app.post("/api/settings/reset")
async def reset_settings():
    settings_store.reset()
    return _settings_payload()


@app.post("/api/system/browse-folder")
async def browse_folder(payload: BrowseFolderPayload | None = Body(default=None)):
    initial = payload.initial_dir if payload else ""
    selected = await asyncio.to_thread(browse_folder_dialog, initial)
    return {"path": selected}


@app.post("/api/system/open-folder")
async def open_folder(payload: OpenFolderPayload):
    cfg = settings_store.get()
    if payload.target == "backups":
        target_path = cfg.files.backups_dir
    elif payload.target == "screenshots":
        target_path = cfg.files.screenshots_dir
    elif payload.target == "photos":
        target_path = cfg.files.photos_dir
    elif payload.target == "recordings":
        target_path = cfg.files.recordings_dir
    elif payload.target == "app_files":
        target_path = str(APP_FILES_DIR)
    elif payload.target == "root":
        target_path = str(ROOT_DIR)
    elif payload.path and payload.path.strip():
        target_path = payload.path.strip()
    else:
        raise HTTPException(status_code=400, detail="Nie podano ścieżki ani folderu docelowego.")
    opened = await asyncio.to_thread(open_directory, target_path)
    return {"ok": True, "path": opened}


@app.post("/api/system/clear-apps-cache")
async def clear_all_apps_cache():
    cleared = 0
    for driver in list(active_drivers.values()):
        if isinstance(driver, IOSDeviceDriver):
            driver.clear_apps_cache()
            cleared += 1
    return {"ok": True, "cleared": cleared}


@app.get("/api/system/diagnostics")
async def get_diagnostics():
    cfg = settings_store.get()
    tunneld_ok = await is_tunneld_running()
    iproxy_path = find_iproxy()
    backups_size_mb = await asyncio.to_thread(backup_manager.get_total_backups_size_mb)
    photos_size_mb = await asyncio.to_thread(photos_manager.get_total_photos_size_mb)
    recordings_size_mb = await asyncio.to_thread(recording_manager.get_total_recordings_size_mb)
    logs_out = await asyncio.to_thread(read_tail_log, "backend_out.log", 80)
    logs_err = await asyncio.to_thread(read_tail_log, "backend_err.log", 80)

    active_list = []
    for dev_id, driver in list(active_drivers.items()):
        if isinstance(driver, IOSDeviceDriver):
            wda_st = wda_manager.get_status(dev_id)
            active_list.append(
                {
                    "id": dev_id,
                    "name": driver.info.name,
                    "state": driver.info.state,
                    "tunnel_backend": driver._tunnel_backend,
                    "wda_port": driver.wda_port,
                    "mjpeg_port": driver.mjpeg_port,
                    "wda_running": wda_st["running"],
                    "wda_status": wda_st["status"],
                }
            )

    return {
        "engine_online": True,
        "engine_port": BOOT_ENGINE_PORT,
        "configured_engine_port": cfg.ios_engine.engine_port,
        "wda_base_port": BOOT_WDA_BASE_PORT,
        "mjpeg_base_port": BOOT_MJPEG_BASE_PORT,
        "restart_required": (
            cfg.ios_engine.engine_port != BOOT_ENGINE_PORT
            or cfg.ios_engine.wda_base_port != BOOT_WDA_BASE_PORT
            or cfg.ios_engine.mjpeg_base_port != BOOT_MJPEG_BASE_PORT
        ),
        "tunneld_running": tunneld_ok,
        "iproxy_available": iproxy_path is not None,
        "heic_converter_available": heic_converter_available(),
        "iproxy_path": str(iproxy_path) if iproxy_path else None,
        "backups_dir": cfg.files.backups_dir,
        "backups_size_mb": backups_size_mb,
        "photos_dir": cfg.files.photos_dir,
        "photos_size_mb": photos_size_mb,
        "recordings_dir": cfg.files.recordings_dir,
        "recordings_size_mb": recordings_size_mb,
        "ffmpeg_available": find_ffmpeg_exe() is not None,
        "adb_available": find_adb() is not None,
        "adb_path": find_adb(),
        "scrcpy_available": find_scrcpy() is not None,
        "scrcpy_path": find_scrcpy(),
        "screenshots_dir": cfg.files.screenshots_dir,
        "wda_bundle_id_cached": cfg.ios_engine.wda_bundle_id,
        "active_devices": active_list,
        "logs_out": logs_out,
        "logs_err": logs_err,
    }


@app.get("/api/system/preflight")
async def system_preflight():
    data = await get_preflight_status()
    adb_p = find_adb()
    scrcpy_p = find_scrcpy()
    data["adb_available"] = adb_p is not None
    data["adb_path"] = adb_p
    data["scrcpy_available"] = scrcpy_p is not None
    data["scrcpy_path"] = scrcpy_p
    return data


@app.get("/api/system/recovery/status")
async def recovery_status():
    return await check_recovery_mode()


@app.post("/api/system/recovery/exit")
async def recovery_exit():
    return await exit_recovery_mode()


@app.get("/api/devices/{device_id}/health")
async def device_health(device_id: str, deep: bool = False):
    if device_id in _last_android_devices or (
        device_id not in active_drivers and await _find_android_device(device_id) is not None
    ):
        return await get_android_device_health(device_id)
    return await get_ios_device_health(device_id, deep=deep)


@app.get("/api/devices/{device_id}/health/stream")
async def device_health_stream(device_id: str, deep: bool = False):
    is_android = device_id in _last_android_devices or (
        device_id not in active_drivers and await _find_android_device(device_id) is not None
    )

    async def event_gen():
        stream = (
            stream_android_device_health(device_id)
            if is_android
            else stream_ios_device_health(device_id, deep=deep)
        )
        async for ev in stream:
            yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/system/shutdown")
async def shutdown_engine():
    wda_manager.shutdown_all()
    backup_manager.shutdown_all()
    photos_manager.shutdown_all()
    restore_manager.shutdown_all()
    recording_manager.shutdown_all()
    scrcpy_manager.shutdown_all()
    android_export_manager.shutdown_all()
    for driver in list(active_drivers.values()):
        await driver.disconnect()
    active_drivers.clear()
    return {"ok": True}


@app.post("/api/system/start-tunneld")
async def start_tunneld():
    if await is_tunneld_running():
        return {"ok": True, "already_running": True}
    launch_tunneld_elevated()
    return {"ok": True, "already_running": False}


@app.get("/api/devices")
async def list_devices():
    ios_res, android_res = await asyncio.gather(
        discover_ios_devices(),
        discover_android_devices(),
        return_exceptions=True,
    )
    devices = []
    errors = []

    if isinstance(ios_res, Exception):
        traceback.print_exception(type(ios_res), ios_res, ios_res.__traceback__)
        errors.append(str(ios_res))
    else:
        devices.extend(ios_res)

    if isinstance(android_res, Exception):
        traceback.print_exception(type(android_res), android_res, android_res.__traceback__)
    else:
        _last_android_devices.clear()
        for adev in android_res:
            _last_android_devices[adev.id] = adev
        devices.extend(android_res)

    if not devices and errors:
        return {"devices": [], "error": errors[0]}

    result = []
    for dev in devices:
        existing = active_drivers.get(dev.id)
        if existing and isinstance(existing, IOSDeviceDriver):
            dev.state = existing.info.state
            dev.screen_width = existing.info.screen_width
            dev.screen_height = existing.info.screen_height
            dev.stream_url = existing.info.stream_url
            dev.tunnel_backend = existing._tunnel_backend
            dev.stream_fps = existing.info.stream_fps
            dev.stream_scale = existing.info.stream_scale
            dev.stream_quality = existing.info.stream_quality
        result.append(dev.to_dict())
    return {"devices": result}


@app.get("/api/devices/{device_id}/services")
async def get_device_services(device_id: str):
    tunneld_ok = await is_tunneld_running()
    return {
        "tunneld_running": tunneld_ok,
        "wda": wda_manager.get_status(device_id),
        "backup": backup_manager.get_status(device_id),
        "photos": photos_manager.get_status(device_id),
        "restore": restore_manager.get_status(device_id),
        "recording": recording_manager.get_status(device_id),
        "scrcpy": scrcpy_manager.get_status(device_id),
        "android_export": android_export_manager.get_status(device_id),
    }


@app.post("/api/devices/{device_id}/wda/detect")
async def detect_device_wda(device_id: str):
    devices = await discover_ios_devices()
    if not any(d.id == device_id for d in devices):
        raise HTTPException(status_code=404, detail="Nie wykryto urządzenia na USB.")
    bundle_id = await wda_manager.detect_and_save_bundle_id(
        udid=device_id,
        multi_device=len(devices) > 1,
    )
    return {
        "found": bool(bundle_id),
        "bundle_id": bundle_id or "",
        "settings": settings_store.get_dict(),
    }


@app.post("/api/devices/{device_id}/wda/start")
async def start_device_wda(device_id: str, payload: WdaStartPayload | None = Body(default=None)):
    devices = await discover_ios_devices()
    dev = next((d for d in devices if d.id == device_id), None)
    if not dev:
        raise HTTPException(status_code=404, detail="Nie wykryto urządzenia na USB.")

    wda_state = await wda_manager.start_wda(
        udid=device_id,
        os_version=dev.os_version,
        multi_device=len(devices) > 1,
        force_redetect=bool(payload.force_redetect) if payload else False,
    )

    device_dict = dev.to_dict()
    if wda_state["running"]:
        driver = active_drivers.get(device_id)
        if driver is None:
            driver = _create_ios_driver(dev)
            active_drivers[device_id] = driver
        elif isinstance(driver, IOSDeviceDriver):
            _merge_driver_info(driver, dev)
        updated = await driver.connect()
        device_dict = updated.to_dict()

    return {"wda": wda_state, "device": device_dict}


@app.post("/api/devices/{device_id}/wda/stop")
async def stop_device_wda(device_id: str):
    wda_manager.stop_wda(device_id)
    driver = active_drivers.get(device_id)
    if driver and isinstance(driver, IOSDeviceDriver):
        driver.info.state = "needs_agent"
    return {"ok": True}


@app.post("/api/devices/{device_id}/tunnel/restart")
async def restart_device_tunnel(device_id: str):
    driver = active_drivers.get(device_id)
    if driver is None:
        devices = {d.id: d for d in await discover_ios_devices()}
        if device_id not in devices:
            raise HTTPException(status_code=404, detail="Nie wykryto urządzenia na USB.")
        driver = _create_ios_driver(devices[device_id])
        active_drivers[device_id] = driver
        updated = await driver.connect()
        return {"device": updated.to_dict()}

    if not isinstance(driver, IOSDeviceDriver):
        raise HTTPException(status_code=400, detail="Sterownik nie obsługuje restartu tunelu.")
    updated = await driver.restart_tunnels()
    return {"device": updated.to_dict()}


@app.post("/api/devices/{device_id}/backup/start")
async def start_device_backup(device_id: str, payload: BackupPayload):
    devices = await discover_ios_devices()
    if not any(d.id == device_id for d in devices):
        raise HTTPException(status_code=404, detail="Nie wykryto urządzenia na USB.")
    status = backup_manager.start_backup(
        udid=device_id,
        full=payload.full,
        multi_device=len(devices) > 1,
    )
    return {"backup": status}


@app.post("/api/devices/{device_id}/backup/cancel")
async def cancel_device_backup(device_id: str):
    return {"backup": backup_manager.cancel_backup(device_id)}


@app.post("/api/devices/{device_id}/backup/open")
async def open_device_backup(device_id: str):
    folder = backup_manager.open_folder(device_id)
    return {"ok": True, "folder": folder}


@app.post("/api/devices/{device_id}/photos/start")
async def start_device_photos_export(
    device_id: str,
    payload: PhotosExportPayload | None = Body(default=None),
):
    devices = await discover_ios_devices()
    if not any(d.id == device_id for d in devices):
        raise HTTPException(status_code=404, detail="Nie wykryto urządzenia na USB.")
    opts = payload or PhotosExportPayload()
    status = photos_manager.start_export(
        udid=device_id,
        media_filter=opts.media_filter,
        skip_existing=opts.skip_existing,
        organize_by_date=opts.organize_by_date,
        convert_heic=opts.convert_heic,
    )
    return {"photos": status}


@app.post("/api/devices/{device_id}/photos/cancel")
async def cancel_device_photos_export(device_id: str):
    return {"photos": photos_manager.cancel_export(device_id)}


@app.post("/api/devices/{device_id}/photos/open")
async def open_device_photos_folder(device_id: str):
    folder = photos_manager.open_folder(device_id)
    return {"ok": True, "folder": folder}


@app.post("/api/devices/{device_id}/connect")
async def connect_device(device_id: str):
    devices = {d.id: d for d in await discover_ios_devices()}
    if device_id not in devices:
        adev = await _find_android_device(device_id)
        if adev is not None:
            return {"device": adev.to_dict()}
        raise HTTPException(status_code=404, detail="Nie wykryto urządzenia na USB.")

    driver = active_drivers.get(device_id)
    if driver is None:
        driver = _create_ios_driver(devices[device_id])
        active_drivers[device_id] = driver
    elif isinstance(driver, IOSDeviceDriver):
        _merge_driver_info(driver, devices[device_id])

    updated = await driver.connect()
    return {"device": updated.to_dict()}


@app.post("/api/devices/{device_id}/stream-settings")
async def update_stream_settings(device_id: str, payload: StreamSettingsPayload):
    driver = active_drivers.get(device_id)
    if not driver:
        raise HTTPException(status_code=404, detail="Urządzenie nie jest połączone.")
    updated = await driver.update_stream_settings(payload.fps, payload.scale, payload.quality)
    return {"device": updated.to_dict()}


@app.get("/api/devices/{device_id}/stream")
async def stream_device(device_id: str):
    driver = active_drivers.get(device_id)
    if not driver:
        raise HTTPException(status_code=404, detail="Urządzenie nie jest połączone.")
    content_type, gen = await driver.stream_mjpeg()
    return StreamingResponse(gen, media_type=content_type)


@app.post("/api/devices/{device_id}/touch")
async def touch_device(device_id: str, payload: TouchPayload):
    driver = active_drivers.get(device_id)
    if not driver:
        raise HTTPException(status_code=404, detail="Urządzenie nie jest połączone.")
    if payload.kind == "tap":
        await driver.tap(payload.x1, payload.y1, hold_ms=payload.duration_ms)
    else:
        await driver.swipe(
            payload.x1,
            payload.y1,
            payload.x2 if payload.x2 is not None else payload.x1,
            payload.y2 if payload.y2 is not None else payload.y1,
            duration_ms=payload.duration_ms,
        )
    return {"ok": True}


@app.post("/api/devices/{device_id}/button")
async def button_device(device_id: str, payload: ButtonPayload):
    driver = active_drivers.get(device_id)
    if driver:
        await driver.press_button(payload.button)
        return {"ok": True}
    if await _find_android_device(device_id) is not None:
        ok = await send_android_button(device_id, payload.button)
        if not ok:
            raise HTTPException(status_code=502, detail="Nie udało się wysłać przycisku ADB.")
        return {"ok": True}
    raise HTTPException(status_code=404, detail="Urządzenie nie jest połączone.")


@app.post("/api/devices/{device_id}/type")
async def type_device(device_id: str, payload: TypePayload):
    driver = active_drivers.get(device_id)
    if not driver:
        raise HTTPException(status_code=404, detail="Urządzenie nie jest połączone.")
    await driver.type_text(payload.text)
    return {"ok": True}


@app.get("/api/devices/{device_id}/apps")
async def list_device_apps(device_id: str, refresh: bool = False):
    driver = active_drivers.get(device_id)
    if not driver or not isinstance(driver, IOSDeviceDriver):
        raise HTTPException(status_code=404, detail="Urządzenie nie jest połączone.")
    apps = await driver.list_apps(force_refresh=refresh)
    return {"apps": apps}


@app.post("/api/devices/{device_id}/apps/activate")
async def activate_device_app(device_id: str, payload: AppActionPayload):
    driver = active_drivers.get(device_id)
    if not driver or not isinstance(driver, IOSDeviceDriver):
        raise HTTPException(status_code=404, detail="Urządzenie nie jest połączone.")
    ok = await driver.activate_app(payload.bundle_id)
    if not ok:
        raise HTTPException(status_code=502, detail="Nie udało się otworzyć aplikacji.")
    return {"ok": True}


@app.post("/api/devices/{device_id}/apps/terminate")
async def terminate_device_app(device_id: str, payload: AppActionPayload):
    driver = active_drivers.get(device_id)
    if not driver or not isinstance(driver, IOSDeviceDriver):
        raise HTTPException(status_code=404, detail="Urządzenie nie jest połączone.")
    ok = await driver.terminate_app(payload.bundle_id)
    return {"ok": ok}


@app.post("/api/devices/{device_id}/apps/clear-cache")
async def clear_device_apps_cache(device_id: str):
    driver = active_drivers.get(device_id)
    if driver and isinstance(driver, IOSDeviceDriver):
        driver.clear_apps_cache()
    return {"ok": True}


@app.get("/api/devices/{device_id}/screenshot")
async def screenshot_device(device_id: str):
    driver = active_drivers.get(device_id)
    if not driver:
        raise HTTPException(status_code=404, detail="Urządzenie nie jest połączone.")
    png_bytes = await driver.screenshot()
    return Response(content=png_bytes, media_type="image/png")


@app.post("/api/devices/{device_id}/screenshot/capture")
async def capture_device_screenshot(device_id: str):
    driver = active_drivers.get(device_id)
    if driver and isinstance(driver, IOSDeviceDriver):
        png_bytes = await driver.screenshot()
        device_display_name = driver.info.name
    else:
        adev = await _find_android_device(device_id)
        if not adev:
            raise HTTPException(status_code=404, detail="Urządzenie nie jest połączone.")
        try:
            png_bytes = await asyncio.to_thread(capture_android_screenshot_sync, device_id)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=str(exc))
        device_display_name = adev.name

    if not png_bytes:
        raise HTTPException(status_code=502, detail="Nie udało się pobrać zrzutu ekranu.")

    files_cfg = settings_store.get().files
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", device_display_name).strip("_") or "Device"
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    filename = f"{safe_name}_{ts}.png"

    saved_path: str | None = None
    copied = False

    if files_cfg.screenshot_save_to_disk:
        out_dir = pathlib.Path(files_cfg.screenshots_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        target = out_dir / filename
        await asyncio.to_thread(target.write_bytes, png_bytes)
        saved_path = str(target)
        if files_cfg.screenshot_copy_clipboard:
            copied = await asyncio.to_thread(copy_png_to_clipboard, target)
    elif files_cfg.screenshot_copy_clipboard:
        tmp_path: pathlib.Path | None = None
        try:
            with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
                tmp.write(png_bytes)
                tmp_path = pathlib.Path(tmp.name)
            copied = await asyncio.to_thread(copy_png_to_clipboard, tmp_path)
        finally:
            if tmp_path:
                tmp_path.unlink(missing_ok=True)

    return {
        "ok": True,
        "saved": saved_path is not None,
        "copied": copied,
        "path": saved_path,
        "filename": filename,
    }




# ===========================================================================
# FAZA 2: Backup Explorer, Szyfrowanie / Przywracanie, Pliki aplikacji
# ===========================================================================

class BackupPasswordPayload(BaseModel):
    password: str | None = None


class BackupContactsPayload(BaseModel):
    password: str | None = None
    query: str = ""


class BackupMessagesPayload(BaseModel):
    password: str | None = None
    limit: int = 400


class BackupCallsPayload(BaseModel):
    password: str | None = None
    limit: int = 500


class BackupExportPayload(BaseModel):
    kind: Literal[
        "all",
        "contacts_vcf",
        "contacts_csv",
        "messages_html",
        "messages_csv",
        "notes_html",
        "notes_txt",
        "calls_csv",
    ] = "all"
    password: str | None = None
    chat_id: int | None = None


class BackupEncryptionPayload(BaseModel):
    action: Literal["on", "off", "change"]
    password: str
    new_password: str | None = None


class BackupRestorePayload(BaseModel):
    backup_id: str
    password: str | None = None
    reboot: bool = True
    restore_settings: bool = True
    restore_system: bool = True
    skip_apps: bool = False


class AppFileDownloadPayload(BaseModel):
    remote_path: str
    app_name: str | None = None


def _raise_backup_http_error(exc: Exception) -> None:
    if isinstance(exc, BackupPasswordRequiredError):
        raise HTTPException(
            status_code=401,
            detail={"code": "password_required", "message": str(exc)},
        )
    if isinstance(exc, WrongBackupPasswordError):
        raise HTTPException(
            status_code=403,
            detail={"code": "wrong_password", "message": str(exc)},
        )
    if isinstance(exc, BackupExplorerError):
        raise HTTPException(status_code=400, detail=str(exc))
    raise HTTPException(status_code=500, detail=str(exc))


@app.get("/api/backups")
async def api_list_backups():
    backups = await asyncio.to_thread(list_local_backups)
    return {"backups": backups}


@app.post("/api/backups/{backup_id}/summary")
async def api_backup_summary(backup_id: str, payload: BackupPasswordPayload | None = Body(default=None)):
    pwd = payload.password if payload else None
    try:
        return await asyncio.to_thread(get_backup_summary, backup_id, pwd)
    except Exception as exc:
        _raise_backup_http_error(exc)


@app.post("/api/backups/{backup_id}/contacts")
async def api_backup_contacts(backup_id: str, payload: BackupContactsPayload | None = Body(default=None)):
    pwd = payload.password if payload else None
    query = payload.query if payload else ""
    try:
        items = await asyncio.to_thread(get_backup_contacts, backup_id, pwd, query)
        return {"contacts": items}
    except Exception as exc:
        _raise_backup_http_error(exc)


@app.post("/api/backups/{backup_id}/chats")
async def api_backup_chats(backup_id: str, payload: BackupPasswordPayload | None = Body(default=None)):
    pwd = payload.password if payload else None
    try:
        items = await asyncio.to_thread(get_backup_chats, backup_id, pwd)
        return {"chats": items}
    except Exception as exc:
        _raise_backup_http_error(exc)


@app.post("/api/backups/{backup_id}/chats/{chat_id}/messages")
async def api_backup_chat_messages(
    backup_id: str,
    chat_id: int,
    payload: BackupMessagesPayload | None = Body(default=None),
):
    pwd = payload.password if payload else None
    limit = payload.limit if payload else 400
    try:
        items = await asyncio.to_thread(get_backup_chat_messages, backup_id, chat_id, pwd, limit)
        return {"messages": items}
    except Exception as exc:
        _raise_backup_http_error(exc)


@app.post("/api/backups/{backup_id}/notes")
async def api_backup_notes(backup_id: str, payload: BackupPasswordPayload | None = Body(default=None)):
    pwd = payload.password if payload else None
    try:
        items = await asyncio.to_thread(get_backup_notes, backup_id, pwd)
        return {"notes": items}
    except Exception as exc:
        _raise_backup_http_error(exc)


@app.post("/api/backups/{backup_id}/calls")
async def api_backup_calls(backup_id: str, payload: BackupCallsPayload | None = Body(default=None)):
    pwd = payload.password if payload else None
    limit = payload.limit if payload else 500
    try:
        items = await asyncio.to_thread(get_backup_calls, backup_id, pwd, limit)
        return {"calls": items}
    except Exception as exc:
        _raise_backup_http_error(exc)


@app.post("/api/backups/{backup_id}/export")
async def api_backup_export(backup_id: str, payload: BackupExportPayload):
    try:
        return await asyncio.to_thread(
            export_backup_data,
            backup_id,
            payload.kind,
            payload.password,
            payload.chat_id,
        )
    except Exception as exc:
        _raise_backup_http_error(exc)


@app.get("/api/devices/{device_id}/backup/encryption")
async def api_get_backup_encryption(device_id: str):
    return await get_backup_encryption_status(device_id)


@app.post("/api/devices/{device_id}/backup/encryption")
async def api_set_backup_encryption(device_id: str, payload: BackupEncryptionPayload):
    devices = await discover_ios_devices()
    if not any(d.id == device_id for d in devices):
        raise HTTPException(status_code=404, detail="Nie wykryto urządzenia na USB.")
    res = await asyncio.to_thread(
        configure_backup_encryption_sync,
        device_id,
        payload.action,
        payload.password,
        payload.new_password,
        len(devices) > 1,
    )
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=res.get("message", "Błąd konfiguracji szyfrowania."))
    status = await get_backup_encryption_status(device_id)
    return {"ok": True, "message": res["message"], "encrypted": status.get("encrypted", False)}


@app.post("/api/devices/{device_id}/backup/restore/start")
async def api_start_backup_restore(device_id: str, payload: BackupRestorePayload):
    devices = await discover_ios_devices()
    if not any(d.id == device_id for d in devices):
        raise HTTPException(status_code=404, detail="Nie wykryto urządzenia na USB.")
    try:
        bdir = resolve_backup_dir(payload.backup_id)
    except BackupExplorerError as exc:
        raise HTTPException(status_code=404, detail=str(exc))

    status = restore_manager.start_restore(
        udid=device_id,
        backup_id=payload.backup_id,
        backup_dir=bdir,
        password=payload.password,
        reboot=payload.reboot,
        restore_settings=payload.restore_settings,
        restore_system=payload.restore_system,
        skip_apps=payload.skip_apps,
        multi_device=len(devices) > 1,
    )
    return {"restore": status}


@app.post("/api/devices/{device_id}/backup/restore/cancel")
async def api_cancel_backup_restore(device_id: str):
    return {"restore": restore_manager.cancel_restore(device_id)}


@app.get("/api/devices/{device_id}/app-files/apps")
async def api_list_app_files_apps(device_id: str, include_all: bool = False):
    try:
        apps = await list_file_sharing_apps(device_id, include_all=include_all)
        return {"apps": apps}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Nie udało się pobrać listy aplikacji: {exc}")


@app.get("/api/devices/{device_id}/app-files/{bundle_id}/list")
async def api_list_app_files_dir(device_id: str, bundle_id: str, path: str = "/Documents"):
    try:
        return await list_app_files(device_id, bundle_id, remote_path=path)
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Nie można otworzyć katalogu aplikacji ({bundle_id}): {exc}",
        )


@app.post("/api/devices/{device_id}/app-files/{bundle_id}/download")
async def api_download_app_file(
    device_id: str,
    bundle_id: str,
    payload: AppFileDownloadPayload,
):
    try:
        return await download_app_file(
            device_id,
            bundle_id,
            remote_path=payload.remote_path,
            app_name=payload.app_name,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Błąd pobierania pliku z aplikacji: {exc}")


@app.post("/api/devices/{device_id}/app-files/open")
async def api_open_app_files_root(device_id: str):
    del device_id
    opened = await asyncio.to_thread(open_directory, str(APP_FILES_DIR))
    return {"ok": True, "folder": opened}




# ===========================================================================
# FAZA 3A: Nagrywanie ekranu MP4, Szybkie akcje iOS, Wysylanie plikow (PC->iPhone)
# ===========================================================================

class QuickActionPayload(BaseModel):
    action_id: str


@app.post("/api/devices/{device_id}/recording/start")
async def api_start_recording(device_id: str):
    driver = active_drivers.get(device_id)
    if not driver or not isinstance(driver, IOSDeviceDriver) or driver.info.state != "ready":
        raise HTTPException(
            status_code=400,
            detail="Nagrywanie wymaga aktywnego podglądu ekranu (WDA).",
        )
    status = recording_manager.start_recording(
        udid=device_id,
        device_name=driver.info.name,
        mjpeg_port=driver.mjpeg_port,
    )
    return {"recording": status}


@app.post("/api/devices/{device_id}/recording/stop")
async def api_stop_recording(device_id: str):
    status = await asyncio.to_thread(recording_manager.stop_recording, device_id)
    return {"recording": status}


@app.post("/api/devices/{device_id}/recording/open")
async def api_open_recordings_folder(device_id: str):
    del device_id
    opened = await asyncio.to_thread(open_directory, settings_store.get().files.recordings_dir)
    return {"ok": True, "folder": opened}


@app.get("/api/devices/{device_id}/quick-actions")
async def api_list_quick_actions(device_id: str):
    del device_id
    return {
        "actions": [
            {"id": a["id"], "label": a["label"], "category": a["category"]}
            for a in QUICK_ACTIONS
        ]
    }


@app.post("/api/devices/{device_id}/quick-actions")
async def api_run_quick_action(device_id: str, payload: QuickActionPayload):
    driver = active_drivers.get(device_id)
    if not driver or not isinstance(driver, IOSDeviceDriver) or driver.info.state != "ready":
        raise HTTPException(status_code=400, detail="Urządzenie nie ma aktywnej sesji WDA.")
    try:
        return await execute_ios_quick_action(driver, payload.action_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Nie udało się wykonać akcji: {exc}")


@app.post("/api/devices/{device_id}/app-files/{bundle_id}/upload")
async def api_upload_app_file(
    device_id: str,
    bundle_id: str,
    file: UploadFile = File(...),
    remote_dir: str = Form("/Documents"),
):
    tmp_path: pathlib.Path | None = None
    try:
        with tempfile.NamedTemporaryFile(prefix="omni_up_", delete=False) as tmp:
            tmp_path = pathlib.Path(tmp.name)
            while True:
                chunk = await file.read(512 * 1024)
                if not chunk:
                    break
                tmp.write(chunk)
        return await upload_app_file(
            udid=device_id,
            bundle_id=bundle_id,
            local_file=tmp_path,
            remote_dir=remote_dir,
            filename=file.filename or "plik",
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Błąd wysyłania pliku na iPhone: {exc}")
    finally:
        await file.close()
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)




# ===========================================================================
# FAZA 3B: Obsługa Androida (scrcpy + szybki eksport /DCIM, /Download, komunikatory)
# ===========================================================================

class ScrcpyStartPayload(BaseModel):
    max_size: int = 1280
    max_fps: int = 60
    bit_rate_mbps: int = 8
    stay_awake: bool = True
    turn_screen_off: bool = False
    no_audio: bool = False


class AndroidExportPayload(BaseModel):
    scope: AndroidExportScope = "dcim"
    skip_existing: bool = True
    organize_by_date: bool = True


@app.post("/api/devices/{device_id}/android/scrcpy/start")
async def api_start_scrcpy(
    device_id: str,
    payload: ScrcpyStartPayload | None = Body(default=None),
):
    opts = payload or ScrcpyStartPayload()
    adev = await _find_android_device(device_id)
    if adev is None:
        raise HTTPException(status_code=404, detail="Nie wykryto urządzenia Android w ADB.")
    if adev.state == "untrusted":
        raise HTTPException(
            status_code=400,
            detail="Zatwierdź komunikat „Zezwól na debugowanie USB” na ekranie telefonu.",
        )
    status = scrcpy_manager.start(
        serial=device_id,
        device_name=adev.name,
        max_size=opts.max_size,
        max_fps=opts.max_fps,
        bit_rate_mbps=opts.bit_rate_mbps,
        stay_awake=opts.stay_awake,
        turn_screen_off=opts.turn_screen_off,
        no_audio=opts.no_audio,
    )
    return {"scrcpy": status}


@app.post("/api/devices/{device_id}/android/scrcpy/stop")
async def api_stop_scrcpy(device_id: str):
    return {"scrcpy": scrcpy_manager.stop(device_id)}


@app.post("/api/devices/{device_id}/android/export/start")
async def api_start_android_export(
    device_id: str,
    payload: AndroidExportPayload | None = Body(default=None),
):
    opts = payload or AndroidExportPayload()
    adev = await _find_android_device(device_id)
    if adev is None:
        raise HTTPException(status_code=404, detail="Nie wykryto urządzenia Android w ADB.")
    if adev.state == "untrusted":
        raise HTTPException(
            status_code=400,
            detail="Zatwierdź komunikat „Zezwól na debugowanie USB” na ekranie telefonu.",
        )
    status = android_export_manager.start_export(
        serial=device_id,
        scope=opts.scope,
        skip_existing=opts.skip_existing,
        organize_by_date=opts.organize_by_date,
    )
    return {"android_export": status}


@app.post("/api/devices/{device_id}/android/export/cancel")
async def api_cancel_android_export(device_id: str):
    return {"android_export": android_export_manager.cancel_export(device_id)}


@app.post("/api/devices/{device_id}/android/export/open")
async def api_open_android_export_folder(device_id: str):
    opened = await asyncio.to_thread(android_export_manager.open_folder, device_id)
    return {"ok": True, "folder": opened}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=BOOT_ENGINE_PORT, reload=False)
