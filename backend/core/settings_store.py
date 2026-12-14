import json
import os
import pathlib
import threading
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from core.runtime_paths import get_config_path, get_data_dir

ROOT_DIR = get_data_dir()
CONFIG_PATH = get_config_path()
DEFAULT_BACKUPS_DIR = str(ROOT_DIR / "backups")
DEFAULT_SCREENSHOTS_DIR = str(ROOT_DIR / "screenshots")
DEFAULT_PHOTOS_DIR = str(ROOT_DIR / "photos")
DEFAULT_RECORDINGS_DIR = str(ROOT_DIR / "recordings")

DEFAULT_SHORTCUTS: dict[str, str] = {
    "back": "Alt+ArrowLeft",
    "app_switcher": "Alt+ArrowUp",
    "lock": "Ctrl+L",
    "unlock": "Ctrl+U",
    "volume_up": "Ctrl+ArrowUp",
    "volume_down": "Ctrl+ArrowDown",
    "screenshot": "Ctrl+S",
    "toggle_typing": "Ctrl+K",
    "paste": "Ctrl+V",
}


class GeneralSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    always_on_top: bool = False
    auto_connect_usb: bool = True
    display_mode: Literal["real_1_1", "fit_window"] = "real_1_1"
    monitor_scale: float = Field(default=1.0, ge=0.75, le=1.35)
    show_touch_ripple: bool = True
    show_hud: bool = True
    show_device_frame: bool = True
    sidebar_default_open: bool = True
    ui_scale: float = Field(default=1.1, ge=0.9, le=1.4)
    language: Literal["pl", "en"] = "pl"


class StreamConfig(BaseModel):
    model_config = ConfigDict(extra="ignore")

    remember_last_stream: bool = True
    default_fps: int = Field(default=45, ge=15, le=60)
    default_scale: int = Field(default=50, ge=25, le=100)
    default_quality: int = Field(default=30, ge=15, le=80)
    preferred_tunnel: Literal["auto", "iproxy", "python"] = "auto"


class ControlsSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    direct_typing_on_start: bool = True
    invert_scroll: bool = False
    scroll_distance_pct: int = Field(default=34, ge=15, le=60)
    scroll_duration_ms: int = Field(default=210, ge=100, le=450)
    esc_behavior: Literal["home", "back", "close_only"] = "home"
    shortcuts: dict[str, str] = Field(default_factory=lambda: dict(DEFAULT_SHORTCUTS))

    @field_validator("shortcuts", mode="before")
    @classmethod
    def _merge_shortcuts(cls, value: Any) -> dict[str, str]:
        merged = dict(DEFAULT_SHORTCUTS)
        if isinstance(value, dict):
            for key, combo in value.items():
                if key in DEFAULT_SHORTCUTS and isinstance(combo, str) and combo.strip():
                    merged[key] = combo.strip()
        return merged


class FilesSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    backups_dir: str = DEFAULT_BACKUPS_DIR
    screenshots_dir: str = DEFAULT_SCREENSHOTS_DIR
    photos_dir: str = DEFAULT_PHOTOS_DIR
    recordings_dir: str = DEFAULT_RECORDINGS_DIR
    screenshot_save_to_disk: bool = True
    screenshot_copy_clipboard: bool = True

    @field_validator("backups_dir", mode="before")
    @classmethod
    def _validate_backups_dir(cls, value: Any) -> str:
        s = str(value).strip() if value is not None else ""
        return s or DEFAULT_BACKUPS_DIR

    @field_validator("screenshots_dir", mode="before")
    @classmethod
    def _validate_screenshots_dir(cls, value: Any) -> str:
        s = str(value).strip() if value is not None else ""
        return s or DEFAULT_SCREENSHOTS_DIR

    @field_validator("photos_dir", mode="before")
    @classmethod
    def _validate_photos_dir(cls, value: Any) -> str:
        s = str(value).strip() if value is not None else ""
        return s or DEFAULT_PHOTOS_DIR

    @field_validator("recordings_dir", mode="before")
    @classmethod
    def _validate_recordings_dir(cls, value: Any) -> str:
        s = str(value).strip() if value is not None else ""
        return s or DEFAULT_RECORDINGS_DIR


class IOSEngineSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    wda_bundle_id: str = ""
    engine_port: int = Field(default=17420, ge=1024, le=65535)
    wda_base_port: int = Field(default=8100, ge=1024, le=65535)
    mjpeg_base_port: int = Field(default=9100, ge=1024, le=65535)

    @field_validator("wda_bundle_id", mode="before")
    @classmethod
    def _clean_bundle_id(cls, value: Any) -> str:
        return str(value).strip() if value is not None else ""


class AppSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    general: GeneralSettings = Field(default_factory=GeneralSettings)
    stream: StreamConfig = Field(default_factory=StreamConfig)
    controls: ControlsSettings = Field(default_factory=ControlsSettings)
    files: FilesSettings = Field(default_factory=FilesSettings)
    ios_engine: IOSEngineSettings = Field(default_factory=IOSEngineSettings)


def _deep_merge(base: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    out = dict(base)
    for key, val in patch.items():
        if isinstance(val, dict) and isinstance(out.get(key), dict):
            out[key] = _deep_merge(out[key], val)
        else:
            out[key] = val
    return out


class SettingsStore:
    r"""Wątkowo bezpieczny magazyn ustawień zapisywany atomowo w F:\omnicontrol\config.json."""

    def __init__(self, path: pathlib.Path = CONFIG_PATH) -> None:
        self._path = path
        self._lock = threading.RLock()
        self._settings = self._load_from_disk()

    def _load_from_disk(self) -> AppSettings:
        defaults = AppSettings().model_dump()
        if not self._path.is_file():
            settings = AppSettings()
            self._write_atomic(settings)
            return settings
        try:
            raw = json.loads(self._path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                merged = _deep_merge(defaults, raw)
                return AppSettings.model_validate(merged)
        except Exception as exc:
            print(f"[OmniControl] Błąd odczytu config.json, użyto domyślnych ustawień: {exc}")
        return AppSettings()

    def _write_atomic(self, settings: AppSettings) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = self._path.with_suffix(".json.tmp")
        tmp_path.write_text(
            json.dumps(settings.model_dump(), indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
        os.replace(tmp_path, self._path)

    def get(self) -> AppSettings:
        with self._lock:
            return self._settings

    def get_dict(self) -> dict[str, Any]:
        with self._lock:
            return self._settings.model_dump()

    def update(self, patch: dict[str, Any]) -> AppSettings:
        with self._lock:
            merged = _deep_merge(self._settings.model_dump(), patch)
            validated = AppSettings.model_validate(merged)
            self._write_atomic(validated)
            self._settings = validated
            return validated

    def reset(self) -> AppSettings:
        with self._lock:
            fresh = AppSettings()
            self._write_atomic(fresh)
            self._settings = fresh
            return fresh


settings_store = SettingsStore()
