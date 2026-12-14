import asyncio
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime
import inspect
import os
import pathlib
import re
import subprocess
import sys
import threading
import time
from typing import Any, Literal

import httpx

from core.photo_processor import (
    build_photo_target_rel,
    convert_heic_to_jpg,
    heic_converter_available,
)
from core.settings_store import settings_store

from core.runtime_paths import (
    get_data_dir,
    get_logs_dir,
    get_work_dir,
    pymobile_cmd,
    tunneld_watchdog_launch_spec,
)

ROOT_DIR = get_data_dir()
BACKEND_DIR = get_work_dir()

ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
PCT_RE = re.compile(r"(\d{1,3}(?:\.\d+)?)\s*%")
ALLOWED_LOGS = {"backend_out.log", "backend_err.log"}

PHOTO_EXTS = {
    ".jpg",
    ".jpeg",
    ".heic",
    ".heif",
    ".png",
    ".gif",
    ".webp",
    ".dng",
    ".raw",
    ".tif",
    ".tiff",
    ".bmp",
}
VIDEO_EXTS = {".mov", ".mp4", ".m4v", ".3gp", ".avi", ".mkv"}


async def _maybe_await(value: Any) -> Any:
    if inspect.isawaitable(value):
        return await value
    return value


def _extract_mtime(val: Any) -> float | None:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.timestamp()
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    if num <= 0:
        return None
    if num > 1e14:
        return num / 1e9
    if num > 1e11:
        return num / 1e3
    return num


def _kill_process_tree(proc: subprocess.Popen | None) -> None:
    """Zamyka proces wraz z całym drzewem procesów potomnych (ważne dla .venv na Windows)."""
    if not proc or proc.poll() is not None:
        return
    if os.name == "nt":
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=creationflags,
                timeout=5,
                check=False,
            )
            return
        except Exception:
            pass
    try:
        proc.terminate()
    except Exception:
        pass


def _parse_ios_major(os_version: str) -> int:
    m = re.search(r"(\d+)", os_version or "")
    return int(m.group(1)) if m else 17


async def is_tunneld_running() -> bool:
    """Sprawdza, czy serwer pymobiledevice3 remote tunneld odpowiada na porcie 49151."""
    try:
        async with httpx.AsyncClient(timeout=0.8) as client:
            resp = await client.get("http://127.0.0.1:49151/")
            return resp.status_code == 200
    except Exception:
        return False


def launch_tunneld_elevated() -> None:
    """Uruchamia tunneld przez watchdog (Admin), który zamknie okno po wyjściu z OmniControl."""
    file_path, arg_list, work_dir = tunneld_watchdog_launch_spec(os.getpid())
    ps_cmd = (
        f"Start-Process -FilePath '{file_path}' "
        f"-ArgumentList '{arg_list}' "
        f"-WorkingDirectory '{work_dir}' "
        f"-WindowStyle Minimized -Verb RunAs"
    )
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    subprocess.Popen(
        ["powershell", "-NoProfile", "-Command", ps_cmd],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=creationflags,
    )


def open_directory(path_str: str) -> str:
    """Tworzy folder (jeśli nie istnieje) i otwiera go w Eksploratorze Windows."""
    folder = pathlib.Path(path_str)
    folder.mkdir(parents=True, exist_ok=True)
    if hasattr(os, "startfile"):
        os.startfile(str(folder))
    return str(folder)


def read_tail_log(filename: str, max_lines: int = 80) -> list[str]:
    """Bezpiecznie odczytuje końcówkę logu backendu."""
    if filename not in ALLOWED_LOGS:
        return []
    path = get_logs_dir() / filename
    if not path.is_file():
        return []
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        return [ANSI_RE.sub("", ln) for ln in lines[-max(1, min(max_lines, 300)):]]
    except Exception:
        return []


def copy_png_to_clipboard(png_path: pathlib.Path) -> bool:
    """Kopiuje plik obrazu PNG do systemowego schowka Windows (wymaga trybu STA)."""
    if os.name != "nt" or not png_path.is_file():
        return False
    env = os.environ.copy()
    env["OMNI_IMG_PATH"] = str(png_path)
    ps_cmd = (
        "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; "
        "$img = [System.Drawing.Image]::FromFile($env:OMNI_IMG_PATH); "
        "try { [System.Windows.Forms.Clipboard]::SetImage($img) } "
        "finally { $img.Dispose() }"
    )
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_cmd],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=10,
            creationflags=creationflags,
            check=False,
        )
        return proc.returncode == 0
    except Exception:
        return False


def browse_folder_dialog(initial_dir: str = "") -> str | None:
    """Otwiera natywne okno wyboru folderu Windows nad aplikacją."""
    if os.name != "nt":
        return None
    env = os.environ.copy()
    env["OMNI_INIT_DIR"] = initial_dir or ""
    ps_cmd = (
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$form = New-Object System.Windows.Forms.Form; "
        "$form.TopMost = $true; $form.StartPosition = 'CenterScreen'; "
        "$dlg = New-Object System.Windows.Forms.FolderBrowserDialog; "
        "$dlg.UseDescriptionForTitle = $true; "
        "$dlg.Description = 'Wybierz folder docelowy OmniControl'; "
        "if ($env:OMNI_INIT_DIR -and (Test-Path $env:OMNI_INIT_DIR)) { $dlg.SelectedPath = $env:OMNI_INIT_DIR }; "
        "try { if ($dlg.ShowDialog($form) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath } } "
        "finally { $dlg.Dispose(); $form.Dispose() }"
    )
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_cmd],
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            creationflags=creationflags,
            check=False,
        )
        selected = (proc.stdout or "").strip()
        return selected or None
    except Exception:
        return None


