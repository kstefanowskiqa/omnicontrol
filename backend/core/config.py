from dataclasses import asdict, dataclass, field
import json
import os
import pathlib
import threading
from typing import Any, Literal

ROOT_DIR = pathlib.Path(__file__).resolve().parents[2]
CONFIG_PATH = ROOT_DIR / "config.json"

DEFAULT_SHORTCUTS: dict[str, str] = {
    "back": "Alt+ArrowLeft",
    "appSwitcher": "Alt+ArrowUp",
    "lock": "Ctrl+L",
    "unlock": "Ctrl+U",
    "volumeUp": "Ctrl+ArrowUp",
    "volumeDown": "Ctrl+ArrowDown",
    "screenshot": "Ctrl+S",
    "toggleTyping": "Ctrl+K",
    "settings": "Ctrl+,",
}


@dataclass
class AppSettings:
    # 1. Ogólne i okno
    always_on_top: bool = False
    auto_connect_usb: bool = True
    display_mode: Literal["real_size", "fit_window"] = "real_size"
    monitor_scale: float = 1.0
    show_touch_ripple: bool = True
    show_hud: bool = True
    show_device_frame: bool = True
    sidebar_default_open: bool = True

    # 2. Obraz i wydajność
    remember_stream_settings: bool = True
    default_fps: int = 45
    default_scale: int = 50
    default_quality: int = 30
    preferred_tunnel: Literal["auto", "iproxy", "python"] = "auto"

    # 3. Sterowanie i klawiatura
    direct_typing_default: bool = True
    wheel_invert: bool = False
    wheel_step: Literal["small", "medium", "large"] = "medium"
    esc_behavior: Literal["home", "back", "close_only"] = "home"
    shortcuts: dict[str, str] = field(default_factory=lambda: dict(DEFAULT_SHORTCUTS))

    # 4. Pliki, zrzuty ekranu i kopie zapasowe
    backups_dir: str = str(ROOT_DIR / "backups")
    screenshots_dir: str = str(ROOT_DIR / "screenshots")
    screenshot_copy_clipboard: bool = True

    # 5. Silnik iOS i diagnostyka
    wda_bundle_id: str = ""
    api_port: int = 17420
    wda_base_port: int = 8100
    mjpeg_base_port: int = 9100

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["shortcuts"] = dict(self.shortcuts)
        return data


def _clamp_int(val: Any, lo: int, hi: int, fallback: int) -> int:
    try:
        return max(lo, min(hi, int(val)))
    except (TypeError, ValueError):
        return fallback


def _clamp_float(val: Any, lo: float, hi: float, fallback: float) -> float:
    try:
        return round(max(lo, min(hi, float(val))), 3)
    except (TypeError, ValueError):
        return fallback


