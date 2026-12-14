import os
import pathlib
import shutil
import subprocess
import sys
import time

BACKEND = pathlib.Path(__file__).resolve().parent
ROOT = BACKEND.parent
SPEC = BACKEND / "omnicontrol_engine.spec"
DIST_ENGINE = BACKEND / "dist" / "omnicontrol-backend"
RESOURCES = ROOT / "desktop" / "src-tauri" / "resources"


def _stop_locking_processes() -> None:
    """Zamyka procesy mogące blokować pliki w desktop/src-tauri/resources przed przebudową."""
    if os.name != "nt":
        return
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    for exe_name in ("omnicontrol-backend.exe", "adb.exe", "scrcpy.exe", "iproxy.exe"):
        subprocess.run(
            ["taskkill", "/IM", exe_name, "/F"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=creationflags,
            check=False,
        )
    time.sleep(0.4)


def main() -> None:
    skip_pyinstaller = "--copy-only" in sys.argv

    if not skip_pyinstaller:
        print("[1/2] Budowanie omnicontrol-backend.exe (PyInstaller --onedir)...")
        cmd = [
            sys.executable,
            "-m",
            "PyInstaller",
            "--noconfirm",
            "--clean",
            str(SPEC),
        ]
        proc = subprocess.run(cmd, cwd=str(BACKEND), check=False)
        if proc.returncode != 0:
            raise SystemExit(f"Błąd PyInstaller (kod {proc.returncode})")

    exe_path = DIST_ENGINE / "omnicontrol-backend.exe"
    if not exe_path.is_file():
        raise SystemExit(f"Brak oczekiwanego pliku: {exe_path}")

    print("[2/2] Kompletowanie zasobów w desktop/src-tauri/resources/...")
    _stop_locking_processes()

    if RESOURCES.exists():
        shutil.rmtree(RESOURCES)
    RESOURCES.mkdir(parents=True, exist_ok=True)

    shutil.copytree(DIST_ENGINE, RESOURCES / "engine")

    bin_src = ROOT / "bin"
    if bin_src.is_dir():
        shutil.copytree(bin_src, RESOURCES / "bin")
    else:
        print("Uwaga: brak katalogu bin/")

    scrcpy_src = ROOT / "tools" / "scrcpy"
    if scrcpy_src.is_dir():
        shutil.copytree(scrcpy_src, RESOURCES / "tools" / "scrcpy")
    else:
        print("Uwaga: brak katalogu tools/scrcpy/")

    total_bytes = sum(p.stat().st_size for p in RESOURCES.rglob("*") if p.is_file())
    print(
        f"GOTOWE: {RESOURCES / 'engine' / 'omnicontrol-backend.exe'} "
        f"(łączny rozmiar zasobów: {total_bytes / (1024 * 1024):.1f} MB)"
    )


if __name__ == "__main__":
    main()