def _run_pymobile(args: list[str], timeout: int = 35) -> tuple[int, str]:
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.run(
        pymobile_cmd(*args),
        cwd=str(BACKEND_DIR),
        capture_output=True,
        text=True,
        timeout=timeout,
        creationflags=creationflags,
    )
    out = ANSI_RE.sub("", f"{proc.stdout or ''}\n{proc.stderr or ''}").strip()
    return proc.returncode, out


def find_wda_bundle_id(udid: str, multi_device: bool = False) -> str | None:
    """Odszukuje pełny CFBundleIdentifier zainstalowanego WebDriverAgentRunner."""
    args = ["apps", "list"]
    if multi_device:
        args.extend(["--udid", udid])
    code, out = _run_pymobile(args, timeout=20)
    if code != 0 and multi_device:
        _, out = _run_pymobile(["apps", "list"], timeout=20)

    m = re.search(r'"CFBundleIdentifier"\s*:\s*"([^"]*WebDriverAgentRunner[^"]*)"', out)
    if m:
        return m.group(1)

    m2 = re.search(r'"([A-Za-z0-9_.-]*WebDriverAgentRunner\.xctrunner[^"]*)"\s*:\s*\{', out)
    if m2:
        return m2.group(1)

    return None


def mount_developer_image(udid: str, multi_device: bool = False) -> tuple[bool, str]:
    """Montuje Developer Disk Image na iPhone."""
    args = ["mounter", "auto-mount"]
    if multi_device:
        args.extend(["--udid", udid])
    code, out = _run_pymobile(args, timeout=45)
    if code != 0 and multi_device:
        code, out = _run_pymobile(["mounter", "auto-mount"], timeout=45)

    low = out.lower()
    if code == 0 or "already mounted" in low or "successfully mounted" in low:
        return True, "Obraz deweloperski gotowy"
    last_line = [ln.strip() for ln in out.splitlines() if ln.strip()][-1:] or ["Błąd montowania obrazu"]
    return False, last_line[0]


@dataclass
class WdaJob:
    status: Literal["idle", "mounting", "starting", "running", "error"] = "idle"
    bundle_id: str | None = None
    message: str = ""
    logs: deque[str] = field(default_factory=lambda: deque(maxlen=25))
    proc: subprocess.Popen | None = None


class WdaProcessManager:
    """Zarządza uruchomionymi w tle procesami WebDriverAgent (xcuitest)."""

    def __init__(self) -> None:
        self._jobs: dict[str, WdaJob] = {}

    def _get(self, udid: str) -> WdaJob:
        if udid not in self._jobs:
            self._jobs[udid] = WdaJob()
        return self._jobs[udid]

    def _stream_reader(self, udid: str, proc: subprocess.Popen) -> None:
        job = self._get(udid)
        try:
            assert proc.stdout is not None
            for raw_line in iter(proc.stdout.readline, ""):
                line = ANSI_RE.sub("", raw_line).strip()
                if not line:
                    continue
                job.logs.append(line)
                if "serverurlhere" in line.lower() or "listening on" in line.lower():
                    job.status = "running"
                    job.message = "WebDriverAgent aktywny"
        finally:
            code = proc.poll()
            if job.proc is proc:
                if code not in (None, 0) and job.status != "idle":
                    job.status = "error"
                    job.message = job.logs[-1] if job.logs else f"WDA zakończył działanie (kod {code})"
                elif job.status == "running":
                    job.status = "idle"
                    job.message = "WebDriverAgent zatrzymany"

    def _spawn_xcuitest(
        self, udid: str, bundle_id: str, ios_major: int, multi_device: bool
    ) -> subprocess.Popen:
        cmd = pymobile_cmd("developer", "dvt", "xcuitest", bundle_id)
        if ios_major >= 17:
            cmd.extend(["--tunnel", udid if multi_device else ""])
        elif multi_device:
            cmd.extend(["--udid", udid])

        env = os.environ.copy()
        env["PYTHONUNBUFFERED"] = "1"
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        proc = subprocess.Popen(
            cmd,
            cwd=str(BACKEND_DIR),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=env,
            creationflags=creationflags,
        )
        threading.Thread(target=self._stream_reader, args=(udid, proc), daemon=True).start()
        return proc

    def get_status(self, udid: str) -> dict:
        job = self._get(udid)
        alive = job.proc is not None and job.proc.poll() is None
        if not alive and job.status in ("starting", "running"):
            job.status = "error" if (job.proc and job.proc.returncode not in (None, 0)) else "idle"
        return {
            "status": job.status,
            "running": alive,
            "bundle_id": job.bundle_id or (settings_store.get().ios_engine.wda_bundle_id or None),
            "message": job.message,
            "logs": list(job.logs)[-6:],
        }

    def stop_wda(self, udid: str) -> None:
        job = self._get(udid)
        job.status = "idle"
        job.message = "Zatrzymano WebDriverAgent"
        _kill_process_tree(job.proc)
        job.proc = None

    async def detect_and_save_bundle_id(self, udid: str, multi_device: bool = False) -> str | None:
        bundle_id = await asyncio.to_thread(find_wda_bundle_id, udid, multi_device)
        if bundle_id:
            settings_store.update({"ios_engine": {"wda_bundle_id": bundle_id}})
            self._get(udid).bundle_id = bundle_id
        return bundle_id

    async def start_wda(
        self,
        udid: str,
        os_version: str,
        multi_device: bool = False,
        force_redetect: bool = False,
    ) -> dict:
        job = self._get(udid)
        if job.proc and job.proc.poll() is None:
            job.status = "running"
            return self.get_status(udid)

        job.logs.clear()
        ios_major = _parse_ios_major(os_version)

        if ios_major >= 17 and not await is_tunneld_running():
            job.status = "error"
            job.message = "Najpierw uruchom tunel USB (Admin) — wymagany od iOS 17."
            return self.get_status(udid)

        job.status = "mounting"
        job.message = "Montowanie obrazu deweloperskiego..."
        ok_mount, mount_msg = await asyncio.to_thread(mount_developer_image, udid, multi_device)
        if not ok_mount:
            job.logs.append(mount_msg)

        cached_bid = settings_store.get().ios_engine.wda_bundle_id.strip()
        used_cache = False
        if cached_bid and not force_redetect:
            bundle_id = cached_bid
            used_cache = True
            job.logs.append(f"Użyto zapamiętanego Bundle ID: {bundle_id}")
        else:
            job.message = "Wykrywanie WebDriverAgent na iPhone..."
            bundle_id = await self.detect_and_save_bundle_id(udid, multi_device)

        if not bundle_id:
            job.status = "error"
            job.message = "Nie znaleziono WebDriverAgent na telefonie. Wgraj go najpierw przez Sideloadly."
            return self.get_status(udid)

        for attempt in range(2):
            job.bundle_id = bundle_id
            job.status = "starting"
            job.message = f"Uruchamianie {bundle_id}..."
            proc = self._spawn_xcuitest(udid, bundle_id, ios_major, multi_device)
            job.proc = proc

            for _ in range(18):
                await asyncio.sleep(0.5)
                if proc.poll() is not None:
                    break
                if job.status == "running":
                    return self.get_status(udid)

            if proc.poll() is None:
                job.status = "running"
                job.message = "WebDriverAgent uruchomiony"
                return self.get_status(udid)

            combined_logs = "\n".join(job.logs).lower()
            if used_cache and attempt == 0 and "not installed" in combined_logs:
                used_cache = False
                job.logs.append("Zapamiętane Bundle ID nieaktualne — ponowne wyszukiwanie...")
                bundle_id = await self.detect_and_save_bundle_id(udid, multi_device)
                if bundle_id:
                    continue

            job.status = "error"
            job.message = job.logs[-1] if job.logs else f"WDA przerwał start (kod {proc.returncode})"
            return self.get_status(udid)

        return self.get_status(udid)

    def shutdown_all(self) -> None:
        for udid in list(self._jobs.keys()):
            self.stop_wda(udid)


