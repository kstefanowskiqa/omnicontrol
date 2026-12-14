import ctypes
from ctypes import wintypes
import os
import pathlib
import subprocess

HWND_TOPMOST = wintypes.HWND(-1)
HWND_NOTOPMOST = wintypes.HWND(-2)
SWP_NOMOVE = 0x0002
SWP_NOSIZE = 0x0001
SWP_NOACTIVATE = 0x0010


def set_window_always_on_top(title_exact: str, enabled: bool) -> bool:
    """Ustawia flagę Always-on-Top okna aplikacji na Windows przez Win32 API."""
    if os.name != "nt":
        return False
    try:
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

        user32.IsWindowVisible.argtypes = [wintypes.HWND]
        user32.IsWindowVisible.restype = wintypes.BOOL
        user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
        user32.GetWindowTextLengthW.restype = ctypes.c_int
        user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
        user32.GetWindowTextW.restype = ctypes.c_int
        user32.SetWindowPos.argtypes = [
            wintypes.HWND,
            wintypes.HWND,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_uint,
        ]
        user32.SetWindowPos.restype = wintypes.BOOL

        matched: list[int] = []

        def _cb(hwnd, _lparam):
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            if buf.value.strip() == title_exact:
                matched.append(hwnd)
            return True

        cb = WNDENUMPROC(_cb)
        user32.EnumWindows(cb, 0)

        if not matched:
            return False

        flag = HWND_TOPMOST if enabled else HWND_NOTOPMOST
        ok_any = False
        for hwnd in matched:
            if user32.SetWindowPos(hwnd, flag, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE):
                ok_any = True
        return ok_any
    except Exception:
        return False


def copy_image_to_clipboard(image_path: pathlib.Path) -> bool:
    """Kopiuje plik graficzny PNG do schowka Windows bez dodatkowych zależności."""
    if os.name != "nt" or not image_path.is_file():
        return False
    escaped = str(image_path).replace("'", "''")
    ps_cmd = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "Add-Type -AssemblyName System.Drawing; "
        f"$img = [System.Drawing.Image]::FromFile('{escaped}'); "
        "try { [System.Windows.Forms.Clipboard]::SetImage($img) } "
        "finally { $img.Dispose() }"
    )
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_cmd],
            capture_output=True,
            timeout=10,
            creationflags=creationflags,
            check=False,
        )
        return proc.returncode == 0
    except Exception:
        return False


def pick_folder_dialog(initial_dir: str | None = None, description: str = "Wybierz folder") -> str | None:
    """Otwiera natywne okno wyboru folderu Windows (zawsze na wierzchu)."""
    if os.name != "nt":
        return None
    init_escaped = (initial_dir or "").replace("'", "''")
    desc_escaped = description.replace("'", "''")
    ps_cmd = (
        "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); "
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$owner = New-Object System.Windows.Forms.Form; "
        "$owner.TopMost = $true; "
        "$dlg = New-Object System.Windows.Forms.FolderBrowserDialog; "
        f"$dlg.Description = '{desc_escaped}'; "
        "$dlg.ShowNewFolderButton = $true; "
        + (f"if (Test-Path '{init_escaped}') {{ $dlg.SelectedPath = '{init_escaped}' }}; " if init_escaped else "")
        + "if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }; "
        "$owner.Dispose()"
    )
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-Command", ps_cmd],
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


def dir_stats(path: pathlib.Path) -> tuple[int, float]:
    """Zwraca (liczba_plików, rozmiar_MB) dla katalogu."""
    if not path.exists():
        return 0, 0.0
    count = 0
    total = 0
    for root, _, files in os.walk(path):
        for name in files:
            count += 1
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return count, round(total / (1024 * 1024), 1)


def read_tail_lines(path: pathlib.Path, max_lines: int = 60) -> list[str]:
    if not path.is_file():
        return []
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
        lines = [ln.rstrip() for ln in text.splitlines() if ln.strip()]
        return lines[-max_lines:]
    except Exception:
        return []


def try_clear_file(path: pathlib.Path) -> bool:
    if not path.is_file():
        return True
    try:
        with open(path, "r+", encoding="utf-8", errors="replace") as fh:
            fh.truncate(0)
        return True
    except OSError:
        return False