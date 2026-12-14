import os
import pathlib
import sys

IS_FROZEN = bool(getattr(sys, "frozen", False))


def get_work_dir() -> pathlib.Path:
    """Katalog roboczy procesu backendu (backend/ w DEV, katalog .exe w FROZEN)."""
    if IS_FROZEN:
        return pathlib.Path(sys.executable).resolve().parent
    return pathlib.Path(__file__).resolve().parents[1]


def get_resources_dir() -> pathlib.Path:
    """Katalog zasobów tylko-do-odczytu (bin/iproxy.exe, tools/scrcpy/)."""
    env_res = os.environ.get("OMNICONTROL_RESOURCES_DIR", "").strip()
    if env_res:
        p = pathlib.Path(env_res)
        if p.exists():
            return p

    if IS_FROZEN:
        exe_dir = pathlib.Path(sys.executable).resolve().parent
        meipass = getattr(sys, "_MEIPASS", None)
        candidates = [exe_dir, exe_dir.parent]
        if meipass:
            candidates.append(pathlib.Path(meipass))
        for cand in candidates:
            if (cand / "bin").is_dir() or (cand / "tools").is_dir():
                return cand
        return exe_dir.parent

    return pathlib.Path(__file__).resolve().parents[2]


def get_data_dir() -> pathlib.Path:
    """Zapisywalny katalog danych użytkownika (backups, photos, screenshots, recordings, app_files)."""
    env_data = os.environ.get("OMNICONTROL_DATA_DIR", "").strip()
    if env_data:
        return pathlib.Path(env_data)

    if IS_FROZEN:
        return pathlib.Path.home() / "OmniControl"

    return pathlib.Path(__file__).resolve().parents[2]


def get_config_dir() -> pathlib.Path:
    """Katalog na config.json."""
    env_cfg = os.environ.get("OMNICONTROL_CONFIG_DIR", "").strip()
    if env_cfg:
        return pathlib.Path(env_cfg)

    if IS_FROZEN:
        local_app = os.environ.get("LOCALAPPDATA", "").strip()
        if local_app:
            return pathlib.Path(local_app) / "OmniControl"
        return pathlib.Path.home() / "OmniControl"

    return pathlib.Path(__file__).resolve().parents[2]


def get_config_path() -> pathlib.Path:
    return get_config_dir() / "config.json"


def get_logs_dir() -> pathlib.Path:
    if IS_FROZEN:
        logs = get_config_dir() / "logs"
        logs.mkdir(parents=True, exist_ok=True)
        return logs
    return pathlib.Path(__file__).resolve().parents[1]


def get_bin_dir() -> pathlib.Path:
    return get_resources_dir() / "bin"


def get_tools_dir() -> pathlib.Path:
    return get_resources_dir() / "tools"


def pymobile_cmd(*args: str) -> list[str]:
    """Zwraca komendę uruchamiającą CLI pymobiledevice3 (działa w DEV i w spakowanym .exe)."""
    if IS_FROZEN:
        return [sys.executable, "--pymobile", *args]
    return [sys.executable, "-m", "pymobiledevice3", *args]


def tunneld_watchdog_launch_spec(parent_pid: int) -> tuple[str, str, str]:
    """Zwraca (file_path, argument_list_str, working_dir) do wywołania Start-Process -Verb RunAs."""
    exe = str(pathlib.Path(sys.executable).resolve())
    workdir = str(get_work_dir())
    if IS_FROZEN:
        return exe, f"--tunneld-watchdog --parent-pid {parent_pid}", workdir
    script = str(get_work_dir() / "tunneld_watchdog.py")
    return exe, f'"{script}" --parent-pid {parent_pid}', workdir
