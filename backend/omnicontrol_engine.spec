# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import (
    collect_all,
    collect_data_files,
    collect_submodules,
    copy_metadata,
)

datas = []
binaries = []
hiddenimports = [
    "main",
    "tunneld_watchdog",
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "python_multipart",
    "multipart",
]

for pkg in ("pymobiledevice3", "pillow_heif", "imageio_ffmpeg"):
    p_datas, p_bins, p_hidden = collect_all(pkg)
    datas += p_datas
    binaries += p_bins
    hiddenimports += p_hidden

for mod in (
    "core",
    "uvicorn",
    "fastapi",
    "starlette",
    "pydantic",
    "httpx",
    "rich._unicode_data",
    "cryptography",
):
    try:
        hiddenimports += collect_submodules(mod)
    except Exception:
        pass

for meta_pkg in ("pymobiledevice3", "imageio-ffmpeg", "pillow-heif", "fastapi", "uvicorn"):
    try:
        datas += copy_metadata(meta_pkg)
    except Exception:
        pass

try:
    datas += collect_data_files("certifi")
except Exception:
    pass

hiddenimports = sorted(set(hiddenimports))

a = Analysis(
    ["engine_entry.py"],
    pathex=[SPECPATH],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["tkinter", "matplotlib", "numpy", "scipy", "pandas", "pytest"],
    noarchive=False,
    optimize=0,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="omnicontrol-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="omnicontrol-backend",
)
