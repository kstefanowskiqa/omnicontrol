from collections import deque
from dataclasses import dataclass, field
from datetime import datetime
import os
import pathlib
import re
import shutil
import subprocess
import threading
import time
from typing import Any, Literal

import httpx

from core.settings_store import settings_store


def find_ffmpeg_exe() -> str | None:
    """Zwraca ścieżkę do pliku ffmpeg.exe (z imageio-ffmpeg lub systemowego PATH)."""
    try:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and pathlib.Path(exe).is_file():
            return exe
    except Exception:
        pass
    return shutil.which("ffmpeg")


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


@dataclass
class RecordingJob:
    status: Literal["idle", "recording", "finalizing", "completed", "error"] = "idle"
    file_path: str = ""
    filename: str = ""
    folder: str = ""
    started_at: float | None = None
    finished_at: float | None = None
    frames: int = 0
    size_mb: float = 0.0
    message: str = ""
    logs: deque[str] = field(default_factory=lambda: deque(maxlen=15))
    stop_event: threading.Event = field(default_factory=threading.Event)
    worker: threading.Thread | None = None


class ScreenRecordingManager:
    """Nagrywa strumień MJPEG z WebDriverAgent bezpośrednio do kompatybilnego pliku .mp4 (H.264)."""

    def __init__(self) -> None:
        self._jobs: dict[str, RecordingJob] = {}
        self._recordings_root().mkdir(parents=True, exist_ok=True)

    def _recordings_root(self) -> pathlib.Path:
        return pathlib.Path(settings_store.get().files.recordings_dir)

    def _get(self, udid: str) -> RecordingJob:
        if udid not in self._jobs:
            self._jobs[udid] = RecordingJob(folder=str(self._recordings_root()))
        return self._jobs[udid]

    def get_total_recordings_size_mb(self) -> float:
        return _dir_size_mb(self._recordings_root())

    @staticmethod
    def _drain_stderr(proc: subprocess.Popen, logs: deque[str]) -> None:
        try:
            assert proc.stderr is not None
            for raw in iter(proc.stderr.readline, b""):
                line = raw.decode("utf-8", errors="replace").strip()
                if line:
                    logs.append(line[-180:])
        except Exception:
            pass

    def _record_worker(
        self,
        udid: str,
        mjpeg_port: int,
        output_path: pathlib.Path,
        ffmpeg_exe: str,
    ) -> None:
        job = self._get(udid)
        proc: subprocess.Popen | None = None
        url = f"http://127.0.0.1:{mjpeg_port}"

        cmd = [
            ffmpeg_exe,
            "-y",
            "-hide_banner",
            "-loglevel",
            "warning",
            "-use_wallclock_as_timestamps",
            "1",
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "-i",
            "pipe:0",
            "-vf",
            "scale=trunc(iw/2)*2:trunc(ih/2)*2",
            "-r",
            "30",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "23",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(output_path),
        ]

        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                bufsize=0,
                creationflags=creationflags,
            )
            threading.Thread(
                target=self._drain_stderr,
                args=(proc, job.logs),
                daemon=True,
            ).start()

            buf = bytearray()
            timeout = httpx.Timeout(connect=5.0, read=5.0, write=5.0, pool=5.0)
            with httpx.Client(timeout=timeout) as client:
                with client.stream("GET", url) as resp:
                    if resp.status_code != 200:
                        raise RuntimeError(f"Strumień MJPEG zwrócił kod {resp.status_code}.")

                    for chunk in resp.iter_bytes(chunk_size=65536):
                        if job.stop_event.is_set():
                            break
                        if not chunk:
                            continue
                        buf.extend(chunk)
                        if len(buf) > 16 * 1024 * 1024:
                            buf.clear()
                            continue

                        while True:
                            soi = buf.find(b"\xff\xd8")
                            if soi == -1:
                                if len(buf) > 1:
                                    del buf[:-1]
                                break
                            if soi > 0:
                                del buf[:soi]
                            eoi = buf.find(b"\xff\xd9", 2)
                            if eoi == -1:
                                break
                            frame = bytes(buf[: eoi + 2])
                            del buf[: eoi + 2]

                            if proc.poll() is not None:
                                raise RuntimeError("Proces ffmpeg zakończył działanie przedwcześnie.")
                            assert proc.stdin is not None
                            try:
                                proc.stdin.write(frame)
                            except BrokenPipeError as exc:
                                raise RuntimeError("Przerwany potok zapisu do ffmpeg.") from exc

                            job.frames += 1
                            if job.frames % 15 == 0 and output_path.is_file():
                                try:
                                    job.size_mb = round(output_path.stat().st_size / (1024 * 1024), 2)
                                except OSError:
                                    pass

            job.status = "finalizing"
            job.message = "Finalizowanie pliku MP4..."
            if proc.stdin:
                try:
                    proc.stdin.close()
                except Exception:
                    pass

            try:
                rc = proc.wait(timeout=20)
            except subprocess.TimeoutExpired:
                proc.kill()
                rc = -1

            if job.frames == 0:
                output_path.unlink(missing_ok=True)
                job.status = "error"
                job.message = "Nie odebrano żadnej klatki obrazu ze strumienia WDA."
            elif rc == 0 and output_path.is_file() and output_path.stat().st_size > 0:
                job.size_mb = round(output_path.stat().st_size / (1024 * 1024), 2)
                job.status = "completed"
                job.message = f"Zapisano nagranie: {output_path.name} ({job.size_mb:.2f} MB)"
            else:
                job.status = "error"
                last_err = job.logs[-1] if job.logs else f"kod wyjścia ffmpeg: {rc}"
                job.message = f"Błąd kodowania MP4: {last_err}"
        except Exception as exc:
            if proc is not None and proc.poll() is None:
                try:
                    if proc.stdin:
                        proc.stdin.close()
                    proc.wait(timeout=5)
                except Exception:
                    proc.kill()
            job.status = "error"
            job.message = f"Błąd nagrywania ekranu: {str(exc)[:150]}"
            job.logs.append(job.message)
        finally:
            job.finished_at = time.time()

    def get_status(self, udid: str) -> dict[str, Any]:
        job = self._get(udid)
        now = time.time()
        duration_s = 0.0
        if job.started_at is not None:
            end_ts = now if job.status in ("recording", "finalizing") else (job.finished_at or now)
            duration_s = round(max(0.0, end_ts - job.started_at), 1)
        if job.file_path and job.status == "recording":
            p = pathlib.Path(job.file_path)
            if p.is_file():
                try:
                    job.size_mb = round(p.stat().st_size / (1024 * 1024), 2)
                except OSError:
                    pass
        return {
            "status": job.status,
            "recording": job.status in ("recording", "finalizing"),
            "ffmpeg_available": find_ffmpeg_exe() is not None,
            "file_path": job.file_path or None,
            "filename": job.filename or None,
            "folder": job.folder or str(self._recordings_root()),
            "duration_s": duration_s,
            "frames": job.frames,
            "size_mb": job.size_mb,
            "message": job.message,
            "logs": list(job.logs)[-5:],
        }

    def start_recording(self, udid: str, device_name: str, mjpeg_port: int) -> dict[str, Any]:
        job = self._get(udid)
        if job.worker and job.worker.is_alive():
            return self.get_status(udid)

        ffmpeg_exe = find_ffmpeg_exe()
        if not ffmpeg_exe:
            job.status = "error"
            job.message = "Brak ffmpeg (zainstaluj imageio-ffmpeg w .venv)."
            return self.get_status(udid)

        out_dir = self._recordings_root()
        out_dir.mkdir(parents=True, exist_ok=True)
        safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", device_name).strip("_") or "iPhone"
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        filename = f"{safe_name}_{ts}.mp4"
        output_path = out_dir / filename

        job.stop_event.clear()
        job.status = "recording"
        job.file_path = str(output_path)
        job.filename = filename
        job.folder = str(out_dir)
        job.started_at = time.time()
        job.finished_at = None
        job.frames = 0
        job.size_mb = 0.0
        job.logs.clear()
        job.message = "Nagrywanie ekranu w toku..."

        worker = threading.Thread(
            target=self._record_worker,
            args=(udid, mjpeg_port, output_path, ffmpeg_exe),
            daemon=True,
        )
        job.worker = worker
        worker.start()
        return self.get_status(udid)

    def stop_recording(self, udid: str, wait_timeout: float = 15.0) -> dict[str, Any]:
        job = self._get(udid)
        if job.worker and job.worker.is_alive():
            job.stop_event.set()
            job.status = "finalizing"
            job.message = "Finalizowanie nagrania MP4..."
            job.worker.join(timeout=wait_timeout)
        return self.get_status(udid)

    def shutdown_all(self) -> None:
        for udid in list(self._jobs.keys()):
            self.stop_recording(udid, wait_timeout=8.0)