@dataclass
class BackupJob:
    status: Literal["idle", "running", "completed", "error", "cancelled"] = "idle"
    progress: float | None = None
    folder: str = ""
    size_mb: float = 0.0
    message: str = ""
    logs: deque[str] = field(default_factory=lambda: deque(maxlen=15))
    started_at: float | None = None
    finished_at: float | None = None
    last_size_check: float = 0.0
    proc: subprocess.Popen | None = None


def _dir_size_mb(path: pathlib.Path) -> float:
    if not path.exists():
        return 0.0
    total = 0
    for root, _, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return round(total / (1024 * 1024), 1)


class BackupProcessManager:
    """Zarządza lokalnymi kopiami zapasowymi iPhone'a (pymobiledevice3 backup2)."""

    def __init__(self) -> None:
        self._jobs: dict[str, BackupJob] = {}
        self._backups_root().mkdir(parents=True, exist_ok=True)

    def _backups_root(self) -> pathlib.Path:
        return pathlib.Path(settings_store.get().files.backups_dir)

    def _folder_for(self, udid: str) -> pathlib.Path:
        safe = re.sub(r"[^A-Za-z0-9_-]+", "_", udid)
        return self._backups_root() / safe

    def _get(self, udid: str) -> BackupJob:
        target_folder = str(self._folder_for(udid))
        if udid not in self._jobs:
            self._jobs[udid] = BackupJob(folder=target_folder)
        else:
            job = self._jobs[udid]
            if job.status != "running" and job.folder != target_folder:
                job.folder = target_folder
                job.last_size_check = 0.0
        return self._jobs[udid]

    def get_total_backups_size_mb(self) -> float:
        return _dir_size_mb(self._backups_root())

    def _reader(self, udid: str, proc: subprocess.Popen) -> None:
        job = self._get(udid)
        buf = ""
        try:
            assert proc.stdout is not None
            fd = proc.stdout.fileno()
            while True:
                raw_bytes = os.read(fd, 1024)
                if not raw_bytes:
                    break
                buf += raw_bytes.decode("utf-8", errors="replace")
                parts = re.split(r"[\r\n]+", buf)
                buf = parts.pop()
                for raw in parts:
                    line = ANSI_RE.sub("", raw).strip()
                    if not line:
                        continue
                    job.logs.append(line)
                    m = PCT_RE.search(line)
                    if m:
                        try:
                            val = float(m.group(1))
                            if 0.0 <= val <= 100.0:
                                job.progress = round(val, 1)
                        except ValueError:
                            pass
                    low = line.lower()
                    if "error" in low or "password" in low or "passcode" in low or "locked" in low:
                        job.message = line[:140]
                    elif job.progress is not None and job.progress > 0:
                        job.message = f"Kopiowanie danych ({job.progress:.0f}%)..."
                    elif job.size_mb > 0:
                        job.message = f"Kopiowanie w toku ({job.size_mb:.1f} MB)..."
                    else:
                        job.message = "Tworzenie migawki na iPhone (etap 0% może potrwać kilka minut)..."
        finally:
            code = proc.wait()
            job.finished_at = time.time()
            job.size_mb = _dir_size_mb(pathlib.Path(job.folder))
            job.last_size_check = time.time()
            if job.status == "cancelled":
                job.message = "Kopia zapasowa została anulowana."
            elif code == 0:
                job.status = "completed"
                job.progress = 100.0
                job.message = f"Kopia zapasowa gotowa ({job.size_mb:.1f} MB)."
            else:
                job.status = "error"
                job.message = job.logs[-1] if job.logs else f"Błąd kopii zapasowej (kod {code})."
            if job.proc is proc:
                job.proc = None

    def get_status(self, udid: str) -> dict:
        job = self._get(udid)
        folder_path = pathlib.Path(job.folder)
        now = time.time()
        if folder_path.exists() and (now - job.last_size_check >= 4.0):
            job.size_mb = _dir_size_mb(folder_path)
            job.last_size_check = now
            if job.status == "running" and (job.progress is None or job.progress == 0.0) and job.size_mb > 0:
                job.message = f"Kopiowanie w toku ({job.size_mb:.1f} MB)..."
        elif not folder_path.exists():
            job.size_mb = 0.0
        return {
            "status": job.status,
            "progress": job.progress,
            "folder": job.folder,
            "size_mb": job.size_mb,
            "message": job.message,
            "logs": list(job.logs)[-5:],
            "started_at": job.started_at,
            "finished_at": job.finished_at,
            "exists": folder_path.exists() and any(folder_path.iterdir()) if folder_path.exists() else False,
        }

    def start_backup(self, udid: str, full: bool = False, multi_device: bool = False) -> dict:
        job = self._get(udid)
        if job.proc and job.proc.poll() is None:
            return self.get_status(udid)

        folder = pathlib.Path(job.folder)
        folder.mkdir(parents=True, exist_ok=True)

        cmd = pymobile_cmd("backup2", "backup")
        if multi_device:
            cmd.extend(["--udid", udid])
        if full:
            cmd.append("--full")
        cmd.append(str(folder))

        env = os.environ.copy()
        env["PYTHONUNBUFFERED"] = "1"
        env["COLUMNS"] = "120"
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        proc = subprocess.Popen(
            cmd,
            cwd=str(BACKEND_DIR),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            bufsize=0,
            env=env,
            creationflags=creationflags,
        )

        job.proc = proc
        job.status = "running"
        job.progress = 0.0
        job.logs.clear()
        job.started_at = time.time()
        job.finished_at = None
        job.last_size_check = 0.0
        job.message = "Łączenie z iPhone (wpisz kod PIN na telefonie, jeśli wyskoczy)..."

        threading.Thread(target=self._reader, args=(udid, proc), daemon=True).start()
        return self.get_status(udid)

    def cancel_backup(self, udid: str) -> dict:
        job = self._get(udid)
        if job.proc and job.proc.poll() is None:
            job.status = "cancelled"
            _kill_process_tree(job.proc)
            job.proc = None
        return self.get_status(udid)

    def open_folder(self, udid: str) -> str:
        return open_directory(self._get(udid).folder)

    def shutdown_all(self) -> None:
        for udid in list(self._jobs.keys()):
            self.cancel_backup(udid)


