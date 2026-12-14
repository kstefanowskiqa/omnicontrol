# OmniControl

**OmniControl** is a Windows desktop application for managing, rescuing data from, and controlling **iOS** and **Android** devices over USB — built with **Tauri v2 (Rust + React + TypeScript + Tailwind CSS)** and a bundled **Python (FastAPI)** device engine.

Designed for both everyday phone control and **broken-screen data recovery**, OmniControl lets you extract photos, backups, contacts, messages, notes, and app files directly over USB without needing iCloud or WebDriverAgent, while also offering live mirroring and control when you want it.

---

## Key Features

### iOS — Data Rescue & Diagnostics (No WDA required)
* **Live USB Diagnostics (SSE):** Real-time readout of physical NAND free space, battery level, charging wattage, battery health %, cycle count, temperature, and target PC drive space.
* **Fast Camera Roll Export (`/DCIM`):** Resumable export of original photos & videos with optional `Year / Year-Month` folder organization and `HEIC → JPG` conversion for Windows.
* **Local iPhone Backups:** Full or incremental USB backups, backup encryption management (for Wi-Fi passwords, Keychain & Health data), and restore support (`backup2 restore`).
* **Offline Backup Explorer:** Browse and decrypt password-protected `Manifest.db` backups (Keybag decryption in RAM only) and export **Contacts** (`.vcf`, `.csv`), **SMS / iMessage** (`.html`, `.csv`), **Notes** (`.html`, `.txt`), and **Call History** (`.csv`).
* **App Files (HouseArrest):** Browse, download, and upload files directly to iOS apps that support USB File Sharing.
* **Recovery Mode & Broken-Screen Wizard:** Detects devices stuck in Recovery Mode with a one-click Exit Recovery command, plus a step-by-step guide for unlocking and trusting PCs when touch or display is damaged.

### iOS — Live Screen Control (WebDriverAgent)
* **Live MJPEG Mirroring:** Low-latency screen preview with `Real 1:1 (mm)` physical sizing or `Fit to Window` mode, mouse tap/swipe/scroll, direct PC keyboard typing, clipboard paste, and customizable shortcuts.
* **MP4 Screen Recording:** One-click H.264 `.mp4` recording directly from the WDA stream via bundled `ffmpeg`.
* **Quick Actions & App Switcher:** Launch key iOS Settings screens or system apps and switch/force-close running apps.

### Android — ADB & scrcpy
* **Live ADB Diagnostics:** Internal storage (`/data`), battery status, temperature, and PC disk space checks.
* **Fast Resumable File Pull:** Export `/DCIM`, `/Download`, `/Pictures`, and messenger folders (WhatsApp, Telegram, Messenger, Signal) with optional `Year / Month` sorting.
* **Native `scrcpy` Control:** Launch `scrcpy` with configurable resolution, FPS, bitrate, stay-awake, screen-off, and audio toggles, plus quick ADB hardware buttons and PNG screenshots.

### Desktop Ergonomics
* **Independent UI Scaling (`90%–140%`):** Scale toolbars, cards, and modals (`Ctrl +`, `Ctrl -`, `Ctrl 0`, header controls, or Settings) without affecting the physical `1:1` phone viewport or touch coordinates.
* **Bilingual Interface (`PL / EN`):** Instant switching between English and Polish.
* **Self-Contained Windows Installer:** Ships as a single NSIS setup executable with an auto-managed background engine — no manual Python setup required for end users.

---

## Download & Install (Windows)

1. Go to the **[Releases](https://github.com/kstefanowskiqa/omnicontrol/releases)** page and download the latest `OmniControl_1.0.0_x64-setup.exe`.
2. Run the installer and launch **OmniControl** from the Start Menu or Desktop shortcut.
3. For **iOS devices**, make sure **Apple Devices** (from Microsoft Store) or **iTunes for Windows** is installed so Windows provides the Apple Mobile Device USB driver.
4. For **Android devices**, enable **USB Debugging** in *Developer Options* and approve the computer on your phone screen.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Desktop Shell** | Tauri v2, Rust, NSIS Windows Installer |
| **Frontend** | React 19, TypeScript, Tailwind CSS v4, Vite, Lucide Icons |
| **Backend Engine** | Python 3, FastAPI, Uvicorn, Pydantic, PyInstaller (`--onedir`) |
| **Device Tooling** | `pymobiledevice3`, `iproxy`, `pillow-heif`, `imageio-ffmpeg`, `adb`, `scrcpy` |

---

## Project Structure

```text
omnicontrol/
├── backend/                  # FastAPI engine, iOS & Android drivers, Backup Explorer
│   ├── core/
│   │   ├── drivers/          # ios_driver, ios_services, android_driver
│   │   ├── android_services.py
│   │   ├── backup_explorer.py
│   │   ├── device_health.py
│   │   ├── house_arrest.py
│   │   ├── photo_processor.py
│   │   ├── runtime_paths.py  # DEV vs FROZEN (.exe) path resolution
│   │   ├── screen_recorder.py
│   │   └── settings_store.py
│   ├── engine_entry.py       # PyInstaller entry point + CLI dispatcher
│   ├── main.py               # FastAPI routes
│   ├── omnicontrol_engine.spec
│   └── build_engine.py       # Packages engine & prepares Tauri resources
├── desktop/                  # Tauri v2 + React frontend
│   ├── src/
│   └── src-tauri/
├── start.ps1                 # Local development launcher
└── build_release.ps1         # Full release pipeline (PyInstaller + Tauri NSIS)
```

---

## Building from Source (Windows)

### Prerequisites
* **Python 3.11+**
* **Node.js 20+** and **npm**
* **Rust toolchain** (`rustup` / `cargo`) and Microsoft C++ Build Tools
* Optional runtime binaries placed locally before building a release:
  * `bin/` — `iproxy.exe` and libimobiledevice DLLs (for native iOS USB tunneling; falls back to Python tunneling if omitted)
  * `tools/scrcpy/` — `scrcpy.exe` and `adb.exe` (from [Genymobile/scrcpy](https://github.com/Genymobile/scrcpy/releases))

### 1. Setup Backend
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\pip install fastapi uvicorn httpx pydantic pymobiledevice3 pillow pillow-heif imageio-ffmpeg python-multipart pyinstaller
```

### 2. Setup Frontend
```powershell
cd ..\desktop
npm install
```

### 3. Run in Development Mode
```powershell
cd ..
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

### 4. Build Standalone Windows Installer (`.exe`)
```powershell
powershell -ExecutionPolicy Bypass -File .\build_release.ps1
```
The installer will be generated in `desktop/src-tauri/target/release/bundle/nsis/`.

---

## License

Licensed under the [MIT License](LICENSE). Third-party tools bundled in releases (`scrcpy`, `adb`, `ffmpeg`, `libimobiledevice`/`iproxy`) remain subject to their respective open-source licenses.