# ---------------------------------------------------------------------------
# Szybkie akcje iOS (otwieranie kluczowych ekranów i aplikacji przez WDA)
# ---------------------------------------------------------------------------

QUICK_ACTIONS: list[dict[str, Any]] = [
    {
        "id": "settings_icloud",
        "label": "Ustawienia → iCloud / Konto Apple",
        "category": "settings",
        "url": "App-prefs:root=APPLE_ACCOUNT",
        "fallback_bundle": "com.apple.Preferences",
    },
    {
        "id": "settings_storage",
        "label": "Ustawienia → Pamięć iPhone’a",
        "category": "settings",
        "url": "App-prefs:root=General&path=STORAGE_MGMT",
        "fallback_bundle": "com.apple.Preferences",
    },
    {
        "id": "settings_battery",
        "label": "Ustawienia → Bateria",
        "category": "settings",
        "url": "App-prefs:root=BATTERY_USAGE",
        "fallback_bundle": "com.apple.Preferences",
    },
    {
        "id": "settings_wifi",
        "label": "Ustawienia → Wi-Fi",
        "category": "settings",
        "url": "App-prefs:root=WIFI",
        "fallback_bundle": "com.apple.Preferences",
    },
    {
        "id": "settings_general",
        "label": "Ustawienia → Ogólne",
        "category": "settings",
        "url": "App-prefs:root=General",
        "fallback_bundle": "com.apple.Preferences",
    },
    {
        "id": "app_photos",
        "label": "Zdjęcia",
        "category": "app",
        "bundle_id": "com.apple.mobileslideshow",
    },
    {
        "id": "app_files",
        "label": "Pliki (Na moim iPhonie)",
        "category": "app",
        "bundle_id": "com.apple.DocumentsApp",
    },
    {
        "id": "app_notes",
        "label": "Notatki",
        "category": "app",
        "bundle_id": "com.apple.mobilenotes",
    },
    {
        "id": "app_messages",
        "label": "Wiadomości",
        "category": "app",
        "bundle_id": "com.apple.MobileSMS",
    },
    {
        "id": "app_safari",
        "label": "Safari",
        "category": "app",
        "bundle_id": "com.apple.mobilesafari",
    },
]


