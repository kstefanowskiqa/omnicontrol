from collections import deque
from dataclasses import dataclass, field
from datetime import datetime
import os
import pathlib
import posixpath
import re
import subprocess
import threading
import time
from typing import Any, Literal

from core.drivers.android_driver import find_adb, find_scrcpy, run_adb_sync
from core.drivers.ios_services import _kill_process_tree, open_directory
from core.settings_store import settings_store

AndroidExportScope = Literal["dcim", "downloads", "pictures", "messengers", "all_media"]

ANDROID_SCOPE_DIRS: dict[str, list[tuple[str, str]]] = {
    "dcim": [("/sdcard/DCIM", "DCIM")],
    "downloads": [("/sdcard/Download", "Download")],
    "pictures": [("/sdcard/Pictures", "Pictures")],
    "messengers": [
        ("/sdcard/Android/media/com.whatsapp/WhatsApp/Media", "WhatsApp"),
        ("/sdcard/WhatsApp/Media", "WhatsApp"),
        ("/sdcard/Android/media/org.telegram.messenger", "Telegram"),
        ("/sdcard/Telegram", "Telegram"),
        ("/sdcard/Pictures/Messenger", "Messenger"),
        ("/sdcard/Movies/Messenger", "Messenger"),
        ("/sdcard/Pictures/Signal", "Signal"),
    ],
}
ANDROID_SCOPE_DIRS["all_media"] = (
    ANDROID_SCOPE_DIRS["dcim"]
    + ANDROID_SCOPE_DIRS["downloads"]
    + ANDROID_SCOPE_DIRS["pictures"]
    + ANDROID_SCOPE_DIRS["messengers"]
)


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


def _safe_rel_parts(rel_posix: str) -> list[str]:
    parts: list[str] = []
    for p in rel_posix.replace("\\", "/").split("/"):
        if not p or p in (".", ".."):
            continue
        cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", p).strip(". ")
        if cleaned:
            parts.append(cleaned)
    return parts


def build_android_target_rel(
    bucket: str,
    rel_inside_bucket: str,
    mtime: float | None,
    organize_by_date: bool,
    seen_targets: set[str] | None = None,
) -> str:
    """Wyznacza docelową ścieżkę względną dla pliku z Androida (z opcjonalnym sortowaniem Rok/Miesiąc)."""
    pure = pathlib.PurePosixPath(rel_inside_bucket)
    filename = pure.name or "plik"

    if organize_by_date:
        if mtime is not None and mtime > 0:
            try:
                dt = datetime.fromtimestamp(mtime)
                date_dir = f"{dt.year:04d}/{dt.year:04d}-{dt.month:02d}"
            except (OSError, OverflowError, ValueError):
                date_dir = "Bez_daty"
        else:
            date_dir = "Bez_daty"

        candidate = f"{bucket}/{date_dir}/{filename}"
        if seen_targets is not None and candidate.lower() in seen_targets:
            idx = 2
            while candidate.lower() in seen_targets:
                candidate = f"{bucket}/{date_dir}/{pure.stem}_{idx}{pure.suffix}"
                idx += 1
        if seen_targets is not None:
            seen_targets.add(candidate.lower())
        return candidate

    candidate = f"{bucket}/{rel_inside_bucket.lstrip('/')}"
    if seen_targets is not None:
        seen_targets.add(candidate.lower())
    return candidate


# ---------------------------------------------------------------------------
# Zarządzanie oknem scrcpy (natywny podgląd i sterowanie Androidem)
# ---------------------------------------------------------------------------

@dataclass
class ScrcpyJob:
    status: Literal["idle", "running", "error"] = "idle"
    message: str = ""
    logs: deque[str] = field(default_factory=lambda: deque(maxlen=20))
    started_at: float | None = None
    proc: subprocess.Popen | None = None


