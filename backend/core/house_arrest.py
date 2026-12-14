import asyncio
from collections import deque
from datetime import datetime
import inspect
import os
import pathlib
import posixpath
import re
from typing import Any

from core.runtime_paths import get_data_dir

ROOT_DIR = get_data_dir()
APP_FILES_DIR = ROOT_DIR / "app_files"


async def _maybe_await(value: Any) -> Any:
    if inspect.isawaitable(value):
        return await value
    return value


async def _call_nonblocking(fn: Any, *args: Any, **kwargs: Any) -> Any:
    if inspect.iscoroutinefunction(fn):
        return await fn(*args, **kwargs)
    res = await asyncio.to_thread(fn, *args, **kwargs)
    if inspect.isawaitable(res):
        return await res
    return res


def _extract_mtime_iso(val: Any) -> tuple[float | None, str | None]:
    if val is None:
        return None, None
    ts: float | None = None
    if isinstance(val, datetime):
        ts = val.timestamp()
    else:
        try:
            num = float(val)
            if num > 1e14:
                num /= 1e9
            elif num > 1e11:
                num /= 1e3
            if num > 0:
                ts = num
        except (TypeError, ValueError):
            ts = None
    if ts is None:
        return None, None
    try:
        return ts, datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M")
    except (OSError, OverflowError, ValueError):
        return None, None


def _normalize_remote_path(raw: str) -> str:
    cleaned = (raw or "/Documents").replace("\\", "/").strip()
    if not cleaned.startswith("/"):
        cleaned = "/" + cleaned
    norm = posixpath.normpath(cleaned)
    if norm in (".", ""):
        return "/"
    return norm


def _safe_local_name(name: str, fallback: str = "app") -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", (name or "").strip()).strip(". ")
    return cleaned[:80] or fallback


async def _open_house_arrest(lockdown: Any, bundle_id: str, documents_only: bool = True) -> tuple[Any, bool]:
    """Otwiera usługę HouseArrest w wersji async (pymobiledevice3 5+) lub sync."""
    from pymobiledevice3.services.house_arrest import HouseArrestService

    if hasattr(HouseArrestService, "create") and callable(getattr(HouseArrestService, "create")):
        ha = await _maybe_await(
            HouseArrestService.create(
                lockdown=lockdown,
                bundle_id=bundle_id,
                documents_only=documents_only,
            )
        )
        return ha, True

    ha = await asyncio.to_thread(
        HouseArrestService,
        lockdown=lockdown,
        bundle_id=bundle_id,
        documents_only=documents_only,
    )
    return ha, False


async def _close_service(svc: Any) -> None:
    if svc is None:
        return
    try:
        if hasattr(svc, "close") and callable(getattr(svc, "close")):
            await _maybe_await(svc.close())
        elif hasattr(svc, "__aexit__"):
            await svc.__aexit__(None, None, None)
        elif hasattr(svc, "__exit__"):
            svc.__exit__(None, None, None)
    except Exception:
        pass


async def list_file_sharing_apps(udid: str, include_all: bool = False) -> list[dict[str, Any]]:
    """Zwraca listę aplikacji użytkownika z włączonym udostępnianiem plików USB (File Sharing)."""
    from pymobiledevice3.lockdown import create_using_usbmux
    from pymobiledevice3.services.installation_proxy import InstallationProxyService

    lockdown = None
    ip = None
    try:
        lockdown = await _call_nonblocking(create_using_usbmux, serial=udid, autopair=False)
        ip = InstallationProxyService(lockdown=lockdown)
        if hasattr(ip, "__aenter__"):
            await ip.__aenter__()

        try:
            apps = await _call_nonblocking(ip.get_apps, application_type="User")
        except TypeError:
            apps = await _call_nonblocking(ip.get_apps)

        result: list[dict[str, Any]] = []
        if isinstance(apps, dict):
            for bid, meta in apps.items():
                if not isinstance(meta, dict):
                    continue
                if meta.get("ApplicationType") not in (None, "User"):
                    continue
                sharing = bool(
                    meta.get("UIFileSharingEnabled")
                    or meta.get("LSSupportsOpeningDocumentsInPlace")
                )
                if not include_all and not sharing:
                    continue
                name = str(
                    meta.get("CFBundleDisplayName")
                    or meta.get("CFBundleName")
                    or bid.split(".")[-1]
                )
                version = str(meta.get("CFBundleShortVersionString") or meta.get("CFBundleVersion") or "")
                result.append(
                    {
                        "bundle_id": str(bid),
                        "name": name,
                        "version": version,
                        "file_sharing": sharing,
                    }
                )

        result.sort(key=lambda item: (not item["file_sharing"], item["name"].lower()))
        return result
    finally:
        await _close_service(ip)
        await _close_service(lockdown)