async def _open_wda_url(wda_port: int, url: str) -> bool:
    base = f"http://127.0.0.1:{wda_port}"
    async with httpx.AsyncClient(timeout=8.0) as client:
        sid: str | None = None
        try:
            st = await client.get(f"{base}/status")
            if st.status_code == 200:
                sid = st.json().get("sessionId")
        except Exception:
            pass

        if not sid:
            try:
                cr = await client.post(f"{base}/session", json={"capabilities": {}})
                if cr.status_code == 200:
                    data = cr.json()
                    sid = data.get("sessionId") or (data.get("value") or {}).get("sessionId")
            except Exception:
                pass

        if not sid:
            return False

        resp = await client.post(f"{base}/session/{sid}/url", json={"url": url})
        return resp.status_code == 200


async def execute_ios_quick_action(driver: Any, action_id: str) -> dict[str, Any]:
    action = next((a for a in QUICK_ACTIONS if a["id"] == action_id), None)
    if not action:
        raise ValueError(f"Nieznana szybka akcja: {action_id}")

    if "bundle_id" in action:
        ok = await driver.activate_app(action["bundle_id"])
        return {"ok": bool(ok), "action_id": action_id, "label": action["label"]}

    url = action.get("url", "")
    opened = False
    if url and hasattr(driver, "wda_port"):
        try:
            opened = await _open_wda_url(driver.wda_port, url)
        except Exception:
            opened = False

    if not opened and action.get("fallback_bundle"):
        opened = await driver.activate_app(action["fallback_bundle"])

    return {"ok": bool(opened), "action_id": action_id, "label": action["label"]}


recording_manager = ScreenRecordingManager()