class ScrcpyManager:
    """Uruchamia i nadzoruje natywne okno scrcpy dla podłączonych telefonów z Androidem."""

    def __init__(self) -> None:
        self._jobs: dict[str, ScrcpyJob] = {}

    def _get(self, serial: str) -> ScrcpyJob:
        if serial not in self._jobs:
            self._jobs[serial] = ScrcpyJob()
        return self._jobs[serial]

    def _reader(self, serial: str, proc: subprocess.Popen) -> None:
        job = self._get(serial)
        try:
            assert proc.stdout is not None
            for raw in iter(proc.stdout.readline, ""):
                line = raw.strip()
                if line:
                    job.logs.append(line[-180:])
        finally:
            code = proc.poll()
            if job.proc is proc:
                job.proc = None
                if code not in (None, 0) and job.status == "running":
                    job.status = "error"
                    job.message = job.logs[-1] if job.logs else f"scrcpy zakończył pracę (kod {code})."
                else:
                    job.status = "idle"
                    job.message = "Okno scrcpy zostało zamknięte."

    def get_status(self, serial: str) -> dict[str, Any]:
        job = self._get(serial)
        alive = job.proc is not None and job.proc.poll() is None
        if not alive and job.status == "running":
            job.status = "idle"
        return {
            "status": job.status,
            "running": alive,
            "scrcpy_available": find_scrcpy() is not None,
            "adb_available": find_adb() is not None,
            "message": job.message,
            "logs": list(job.logs)[-6:],
            "started_at": job.started_at,
        }

    def start(
        self,
        serial: str,
        device_name: str,
        max_size: int = 1280,
        max_fps: int = 60,
        bit_rate_mbps: int = 8,
        stay_awake: bool = True,
        turn_screen_off: bool = False,
        no_audio: bool = False,
    ) -> dict[str, Any]:
        job = self._get(serial)
        if job.proc and job.proc.poll() is None:
            return self.get_status(serial)

        scrcpy_exe = find_scrcpy()
        if not scrcpy_exe:
            job.status = "error"
            job.message = "Brak scrcpy.exe. Zainstaluj przez: winget install Genymobile.scrcpy"
            return self.get_status(serial)

        cmd = [
            scrcpy_exe,
            "-s",
            serial,
            "--window-title",
            f"OmniControl · {device_name}",
            "--video-bit-rate",
            f"{max(2, min(32, int(bit_rate_mbps)))}M",
            "--max-fps",
            str(max(15, min(120, int(max_fps)))),
        ]
        if max_size > 0:
            cmd.extend(["--max-size", str(max(480, min(2560, int(max_size))))])
        if stay_awake:
            cmd.append("--stay-awake")
        if turn_screen_off:
            cmd.append("--turn-screen-off")
        if no_audio:
            cmd.append("--no-audio")

        env = os.environ.copy()
        adb_exe = find_adb()
        if adb_exe:
            env["ADB"] = adb_exe

        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            proc = subprocess.Popen(
                cmd,
                cwd=str(pathlib.Path(scrcpy_exe).parent),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                env=env,
                creationflags=creationflags,
            )
        except Exception as exc:
            job.status = "error"
            job.message = f"Nie udało się uruchomić scrcpy: {exc}"
            return self.get_status(serial)

        job.proc = proc
        job.status = "running"
        job.started_at = time.time()
        job.logs.clear()
        job.message = "Okno scrcpy aktywne"
        threading.Thread(target=self._reader, args=(serial, proc), daemon=True).start()
        return self.get_status(serial)

    def stop(self, serial: str) -> dict[str, Any]:
        job = self._get(serial)
        if job.proc and job.proc.poll() is None:
            job.status = "idle"
            job.message = "Zatrzymano okno scrcpy"
            _kill_process_tree(job.proc)
            job.proc = None
        return self.get_status(serial)

    def shutdown_all(self) -> None:
        for serial in list(self._jobs.keys()):
            self.stop(serial)


# ---------------------------------------------------------------------------
# Szybki eksport danych z Androida (/DCIM, /Download, /Pictures, komunikatory)
# ---------------------------------------------------------------------------