@dataclass
class PhotosExportJob:
    status: Literal["idle", "scanning", "running", "completed", "error", "cancelled"] = "idle"
    progress: float | None = None
    total_files: int = 0
    copied_files: int = 0
    converted_files: int = 0
    skipped_files: int = 0
    failed_files: int = 0
    total_bytes: int = 0
    copied_bytes: int = 0
    current_file: str = ""
    media_filter: Literal["all", "photos", "videos"] = "all"
    organize_by_date: bool = False
    convert_heic: bool = False
    folder: str = ""
    size_mb: float = 0.0
    message: str = ""
    logs: deque[str] = field(default_factory=lambda: deque(maxlen=15))
    started_at: float | None = None
    finished_at: float | None = None
    last_size_check: float = 0.0
    cancel_event: threading.Event = field(default_factory=threading.Event)
    worker: threading.Thread | None = None


class PhotosExportManager:
    """Szybki eksport zdjęć i filmów z /DCIM po protokole AFC (z opcjonalnym sortowaniem i HEIC -> JPG)."""

    def __init__(self) -> None:
        self._jobs: dict[str, PhotosExportJob] = {}
        self._photos_root().mkdir(parents=True, exist_ok=True)

    def _photos_root(self) -> pathlib.Path:
        return pathlib.Path(settings_store.get().files.photos_dir)

    def _folder_for(self, udid: str) -> pathlib.Path:
        safe = re.sub(r"[^A-Za-z0-9_-]+", "_", udid)
        return self._photos_root() / safe

    def _get(self, udid: str) -> PhotosExportJob:
        target_folder = str(self._folder_for(udid))
        if udid not in self._jobs:
            self._jobs[udid] = PhotosExportJob(folder=target_folder)
        else:
            job = self._jobs[udid]
            active = job.worker is not None and job.worker.is_alive()
            if not active and job.folder != target_folder:
                job.folder = target_folder
                job.last_size_check = 0.0
        return self._jobs[udid]

    def get_total_photos_size_mb(self) -> float:
        return _dir_size_mb(self._photos_root())

    async def _download_file_afc(
        self,
        afc: Any,
        remote_path: str,
        expected_size: int,
        part_path: pathlib.Path,
        job: PhotosExportJob,
        base_bytes: int,
    ) -> int:
        written = 0
        if expected_size == 0:
            part_path.write_bytes(b"")
            return 0

        if hasattr(afc, "fopen") and hasattr(afc, "fread") and hasattr(afc, "fclose"):
            handle = await _maybe_await(afc.fopen(remote_path, mode="r"))
            try:
                with open(part_path, "wb") as f:
                    while written < expected_size:
                        if job.cancel_event.is_set():
                            return written
                        to_read = min(512 * 1024, expected_size - written)
                        chunk = await _maybe_await(afc.fread(handle, to_read))
                        if not chunk:
                            break
                        f.write(chunk)
                        written += len(chunk)
                        job.copied_bytes += len(chunk)
                        if job.total_bytes > 0:
                            done = base_bytes + written
                            job.progress = round(min(99.9, (done / job.total_bytes) * 100.0), 1)
            finally:
                try:
                    await _maybe_await(afc.fclose(handle))
                except Exception:
                    pass
            return written

        data = await _maybe_await(afc.get_file_contents(remote_path))
        if data is None:
            raise RuntimeError("Pusty odczyt pliku z usługi AFC.")
        part_path.write_bytes(data)
        written = len(data)
        job.copied_bytes += written
        if job.total_bytes > 0:
            done = base_bytes + written
            job.progress = round(min(99.9, (done / job.total_bytes) * 100.0), 1)
        return written

    async def _export_async(
        self,
        udid: str,
        media_filter: Literal["all", "photos", "videos"],
        skip_existing: bool,
        organize_by_date: bool,
        convert_heic: bool,
    ) -> None:
        job = self._get(udid)
        dest_root = pathlib.Path(job.folder)
        dest_root.mkdir(parents=True, exist_ok=True)

        lockdown = None
        afc = None
        entered_async = False
        entered_sync = False

        try:
            from pymobiledevice3.lockdown import create_using_usbmux
            from pymobiledevice3.services.afc import AfcService

            job.status = "scanning"
            job.message = "Łączenie z rolką aparatu (AFC)..."
            job.logs.append("Łączenie z usługą Apple File Connection (AFC)...")
            if convert_heic and not heic_converter_available():
                job.logs.append("Uwaga: brak biblioteki pillow-heif — pliki HEIC zostaną zapisane w oryginale.")

            lockdown = await _maybe_await(create_using_usbmux(serial=udid, autopair=False))
            afc = AfcService(lockdown=lockdown)
            if hasattr(afc, "__aenter__"):
                await afc.__aenter__()
                entered_async = True
            elif hasattr(afc, "connect") and callable(getattr(afc, "connect")):
                await _maybe_await(afc.connect())
            elif hasattr(afc, "__enter__"):
                afc.__enter__()
                entered_sync = True

            files_to_copy: list[tuple[str, str, int, float | None]] = []
            dirs_queue: deque[str] = deque(["/DCIM"])

            while dirs_queue:
                if job.cancel_event.is_set():
                    job.status = "cancelled"
                    job.message = "Anulowano podczas skanowania."
                    return

                cur_dir = dirs_queue.popleft()
                try:
                    entries = await _maybe_await(afc.listdir(cur_dir))
                except Exception as exc:
                    job.logs.append(f"Pominięto katalog {cur_dir}: {exc}")
                    continue

                for entry in entries:
                    if not entry or entry.startswith("."):
                        continue
                    remote = f"{cur_dir.rstrip('/')}/{entry}"
                    try:
                        st = await _maybe_await(afc.stat(remote))
                    except Exception:
                        continue

                    if not isinstance(st, dict):
                        continue
                    ifmt = str(st.get("st_ifmt", ""))
                    if ifmt == "S_IFDIR":
                        dirs_queue.append(remote)
                        continue

                    ext = pathlib.PurePosixPath(entry).suffix.lower()
                    if media_filter == "photos" and ext not in PHOTO_EXTS:
                        continue
                    if media_filter == "videos" and ext not in VIDEO_EXTS:
                        continue
                    if media_filter == "all" and ext == ".thm":
                        continue

                    size = int(st.get("st_size", 0) or 0)
                    mtime = _extract_mtime(st.get("st_mtime"))
                    rel = remote[len("/DCIM/"):] if remote.startswith("/DCIM/") else entry
                    files_to_copy.append((remote, rel, size, mtime))
                    job.total_files += 1
                    job.total_bytes += size
                    if job.total_files % 25 == 0 or job.total_files <= 10:
                        job.message = f"Skanowanie /DCIM (znaleziono {job.total_files} plików)..."

            files_to_copy.sort(key=lambda item: item[1])
            job.logs.append(
                f"Znaleziono {job.total_files} plików ({round(job.total_bytes / (1024 * 1024), 1)} MB)."
            )

            if job.total_files == 0:
                job.status = "completed"
                job.progress = 100.0
                job.message = "Nie znaleziono pasujących zdjęć ani filmów w /DCIM."
                return

            job.status = "running"
            bytes_done = 0
            seen_targets: set[str] = set()

            for idx, (remote, rel, size, mtime) in enumerate(files_to_copy, start=1):
                if job.cancel_event.is_set():
                    job.status = "cancelled"
                    job.message = (
                        f"Eksport anulowany (skopiowano {job.copied_files}, pominięto {job.skipped_files})."
                    )
                    return

                target_rel, will_convert = build_photo_target_rel(
                    rel_dcim=rel,
                    mtime=mtime,
                    organize_by_date=organize_by_date,
                    convert_heic=convert_heic,
                    seen_targets=seen_targets,
                )
                safe_parts = [p for p in target_rel.split("/") if p and p not in (".", "..")]
                if not safe_parts:
                    continue
                target = dest_root.joinpath(*safe_parts)
                target.parent.mkdir(parents=True, exist_ok=True)

                # Sprawdzenie wznawiania (uwzględnia inny rozmiar po konwersji HEIC -> JPG)
                already_exists = False
                if skip_existing and target.is_file():
                    try:
                        st_local = target.stat()
                        if will_convert:
                            if st_local.st_size > 0 and (
                                mtime is None or abs(st_local.st_mtime - mtime) < 2.5
                            ):
                                already_exists = True
                        else:
                            if size == 0 or st_local.st_size == size:
                                already_exists = True
                    except OSError:
                        already_exists = False

                if already_exists:
                    job.skipped_files += 1
                    bytes_done += size
                    if job.total_bytes > 0:
                        job.progress = round(min(99.9, (bytes_done / job.total_bytes) * 100.0), 1)
                    else:
                        job.progress = round((idx / job.total_files) * 100.0, 1)
                    if job.skipped_files % 20 == 0 or idx == job.total_files:
                        job.message = f"Pomijanie zgranych ({idx}/{job.total_files})..."
                    continue

                job.current_file = target_rel
                action_label = "Konwersja" if will_convert else "Kopiowanie"
                job.message = f"{action_label} {idx}/{job.total_files}: {target.name}"

                raw_part = target.with_name(f"{target.name}.raw.part")
                jpg_part = target.with_name(f"{target.name}.jpg.part")

                try:
                    await self._download_file_afc(afc, remote, size, raw_part, job, bytes_done)
                    if job.cancel_event.is_set():
                        raw_part.unlink(missing_ok=True)
                        jpg_part.unlink(missing_ok=True)
                        job.status = "cancelled"
                        job.message = (
                            f"Eksport anulowany (skopiowano {job.copied_files}, pominięto {job.skipped_files})."
                        )
                        return

                    final_path = target
                    if will_convert:
                        try:
                            await asyncio.to_thread(convert_heic_to_jpg, raw_part, jpg_part)
                            os.replace(jpg_part, final_path)
                            raw_part.unlink(missing_ok=True)
                            job.converted_files += 1
                        except Exception as conv_exc:
                            # Bezpieczny fallback: zachowaj oryginalny HEIC, żeby nie stracić zdjęcia
                            jpg_part.unlink(missing_ok=True)
                            fallback_ext = pathlib.PurePosixPath(rel).suffix or ".heic"
                            final_path = target.with_suffix(fallback_ext)
                            os.replace(raw_part, final_path)
                            job.logs.append(
                                f"Zapisano oryginał {final_path.name} (błąd konwersji JPG: {str(conv_exc)[:60]})"
                            )
                    else:
                        os.replace(raw_part, final_path)

                    if mtime is not None:
                        try:
                            os.utime(final_path, (mtime, mtime))
                        except OSError:
                            pass
                    job.copied_files += 1
                    bytes_done += size
                except Exception as exc:
                    raw_part.unlink(missing_ok=True)
                    jpg_part.unlink(missing_ok=True)
                    job.failed_files += 1
                    job.logs.append(f"Błąd pliku {rel}: {str(exc)[:90]}")
                    bytes_done += size

                if job.total_bytes > 0:
                    job.progress = round(min(99.9, (bytes_done / job.total_bytes) * 100.0), 1)
                else:
                    job.progress = round((idx / job.total_files) * 100.0, 1)

            job.status = "completed"
            job.progress = 100.0
            job.current_file = ""
            summary = f"Gotowe: skopiowano {job.copied_files}"
            if job.converted_files:
                summary += f" (w tym {job.converted_files} → JPG)"
            if job.skipped_files:
                summary += f", pominięto {job.skipped_files}"
            if job.failed_files:
                summary += f", błędy {job.failed_files}"
            job.message = f"{summary}."
            job.logs.append(job.message)
        except Exception as exc:
            err = str(exc)
            low = err.lower()
            job.status = "error"
            if "password" in low or "locked" in low:
                job.message = "Telefon jest zablokowany. Odblokuj iPhone (kodem lub Face ID) i spróbuj ponownie."
            elif "pair" in low or "trust" in low or "invalidhostid" in low:
                job.message = "Komputer nie jest zaufany. Zatwierdź „Zaufaj temu komputerowi” na iPhone’ie."
            else:
                job.message = f"Błąd eksportu zdjęć: {err[:140]}"
            job.logs.append(job.message)
        finally:
            job.finished_at = time.time()
            job.size_mb = _dir_size_mb(dest_root)
            job.last_size_check = time.time()
            try:
                if afc is not None:
                    if entered_async:
                        await afc.__aexit__(None, None, None)
                    elif entered_sync:
                        afc.__exit__(None, None, None)
                    elif hasattr(afc, "close") and callable(getattr(afc, "close")):
                        await _maybe_await(afc.close())
            except Exception:
                pass
            try:
                if lockdown is not None and hasattr(lockdown, "close") and callable(getattr(lockdown, "close")):
                    await _maybe_await(lockdown.close())
            except Exception:
                pass

    def _worker_entry(
        self,
        udid: str,
        media_filter: Literal["all", "photos", "videos"],
        skip_existing: bool,
        organize_by_date: bool,
        convert_heic: bool,
    ) -> None:
        asyncio.run(
            self._export_async(udid, media_filter, skip_existing, organize_by_date, convert_heic)
        )

    def get_status(self, udid: str) -> dict:
        job = self._get(udid)
        folder_path = pathlib.Path(job.folder)
        now = time.time()
        if folder_path.exists() and (now - job.last_size_check >= 4.0):
            job.size_mb = _dir_size_mb(folder_path)
            job.last_size_check = now
        elif not folder_path.exists():
            job.size_mb = 0.0
        return {
            "status": job.status,
            "progress": job.progress,
            "total_files": job.total_files,
            "copied_files": job.copied_files,
            "converted_files": job.converted_files,
            "skipped_files": job.skipped_files,
            "failed_files": job.failed_files,
            "total_mb": round(job.total_bytes / (1024 * 1024), 1),
            "copied_mb": round(job.copied_bytes / (1024 * 1024), 1),
            "current_file": job.current_file,
            "media_filter": job.media_filter,
            "organize_by_date": job.organize_by_date,
            "convert_heic": job.convert_heic,
            "heic_converter_available": heic_converter_available(),
            "folder": job.folder,
            "size_mb": job.size_mb,
            "message": job.message,
            "logs": list(job.logs)[-6:],
            "started_at": job.started_at,
            "finished_at": job.finished_at,
            "exists": folder_path.exists() and any(folder_path.iterdir()) if folder_path.exists() else False,
        }

    def start_export(
        self,
        udid: str,
        media_filter: Literal["all", "photos", "videos"] = "all",
        skip_existing: bool = True,
        organize_by_date: bool = False,
        convert_heic: bool = False,
    ) -> dict:
        job = self._get(udid)
        if job.worker and job.worker.is_alive():
            return self.get_status(udid)

        job.cancel_event.clear()
        job.status = "scanning"
        job.progress = 0.0
        job.total_files = 0
        job.copied_files = 0
        job.converted_files = 0
        job.skipped_files = 0
        job.failed_files = 0
        job.total_bytes = 0
        job.copied_bytes = 0
        job.current_file = ""
        job.media_filter = media_filter
        job.organize_by_date = organize_by_date
        job.convert_heic = convert_heic
        job.logs.clear()
        job.started_at = time.time()
        job.finished_at = None
        job.message = "Rozpoczynanie eksportu zdjęć i filmów..."

        worker = threading.Thread(
            target=self._worker_entry,
            args=(udid, media_filter, skip_existing, organize_by_date, convert_heic),
            daemon=True,
        )
        job.worker = worker
        worker.start()
        return self.get_status(udid)

    def cancel_export(self, udid: str) -> dict:
        job = self._get(udid)
        if job.worker and job.worker.is_alive():
            job.cancel_event.set()
            job.message = "Zatrzymywanie eksportu..."
        return self.get_status(udid)

    def open_folder(self, udid: str) -> str:
        return open_directory(self._get(udid).folder)

    def shutdown_all(self) -> None:
        for udid in list(self._jobs.keys()):
            self.cancel_export(udid)


