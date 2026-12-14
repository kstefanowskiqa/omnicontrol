import argparse
import ctypes
import subprocess
import sys
import time

SYNCHRONIZE = 0x00100000
WAIT_OBJECT_0 = 0x00000000


def _kill_tree(pid: int) -> None:
    try:
        subprocess.run(
            ["taskkill", "/PID", str(pid), "/T", "/F"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    except Exception:
        pass


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--parent-pid", type=int, required=True)
    args = parser.parse_args()

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.argtypes = [ctypes.c_uint32, ctypes.c_int, ctypes.c_uint32]
    kernel32.OpenProcess.restype = ctypes.c_void_p
    kernel32.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
    kernel32.WaitForSingleObject.restype = ctypes.c_uint32
    kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
    kernel32.CloseHandle.restype = ctypes.c_int

    parent_handle = kernel32.OpenProcess(SYNCHRONIZE, 0, args.parent_pid)
    if not parent_handle:
        return

    from core.runtime_paths import pymobile_cmd
    proc = subprocess.Popen(pymobile_cmd("remote", "tunneld"))
    try:
        while proc.poll() is None:
            res = kernel32.WaitForSingleObject(parent_handle, 500)
            if res == WAIT_OBJECT_0:
                _kill_tree(proc.pid)
                break
            time.sleep(0.05)
    finally:
        if proc.poll() is None:
            _kill_tree(proc.pid)
        kernel32.CloseHandle(parent_handle)


if __name__ == "__main__":
    main()