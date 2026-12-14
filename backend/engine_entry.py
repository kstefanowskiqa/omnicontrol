import multiprocessing
import os
import pathlib
import runpy
import sys


def _run_pymobile_dispatch(args: list[str]) -> int:
    sys.argv = ["pymobiledevice3", *args]
    try:
        import pymobiledevice3.__main__ as pm3_main

        fn = getattr(pm3_main, "main", None) or getattr(pm3_main, "cli", None)
        if callable(fn):
            fn()
            return 0
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else (0 if exc.code is None else 1)

    try:
        runpy.run_module("pymobiledevice3", run_name="__main__")
        return 0
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else (0 if exc.code is None else 1)


def _run_tunneld_watchdog(args: list[str]) -> int:
    import tunneld_watchdog

    sys.argv = ["tunneld_watchdog", *args]
    try:
        tunneld_watchdog.main()
        return 0
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else 0


def _run_server() -> None:
    import uvicorn
    import main as app_main

    env_port = os.environ.get("OMNICONTROL_ENGINE_PORT", "").strip()
    port = int(env_port) if env_port.isdigit() else int(app_main.BOOT_ENGINE_PORT)
    uvicorn.run(
        app_main.app,
        host="127.0.0.1",
        port=port,
        log_level="info",
        access_log=False,
    )


def main() -> None:
    multiprocessing.freeze_support()

    # Upewnij się, że katalog backendu jest w sys.path przy uruchomieniu bezpośrednim w trybie DEV
    if not getattr(sys, "frozen", False):
        here = str(pathlib.Path(__file__).resolve().parent)
        if here not in sys.path:
            sys.path.insert(0, here)

    if len(sys.argv) >= 2 and sys.argv[1] == "--pymobile":
        raise SystemExit(_run_pymobile_dispatch(sys.argv[2:]))

    if len(sys.argv) >= 2 and sys.argv[1] == "--tunneld-watchdog":
        raise SystemExit(_run_tunneld_watchdog(sys.argv[2:]))

    _run_server()


if __name__ == "__main__":
    main()