def _sanitize_settings(raw: dict[str, Any] | None) -> AppSettings:
    defaults = AppSettings()
    if not isinstance(raw, dict):
        return defaults

    display_mode = raw.get("display_mode")
    if display_mode not in ("real_size", "fit_window"):
        display_mode = defaults.display_mode

    preferred_tunnel = raw.get("preferred_tunnel")
    if preferred_tunnel not in ("auto", "iproxy", "python"):
        preferred_tunnel = defaults.preferred_tunnel

    wheel_step = raw.get("wheel_step")
    if wheel_step not in ("small", "medium", "large"):
        wheel_step = defaults.wheel_step

    esc_behavior = raw.get("esc_behavior")
    if esc_behavior not in ("home", "back", "close_only"):
        esc_behavior = defaults.esc_behavior

    shortcuts = dict(DEFAULT_SHORTCUTS)
    raw_sc = raw.get("shortcuts")
    if isinstance(raw_sc, dict):
        for k in DEFAULT_SHORTCUTS:
            v = raw_sc.get(k)
            if isinstance(v, str) and v.strip():
                shortcuts[k] = v.strip()

    backups_dir = str(raw.get("backups_dir") or "").strip() or defaults.backups_dir
    screenshots_dir = str(raw.get("screenshots_dir") or "").strip() or defaults.screenshots_dir
    wda_bundle_id = str(raw.get("wda_bundle_id") or "").strip()

    return AppSettings(
        always_on_top=bool(raw.get("always_on_top", defaults.always_on_top)),
        auto_connect_usb=bool(raw.get("auto_connect_usb", defaults.auto_connect_usb)),
        display_mode=display_mode,
        monitor_scale=_clamp_float(raw.get("monitor_scale"), 0.75, 1.35, defaults.monitor_scale),
        show_touch_ripple=bool(raw.get("show_touch_ripple", defaults.show_touch_ripple)),
        show_hud=bool(raw.get("show_hud", defaults.show_hud)),
        show_device_frame=bool(raw.get("show_device_frame", defaults.show_device_frame)),
        sidebar_default_open=bool(raw.get("sidebar_default_open", defaults.sidebar_default_open)),
        remember_stream_settings=bool(raw.get("remember_stream_settings", defaults.remember_stream_settings)),
        default_fps=_clamp_int(raw.get("default_fps"), 15, 60, defaults.default_fps),
        default_scale=_clamp_int(raw.get("default_scale"), 25, 100, defaults.default_scale),
        default_quality=_clamp_int(raw.get("default_quality"), 15, 80, defaults.default_quality),
        preferred_tunnel=preferred_tunnel,
        direct_typing_default=bool(raw.get("direct_typing_default", defaults.direct_typing_default)),
        wheel_invert=bool(raw.get("wheel_invert", defaults.wheel_invert)),
        wheel_step=wheel_step,
        esc_behavior=esc_behavior,
        shortcuts=shortcuts,
        backups_dir=backups_dir,
        screenshots_dir=screenshots_dir,
        screenshot_copy_clipboard=bool(raw.get("screenshot_copy_clipboard", defaults.screenshot_copy_clipboard)),
        wda_bundle_id=wda_bundle_id,
        api_port=defaults.api_port,
        wda_base_port=_clamp_int(raw.get("wda_base_port"), 1024, 65000, defaults.wda_base_port),
        mjpeg_base_port=_clamp_int(raw.get("mjpeg_base_port"), 1024, 65000, defaults.mjpeg_base_port),
    )


class SettingsManager:
    """Wątkowo bezpieczny menedżer konfiguracji zapisywany do config.json."""

    def __init__(self, path: pathlib.Path = CONFIG_PATH) -> None:
        self._path = path
        self._lock = threading.Lock()
        self._settings = self._load_from_disk()

    def _load_from_disk(self) -> AppSettings:
        if not self._path.is_file():
            return AppSettings()
        try:
            raw = json.loads(self._path.read_text(encoding="utf-8"))
            return _sanitize_settings(raw)
        except Exception:
            return AppSettings()

    def _save_to_disk(self, settings: AppSettings) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._path.with_suffix(".json.tmp")
        tmp.write_text(
            json.dumps(settings.to_dict(), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        os.replace(tmp, self._path)

    def get(self) -> AppSettings:
        with self._lock:
            return _sanitize_settings(self._settings.to_dict())

    def update(self, patch: dict[str, Any]) -> AppSettings:
        with self._lock:
            merged = self._settings.to_dict()
            for key, value in patch.items():
                if key == "api_port":
                    continue
                if key == "shortcuts" and isinstance(value, dict):
                    sc = dict(merged.get("shortcuts", DEFAULT_SHORTCUTS))
                    sc.update(value)
                    merged["shortcuts"] = sc
                elif key in merged and value is not None:
                    merged[key] = value
            self._settings = _sanitize_settings(merged)
            self._save_to_disk(self._settings)
            return _sanitize_settings(self._settings.to_dict())

    def reset(self) -> AppSettings:
        with self._lock:
            self._settings = AppSettings()
            self._save_to_disk(self._settings)
            return _sanitize_settings(self._settings.to_dict())


settings_manager = SettingsManager()