@dataclass
class AndroidExportJob:
    status: Literal["idle", "scanning", "running", "completed", "error", "cancelled"] = "idle"
    progress: float | None = None
    scope: AndroidExportScope = "dcim"
    organize_by_date: bool = False
    total_files: int = 0
    copied_files: int = 0
    skipped_files: int = 0
    failed_files: int = 0
    total_bytes: int = 0
    copied_bytes: int = 0
    current_file: str = ""
    folder: str = ""
    size_mb: float = 0.0
    message: str = ""
    logs: deque[str] = field(default_factory=lambda: deque(maxlen=15))
    started_at: float | None = None
    finished_at: float | None = None
    last_size_check: float = 0.0
    cancel_event: threading.Event = field(default_factory=threading.Event)
    active_proc: subprocess.Popen | None = None
    worker: threading.Thread | None = None


class AndroidExportManager:
    """Zgrywa po ADB wybrane katalogi Androida z postępem na żywo, wznawianiem i anulowaniem."""

    def __init__(self) -> None:
        self._jobs: dict[str, AndroidExportJob] = {}

    def _export_root(self) -> pathlib.Path:
        return pathlib.Path(settings_store.get().files.photos_dir)

    def _folder_for(self, serial: str) -> pathlib.Path:
        safe = re.sub(r"[^A-Za-z0-9_-]+", "_", serial)
        return self._export_root() / f"android_{safe}"

    def _get(self, serial: str) -> AndroidExportJob:
        target = str(self._folder_for(serial))
        if serial not in self._jobs:
            self._jobs[serial] = AndroidExportJob(folder=target)
        else:
            job = self._jobs[serial]
            alive = job.worker is not None and job.worker.is_alive()
            if not alive and job.folder != target:
                job.folder = target
                job.last_size_check = 0.0
        return self._jobs[serial]

    def _scan_remote_dir(self, serial: str, remote_dir: str, bucket: str) -> list[tuple[str, str, str, int, float | None]]:
        """Zwraca listę (remote_path, bucket, rel_inside_bucket, size_bytes, mtime)."""
        quoted = remote_dir.replace('"', '\\"')
        # Najpierw szybki stat z rozmiarem i datą (Toybox na Android 8+)
        cmd = (
            f'if [ -d "{quoted}" ]; then '
            f'find "{quoted}" -type f ! -name ".nomedia" ! -name ".*" '
            f'-exec stat -c "%s|%Y|%n" {{}} + 2>/dev/null; '
            f'fi'
        )
        rc, out, _ = run_adb_sync(["shell", cmd], serial=serial, timeout=45.0)
        items: list[tuple[str, str, str, int, float | None]] = []

        if rc == 0 and out.strip():
            prefix = remote_dir.rstrip("/") + "/"
            for raw in out.splitlines():
                parts = raw.strip().split("|", 2)
                if len(parts) != 3:
                    continue
                size_s, mtime_s, rpath = parts
                if not rpath.startswith("/"):
                    continue
                try:
                    size = max(0, int(size_s))
                except ValueError:
                    size = 0
                try:
                    mtime = float(mtime_s)
                    if mtime <= 0:
                        mtime = None
                except ValueError:
                    mtime = None
                rel = rpath[len(prefix):] if rpath.startswith(prefix) else posixpath.basename(rpath)
                items.append((rpath, bucket, rel, size, mtime))
            return items

        # Fallback bez stat (starsze wersje Androida)
        cmd_fb = f'if [ -d "{quoted}" ]; then find "{quoted}" -type f ! -name ".nomedia" ! -name ".*" 2>/dev/null; fi'
        rc2, out2, _ = run_adb_sync(["shell", cmd_fb], serial=serial, timeout=45.0)
        if rc2 == 0 and out2.strip():
            prefix = remote_dir.rstrip("/") + "/"
            for raw in out2.splitlines():
                rpath = raw.strip()
                if not rpath.startswith("/"):
                    continue
                rel = rpath[len(prefix):] if rpath.startswith(prefix) else posixpath.basename(rpath)
                items.append((rpath, bucket, rel, 0, None))
        return items

    def _pull_single_file(
        self,
        adb_exe: str,
        serial: str,
        remote_path: str,
        part_path: pathlib.Path,
        job: AndroidExportJob,
    ) -> tuple[bool, str]:
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        proc = subprocess.Popen(
            [adb_exe, "-s", serial, "pull", "-a", remote_path, str(part_path)],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=creationflags,
        )
        job.active_proc = proc
        try:
            out, _ = proc.communicate(timeout=300)
            return proc.returncode == 0 and part_path.is_file(), (out or "").strip()
        except subprocess.TimeoutExpired:
            _kill_process_tree(proc)
            return False, "Przekroczono limit czasu pobierania pliku"
        finally:
            if job.active_proc is proc:
                job.active_proc = None

    def _worker_entry(
        self,
        serial: str,
        scope: AndroidExportScope,
        skip_existing: bool,
        organize_by_date: bool,
    ) -> None:
        job = self._get(serial)
        dest_root = pathlib.Path(job.folder)
        dest_root.mkdir(parents=True, exist_ok=True)
        adb_exe = find_adb()

        if not adb_exe:
            job.status = "error"
            job.message = "Nie znaleziono adb.exe."
            job.finished_at = time.time()
            return

        try:
            job.status = "scanning"
            job.message = "Skanowanie wybranych folderów na Androidzie..."
            dirs = ANDROID_SCOPE_DIRS.get(scope, ANDROID_SCOPE_DIRS["dcim"])

            files_to_copy: list[tuple[str, str, str, int, float | None]] = []
            seen_remote: set[str] = set()

            for rdir, bucket in dirs:
                if job.cancel_event.is_set():
                    job.status = "cancelled"
                    job.message = "Anulowano podczas skanowania."
                    return
                job.logs.append(f"Skanowanie {rdir}...")
                found = self._scan_remote_dir(serial, rdir, bucket)
                for entry in found:
                    if entry[0] not in seen_remote:
                        seen_remote.add(entry[0])
                        files_to_copy.append(entry)
                        job.total_files += 1
                        job.total_bytes += entry[3]
                job.message = f"Skanowanie... znaleziono {job.total_files} plików"

            job.logs.append(
                f"Znaleziono {job.total_files} plików ({round(job.total_bytes / (1024 * 1024), 1)} MB)."
            )
            if job.total_files == 0:
                job.status = "completed"
                job.progress = 100.0
                job.message = "Nie znaleziono plików w wybranych folderach na telefonie."
                return

            job.status = "running"
            bytes_done = 0
            seen_targets: set[str] = set()

            for idx, (remote_path, bucket, rel_inside, size, mtime) in enumerate(files_to_copy, start=1):
                if job.cancel_event.is_set():
                    job.status = "cancelled"
                    job.message = (
                        f"Eksport anulowany (skopiowano {job.copied_files}, pominięto {job.skipped_files})."
                    )
                    return

                target_rel = build_android_target_rel(
                    bucket=bucket,
                    rel_inside_bucket=rel_inside,
                    mtime=mtime,
                    organize_by_date=organize_by_date,
                    seen_targets=seen_targets,
                )
                safe_parts = _safe_rel_parts(target_rel)
                if not safe_parts:
                    continue
                target = dest_root.joinpath(*safe_parts)
                target.parent.mkdir(parents=True, exist_ok=True)

                if skip_existing and target.is_file():
                    try:
                        local_size = target.stat().st_size
                        if (size > 0 and local_size == size) or (size == 0 and local_size > 0):
                            job.skipped_files += 1
                            bytes_done += size
                            job.progress = (
                                round(min(99.9, (bytes_done / job.total_bytes) * 100.0), 1)
                                if job.total_bytes > 0
                                else round((idx / job.total_files) * 100.0, 1)
                            )
                            if job.skipped_files % 20 == 0 or idx == job.total_files:
                                job.message = f"Pomijanie zgranych ({idx}/{job.total_files})..."
                            continue
                    except OSError:
                        pass

                job.current_file = target_rel
                job.message = f"Kopiowanie {idx}/{job.total_files}: {target.name}"
                part_path = target.with_name(f"{target.name}.part")
                part_path.unlink(missing_ok=True)

                ok, pull_out = self._pull_single_file(adb_exe, serial, remote_path, part_path, job)
                if job.cancel_event.is_set():
                    part_path.unlink(missing_ok=True)
                    job.status = "cancelled"
                    job.message = (
                        f"Eksport anulowany (skopiowano {job.copied_files}, pominięto {job.skipped_files})."
                    )
                    return

                if ok:
                    try:
                        actual_size = part_path.stat().st_size
                        os.replace(part_path, target)
                        if mtime is not None:
                            try:
                                os.utime(target, (mtime, mtime))
                            except OSError:
                                pass
                        job.copied_files += 1
                        job.copied_bytes += actual_size
                    except Exception as exc:
                        part_path.unlink(missing_ok=True)
                        job.failed_files += 1
                        job.logs.append(f"Błąd zapisu {target.name}: {str(exc)[:80]}")
                else:
                    part_path.unlink(missing_ok=True)
                    job.failed_files += 1
                    job.logs.append(f"Błąd pliku {target.name}: {pull_out[:90]}")

                bytes_done += size
                job.progress = (
                    round(min(99.9, (bytes_done / job.total_bytes) * 100.0), 1)
                    if job.total_bytes > 0
                    else round((idx / job.total_files) * 100.0, 1)
                )

            job.status = "completed"
            job.progress = 100.0
            job.current_file = ""
            summary = f"Gotowe: skopiowano {job.copied_files}"
            if job.skipped_files:
                summary += f", pominięto {job.skipped_files}"
            if job.failed_files:
                summary += f", błędy {job.failed_files}"
            job.message = f"{summary}."
            job.logs.append(job.message)
        except Exception as exc:
            job.status = "error"
            job.message = f"Błąd eksportu Androida: {str(exc)[:140]}"
            job.logs.append(job.message)
        finally:
            job.finished_at = time.time()
            job.size_mb = _dir_size_mb(dest_root)
            job.last_size_check = time.time()

    def get_status(self, serial: str) -> dict[str, Any]:
        job = self._get(serial)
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
            "scope": job.scope,
            "organize_by_date": job.organize_by_date,
            "total_files": job.total_files,
            "copied_files": job.copied_files,
            "skipped_files": job.skipped_files,
            "failed_files": job.failed_files,
            "total_mb": round(job.total_bytes / (1024 * 1024), 1),
            "copied_mb": round(job.copied_bytes / (1024 * 1024), 1),
            "current_file": job.current_file,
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
        serial: str,
        scope: AndroidExportScope = "dcim",
        skip_existing: bool = True,
        organize_by_date: bool = False,
    ) -> dict[str, Any]:
        job = self._get(serial)
        if job.worker and job.worker.is_alive():
            return self.get_status(serial)

        job.cancel_event.clear()
        job.status = "scanning"
        job.progress = 0.0
        job.scope = scope
        job.organize_by_date = organize_by_date
        job.total_files = 0
        job.copied_files = 0
        job.skipped_files = 0
        job.failed_files = 0
        job.total_bytes = 0
        job.copied_bytes = 0
        job.current_file = ""
        job.logs.clear()
        job.started_at = time.time()
        job.finished_at = None
        job.message = "Rozpoczynanie eksportu z Androida..."

        worker = threading.Thread(
            target=self._worker_entry,
            args=(serial, scope, skip_existing, organize_by_date),
            daemon=True,
        )
        job.worker = worker
        worker.start()
        return self.get_status(serial)

    def cancel_export(self, serial: str) -> dict[str, Any]:
        job = self._get(serial)
        if job.worker and job.worker.is_alive():
            job.cancel_event.set()
            job.message = "Zatrzymywanie eksportu..."
            _kill_process_tree(job.active_proc)
        return self.get_status(serial)

    def open_folder(self, serial: str) -> str:
        return open_directory(self._get(serial).folder)

    def shutdown_all(self) -> None:
        for serial in list(self._jobs.keys()):
            self.cancel_export(serial)


scrcpy_manager = ScrcpyManager()
android_export_manager = AndroidExportManager()