async def list_app_files(
    udid: str,
    bundle_id: str,
    remote_path: str = "/Documents",
) -> dict[str, Any]:
    """Listuje pliki i podfoldery w kontenerze Documents wskazanej aplikacji."""
    from pymobiledevice3.lockdown import create_using_usbmux

    target_path = _normalize_remote_path(remote_path)
    lockdown = None
    ha = None
    try:
        lockdown = await _call_nonblocking(create_using_usbmux, serial=udid, autopair=False)
        ha, _ = await _open_house_arrest(lockdown, bundle_id, documents_only=True)

        try:
            names = await _call_nonblocking(ha.listdir, target_path)
        except Exception:
            if target_path != "/":
                target_path = "/"
                names = await _call_nonblocking(ha.listdir, target_path)
            else:
                raise

        entries: list[dict[str, Any]] = []
        for entry in names or []:
            if not entry or entry in (".", ".."):
                continue
            full_remote = posixpath.join(target_path, entry)
            size = 0
            is_dir = False
            mtime_str: str | None = None
            try:
                st = await _call_nonblocking(ha.stat, full_remote)
                if isinstance(st, dict):
                    is_dir = str(st.get("st_ifmt", "")) == "S_IFDIR"
                    size = int(st.get("st_size", 0) or 0)
                    _, mtime_str = _extract_mtime_iso(st.get("st_mtime"))
            except Exception:
                pass

            entries.append(
                {
                    "name": entry,
                    "path": full_remote,
                    "is_dir": is_dir,
                    "size_bytes": size,
                    "modified_at": mtime_str,
                }
            )

        entries.sort(key=lambda item: (not item["is_dir"], item["name"].lower()))
        return {
            "bundle_id": bundle_id,
            "path": target_path,
            "entries": entries,
        }
    finally:
        await _close_service(ha)
        await _close_service(lockdown)


async def _download_single_afc_file(
    ha: Any,
    remote_path: str,
    expected_size: int,
    target_path: pathlib.Path,
    mtime: float | None,
) -> int:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    part_path = target_path.with_name(f"{target_path.name}.part")
    written = 0

    try:
        if expected_size == 0:
            part_path.write_bytes(b"")
        elif hasattr(ha, "fopen") and hasattr(ha, "fread") and hasattr(ha, "fclose"):
            handle = await _call_nonblocking(ha.fopen, remote_path, mode="r")
            try:
                with open(part_path, "wb") as f:
                    while written < expected_size:
                        to_read = min(512 * 1024, expected_size - written)
                        chunk = await _call_nonblocking(ha.fread, handle, to_read)
                        if not chunk:
                            break
                        f.write(chunk)
                        written += len(chunk)
            finally:
                try:
                    await _call_nonblocking(ha.fclose, handle)
                except Exception:
                    pass
        else:
            data = await _call_nonblocking(ha.get_file_contents, remote_path)
            if data is None:
                raise RuntimeError("Pusty odczyt pliku z kontenera aplikacji.")
            part_path.write_bytes(data)
            written = len(data)

        os.replace(part_path, target_path)
        if mtime is not None:
            try:
                os.utime(target_path, (mtime, mtime))
            except OSError:
                pass
        return written
    except Exception:
        part_path.unlink(missing_ok=True)
        raise