async def get_backup_encryption_status(udid: str) -> dict[str, Any]:
    """Odczytuje z iPhone'a, czy lokalne kopie zapasowe są szyfrowane (WillEncrypt)."""
    from pymobiledevice3.lockdown import create_using_usbmux

    lockdown = None
    try:
        lockdown = await _maybe_await(create_using_usbmux(serial=udid, autopair=False))
        val = await _maybe_await(
            lockdown.get_value(domain="com.apple.mobile.backup", key="WillEncrypt")
        )
        return {"encrypted": bool(val), "ok": True}
    except Exception as exc:
        return {"encrypted": False, "ok": False, "error": str(exc)[:160]}
    finally:
        try:
            if lockdown is not None and hasattr(lockdown, "close") and callable(getattr(lockdown, "close")):
                await _maybe_await(lockdown.close())
        except Exception:
            pass


def configure_backup_encryption_sync(
    udid: str,
    action: Literal["on", "off", "change"],
    password: str,
    new_password: str | None = None,
    multi_device: bool = False,
) -> dict[str, Any]:
    """Włącza, wyłącza lub zmienia hasło szyfrowanej kopii zapasowej iPhone'a."""
    if not password:
        return {"ok": False, "message": "Podaj hasło kopii zapasowej."}

    if action == "on":
        args = ["backup2", "encryption"]
        if multi_device:
            args.extend(["--udid", udid])
        args.extend(["on", password])
    elif action == "off":
        args = ["backup2", "encryption"]
        if multi_device:
            args.extend(["--udid", udid])
        args.extend(["off", password])
    elif action == "change":
        if not new_password:
            return {"ok": False, "message": "Podaj nowe hasło kopii zapasowej."}
        args = ["backup2", "change-password"]
        if multi_device:
            args.extend(["--udid", udid])
        args.extend([password, new_password])
    else:
        return {"ok": False, "message": f"Nieznana akcja: {action}"}

    try:
        code, out = _run_pymobile(args, timeout=90)
    except subprocess.TimeoutExpired:
        return {
            "ok": False,
            "message": "Przekroczono czas oczekiwania — upewnij się, że wpisałeś kod PIN na ekranie iPhone’a.",
        }

    # Usuń hasło z ewentualnego komunikatu zwrotnego
    safe_out = out.replace(password, "***")
    if new_password:
        safe_out = safe_out.replace(new_password, "***")

    if code == 0:
        if action == "on":
            msg = "Włączono szyfrowanie kopii zapasowych na iPhone’ie."
        elif action == "off":
            msg = "Wyłączono szyfrowanie kopii zapasowych na iPhone’ie."
        else:
            msg = "Zmieniono hasło szyfrowanych kopii zapasowych."
        return {"ok": True, "message": msg}

    last_line = [ln.strip() for ln in safe_out.splitlines() if ln.strip()][-1:] or [
        f"Operacja nie powiodła się (kod {code})."
    ]
    return {"ok": False, "message": last_line[0][:180]}


@dataclass
class RestoreJob:
    status: Literal["idle", "running", "completed", "error", "cancelled"] = "idle"
    progress: float | None = None
    backup_id: str = ""
    source_udid: str = ""
    message: str = ""
    logs: deque[str] = field(default_factory=lambda: deque(maxlen=15))
    started_at: float | None = None
    finished_at: float | None = None
    proc: subprocess.Popen | None = None


class RestoreProcessManager:
    """Zarządza przywracaniem lokalnej kopii zapasowej na podpięty iPhone (backup2 restore)."""

    def __init__(self) -> None:
        self._jobs: dict[str, RestoreJob] = {}

    def _get(self, udid: str) -> RestoreJob:
        if udid not in self._jobs:
            self._jobs[udid] = RestoreJob()
        return self._jobs[udid]

    def _reader(self, udid: str, proc: subprocess.Popen, secret: str) -> None:
        job = self._get(udid)
        buf = ""
        try:
            assert proc.stdout is not None
            fd = proc.stdout.fileno()
            while True:
                raw_bytes = os.read(fd, 1024)
                if not raw_bytes:
                    break
                buf += raw_bytes.decode("utf-8", errors="replace")
                parts = re.split(r"[\r\n]+", buf)
                buf = parts.pop()
                for raw in parts:
                    line = ANSI_RE.sub("", raw).strip()
                    if not line:
                        continue
                    if secret:
                        line = line.replace(secret, "***")
                    job.logs.append(line)
                    m = PCT_RE.search(line)
                    if m:
                        try:
                            val = float(m.group(1))
                            if 0.0 <= val <= 100.0:
                                job.progress = round(val, 1)
                        except ValueError:
                            pass
                    low = line.lower()
                    if "find my" in low or "fmip" in low:
                        job.message = "Wyłącz funkcję „Znajdź mój iPhone” przed przywróceniem kopii."
                    elif "password" in low or "error" in low or "failed" in low:
                        job.message = line[:150]
                    elif job.progress is not None and job.progress > 0:
                        job.message = f"Przywracanie danych na iPhone ({job.progress:.0f}%)..."
                    else:
                        job.message = "Wysyłanie danych kopii na iPhone..."
        finally:
            code = proc.wait()
            job.finished_at = time.time()
            if job.status == "cancelled":
                job.message = "Przywracanie zostało anulowane."
            elif code == 0:
                job.status = "completed"
                job.progress = 100.0
                job.message = "Przywracanie zakończone. iPhone uruchamia się ponownie."
            else:
                job.status = "error"
                job.message = job.logs[-1] if job.logs else f"Błąd przywracania kopii (kod {code})."
            if job.proc is proc:
                job.proc = None

    def get_status(self, udid: str) -> dict[str, Any]:
        job = self._get(udid)
        return {
            "status": job.status,
            "progress": job.progress,
            "backup_id": job.backup_id,
            "source_udid": job.source_udid,
            "message": job.message,
            "logs": list(job.logs)[-6:],
            "started_at": job.started_at,
            "finished_at": job.finished_at,
        }

    def start_restore(
        self,
        udid: str,
        backup_id: str,
        backup_dir: pathlib.Path,
        password: str | None = None,
        reboot: bool = True,
        restore_settings: bool = True,
        restore_system: bool = True,
        skip_apps: bool = False,
        multi_device: bool = False,
    ) -> dict[str, Any]:
        job = self._get(udid)
        if job.proc and job.proc.poll() is None:
            return self.get_status(udid)

        source_name = backup_dir.name
        parent_dir = backup_dir.parent

        cmd = pymobile_cmd("backup2", "restore")
        if multi_device:
            cmd.extend(["--udid", udid])
        cmd.extend(["--source", source_name])
        cmd.append("--reboot" if reboot else "--no-reboot")
        cmd.append("--settings" if restore_settings else "--no-settings")
        cmd.append("--system" if restore_system else "--no-system")
        if skip_apps:
            cmd.append("--skip-apps")
        if password:
            cmd.extend(["--password", password])
        cmd.append(str(parent_dir))

        env = os.environ.copy()
        env["PYTHONUNBUFFERED"] = "1"
        env["COLUMNS"] = "120"
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        proc = subprocess.Popen(
            cmd,
            cwd=str(BACKEND_DIR),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            bufsize=0,
            env=env,
            creationflags=creationflags,
        )

        job.proc = proc
        job.status = "running"
        job.progress = 0.0
        job.backup_id = backup_id
        job.source_udid = source_name
        job.logs.clear()
        job.started_at = time.time()
        job.finished_at = None
        job.message = "Rozpoczynanie przywracania kopii (nie odłączaj kabla USB)..."

        threading.Thread(
            target=self._reader,
            args=(udid, proc, password or ""),
            daemon=True,
        ).start()
        return self.get_status(udid)

    def cancel_restore(self, udid: str) -> dict[str, Any]:
        job = self._get(udid)
        if job.proc and job.proc.poll() is None:
            job.status = "cancelled"
            _kill_process_tree(job.proc)
            job.proc = None
        return self.get_status(udid)

    def shutdown_all(self) -> None:
        for udid in list(self._jobs.keys()):
            self.cancel_restore(udid)


wda_manager = WdaProcessManager()
backup_manager = BackupProcessManager()
photos_manager = PhotosExportManager()
restore_manager = RestoreProcessManager()