async def download_app_file(
    udid: str,
    bundle_id: str,
    remote_path: str,
    app_name: str | None = None,
) -> dict[str, Any]:
    """Pobiera wskazany plik lub cały folder z kontenera Documents aplikacji na dysk PC."""
    from pymobiledevice3.lockdown import create_using_usbmux

    target_remote = _normalize_remote_path(remote_path)
    app_folder_name = _safe_local_name(app_name or bundle_id.split(".")[-1], fallback="app")
    dest_root = APP_FILES_DIR / app_folder_name
    dest_root.mkdir(parents=True, exist_ok=True)

    lockdown = None
    ha = None
    try:
        lockdown = await _call_nonblocking(create_using_usbmux, serial=udid, autopair=False)
        ha, _ = await _open_house_arrest(lockdown, bundle_id, documents_only=True)

        st = await _call_nonblocking(ha.stat, target_remote)
        if not isinstance(st, dict):
            raise RuntimeError("Nie znaleziono wskazanego pliku lub folderu w aplikacji.")

        is_dir = str(st.get("st_ifmt", "")) == "S_IFDIR"
        files_count = 0
        total_bytes = 0

        if not is_dir:
            size = int(st.get("st_size", 0) or 0)
            mtime, _ = _extract_mtime_iso(st.get("st_mtime"))
            rel = target_remote.lstrip("/")
            if rel.startswith("Documents/"):
                rel = rel[len("Documents/"):]
            safe_parts = [_safe_local_name(p, "file") for p in rel.split("/") if p and p not in (".", "..")]
            local_file = dest_root.joinpath(*safe_parts) if safe_parts else (dest_root / "plik")
            total_bytes = await _download_single_afc_file(ha, target_remote, size, local_file, mtime)
            files_count = 1
            saved_path = str(local_file)
            open_folder = str(local_file.parent)
        else:
            rel_base = target_remote.lstrip("/")
            if rel_base == "Documents":
                sub_root = dest_root
            elif rel_base.startswith("Documents/"):
                sub_parts = [_safe_local_name(p, "dir") for p in rel_base[len("Documents/"):].split("/") if p]
                sub_root = dest_root.joinpath(*sub_parts)
            else:
                sub_parts = [_safe_local_name(p, "dir") for p in rel_base.split("/") if p]
                sub_root = dest_root.joinpath(*sub_parts) if sub_parts else dest_root
            sub_root.mkdir(parents=True, exist_ok=True)

            queue: deque[tuple[str, pathlib.Path]] = deque([(target_remote, sub_root)])
            while queue:
                cur_remote, cur_local = queue.popleft()
                entries = await _call_nonblocking(ha.listdir, cur_remote)
                for entry in entries or []:
                    if not entry or entry in (".", ".."):
                        continue
                    child_remote = posixpath.join(cur_remote, entry)
                    try:
                        cst = await _call_nonblocking(ha.stat, child_remote)
                    except Exception:
                        continue
                    if not isinstance(cst, dict):
                        continue
                    safe_entry = _safe_local_name(entry, "item")
                    if str(cst.get("st_ifmt", "")) == "S_IFDIR":
                        next_local = cur_local / safe_entry
                        next_local.mkdir(parents=True, exist_ok=True)
                        queue.append((child_remote, next_local))
                    else:
                        csize = int(cst.get("st_size", 0) or 0)
                        cmtime, _ = _extract_mtime_iso(cst.get("st_mtime"))
                        written = await _download_single_afc_file(
                            ha, child_remote, csize, cur_local / safe_entry, cmtime
                        )
                        total_bytes += written
                        files_count += 1

            saved_path = str(sub_root)
            open_folder = str(sub_root)

        return {
            "ok": True,
            "saved_path": saved_path,
            "folder": open_folder,
            "files_count": files_count,
            "total_bytes": total_bytes,
            "size_mb": round(total_bytes / (1024 * 1024), 2),
        }
    finally:
        await _close_service(ha)
        await _close_service(lockdown)
async def upload_app_file(
    udid: str,
    bundle_id: str,
    local_file: pathlib.Path,
    remote_dir: str = "/Documents",
    filename: str | None = None,
) -> dict[str, Any]:
    """Wysyła plik z komputera PC do wybranego folderu aplikacji (HouseArrest / Documents)."""
    from pymobiledevice3.lockdown import create_using_usbmux

    if not local_file.is_file():
        raise RuntimeError("Plik źródłowy do wysłania nie istnieje.")

    target_dir = _normalize_remote_path(remote_dir or "/Documents")
    clean_name = _safe_local_name(filename or local_file.name, fallback="plik")
    target_remote = posixpath.join(target_dir, clean_name)

    lockdown = None
    ha = None
    try:
        lockdown = await _call_nonblocking(create_using_usbmux, serial=udid, autopair=False)
        ha, _ = await _open_house_arrest(lockdown, bundle_id, documents_only=True)

        total_bytes = local_file.stat().st_size
        written = 0

        if hasattr(ha, "fopen") and hasattr(ha, "fwrite") and hasattr(ha, "fclose"):
            handle = await _call_nonblocking(ha.fopen, target_remote, mode="w")
            try:
                with open(local_file, "rb") as fin:
                    while True:
                        chunk = fin.read(512 * 1024)
                        if not chunk:
                            break
                        await _call_nonblocking(ha.fwrite, handle, chunk)
                        written += len(chunk)
            finally:
                try:
                    await _call_nonblocking(ha.fclose, handle)
                except Exception:
                    pass
        elif hasattr(ha, "set_file_contents"):
            data = await asyncio.to_thread(local_file.read_bytes)
            await _call_nonblocking(ha.set_file_contents, target_remote, data)
            written = len(data)
        else:
            raise RuntimeError("Ta wersja usługi AFC nie obsługuje zapisu plików.")

        return {
            "ok": True,
            "bundle_id": bundle_id,
            "remote_path": target_remote,
            "filename": clean_name,
            "total_bytes": written or total_bytes,
            "size_mb": round((written or total_bytes) / (1024 * 1024), 2),
        }
    finally:
        await _close_service(ha)
        await _close_service(lockdown)
