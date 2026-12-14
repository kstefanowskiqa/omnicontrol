<div align="center">

# OmniControl

**All-in-one Windows desktop workspace for iOS & Android data rescue, USB diagnostics, local backups, and live screen control.**

Built with **Tauri v2**, **React**, and a self-contained **FastAPI** device engine — no iCloud, no subscription, no manual Python setup required.

<p>
  <a href="https://github.com/kstefanowskiqa/omnicontrol/releases/latest">
    <img src="https://img.shields.io/github/v/release/kstefanowskiqa/omnicontrol?style=for-the-badge&color=0a84ff&label=Release" alt="Latest Release" />
  </a>
  <a href="https://github.com/kstefanowskiqa/omnicontrol/releases">
    <img src="https://img.shields.io/github/downloads/kstefanowskiqa/omnicontrol/total?style=for-the-badge&color=10b981&label=Downloads" alt="Total Downloads" />
  </a>
  <a href="https://github.com/kstefanowskiqa/omnicontrol/commits/main">
    <img src="https://img.shields.io/github/last-commit/kstefanowskiqa/omnicontrol?style=for-the-badge&color=6366f1&label=Last%20Commit" alt="Last Commit" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/github/license/kstefanowskiqa/omnicontrol?style=for-the-badge&color=f59e0b&label=License" alt="MIT License" />
  </a>
</p>

<p>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Windows x64" />
  <img src="https://img.shields.io/badge/Devices-iOS%20%26%20Android-22c55e?style=flat-square&logo=apple&logoColor=white" alt="iOS & Android" />
  <img src="https://img.shields.io/badge/UI%20Languages-EN%20%7C%20PL-38bdf8?style=flat-square" alt="Languages EN PL" />
  <img src="https://img.shields.io/badge/UI%20Scaling-90%25--140%25%20Independent-a855f7?style=flat-square" alt="UI Scaling" />
  <img src="https://img.shields.io/github/repo-size/kstefanowskiqa/omnicontrol?style=flat-square&color=64748b&label=Repo%20Size" alt="Repo Size" />
</p>

<p>
  <img src="https://img.shields.io/badge/Tauri-v2-FFC131?style=flat-square&logo=tauri&logoColor=black" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/Rust-Edition%202024-DEA584?style=flat-square&logo=rust&logoColor=black" alt="Rust" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5%2F6-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind%20CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Python-FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
</p>

<p>
  <a href="#-current-status--module-matrix">Status Matrix</a> •
  <a href="#-key-features">Features</a> •
  <a href="#-download--install">Download</a> •
  <a href="#-architecture">Architecture</a> •
  <a href="#-building-from-source">Build from Source</a> •
  <a href="#-faq--troubleshooting">FAQ</a>
</p>

</div>

---

## Overview

**OmniControl** combines two workflows in a single native Windows desktop app:

1. **Zero-Setup USB Data Rescue (No WDA / No Sideloadly):** Extract Camera Roll photos & videos (`HEIC → JPG`), create or restore local iPhone backups, inspect encrypted backups offline (Contacts, SMS/iMessage, Notes, Call History), transfer app documents via HouseArrest, pull Android folders over ADB, read live NAND/battery diagnostics, and exit iOS Recovery Mode.
2. **Low-Latency Live Control:** Mirror and control **iOS** via WebDriverAgent (true `1:1` physical millimeter scaling, direct PC keyboard typing, clipboard sync, H.264 `.mp4` screen recording) and **Android** via bundled native `scrcpy` + ADB hardware buttons.

---

## 📊 Current Status & Module Matrix

| Module | Platform | Mode / Requirement | Status |
| :--- | :---: | :--- | :---: |
| **Live USB Diagnostics (SSE)** — NAND, battery health, cycles, wattage, PC drive | iOS / Android | USB only (No WDA) | ![Stable](https://img.shields.io/badge/Status-Stable-10b981?style=flat-square) |
| **Camera Roll Export (`/DCIM`)** — resumable, `Year/Month`, `HEIC → JPG` | iOS | USB only (No WDA) | ![Stable](https://img.shields.io/badge/Status-Stable-10b981?style=flat-square) |
| **Local Backups & Restore** — full/incremental, encryption toggle, `backup2` | iOS | USB only (No WDA) | ![Stable](https://img.shields.io/badge/Status-Stable-10b981?style=flat-square) |
| **Offline Backup Explorer** — `Manifest.db`, Keybag decrypt, VCF/HTML/CSV/TXT | iOS | Offline / Local | ![Stable](https://img.shields.io/badge/Status-Stable-10b981?style=flat-square) |
| **App Files Manager (HouseArrest)** — browse, download & upload PC → iPhone | iOS | USB only (No WDA) | ![Stable](https://img.shields.io/badge/Status-Stable-10b981?style=flat-square) |
| **Recovery Mode & Broken-Screen Wizard** — Exit Recovery + VoiceOver/USB guide | iOS | USB only (No WDA) | ![Stable](https://img.shields.io/badge/Status-Stable-10b981?style=flat-square) |
| **Live Screen Control & MP4 Recording** — MJPEG, `1:1` mm, `ffmpeg`, Quick Actions | iOS | WebDriverAgent | ![Stable](https://img.shields.io/badge/Status-Stable-10b981?style=flat-square) |
| **ADB Fast Pull** — `/DCIM`, `/Download`, `/Pictures`, WhatsApp/Telegram/Signal | Android | USB Debugging (ADB) | ![Stable](https://img.shields.io/badge/Status-Stable-10b981?style=flat-square) |
| **Native `scrcpy` Control & ADB Controls** — 60/90 FPS, screen-off, PNG capture | Android | Bundled `scrcpy` | ![Stable](https://img.shields.io/badge/Status-Stable-10b981?style=flat-square) |
| **Independent UI Scaling (`90%–140%`) & `EN / PL` i18n** | Desktop | Built-in | ![Stable](https://img.shields.io/badge/Status-Stable-10b981?style=flat-square) |
| **Standalone Windows NSIS Installer (`x64`)** — bundled engine & tools | Windows | `v1.0.0` Release | ![Bundled](https://img.shields.io/badge/Installer-v1.0.0%20Ready-0a84ff?style=flat-square) |
| **macOS & Linux Packaging / Wireless ADB Pairing UI** | Cross-platform | Future milestones | ![Planned](https://img.shields.io/badge/Status-Planned-64748b?style=flat-square) |

---

## ✨ Key Features

### iOS — Data Rescue & Diagnostics (No WDA Required)
* **Live SSE Diagnostics:** Streams real-time step-by-step telemetry for physical APFS/NAND free blocks, battery charge level, charging adapter wattage, cell health %, cycle count, temperature, and free space on target PC drives.
* **Fast `/DCIM` Photo & Video Export:** Resumable USB transfers with media filtering (All / Photos / Videos), automatic `YYYY / YYYY-MM` sorting, and optional `HEIC → JPG` conversion via `pillow-heif` for native Windows viewing.
* **Encrypted & Unencrypted Backups:** Manage iPhone backup encryption (required to include Wi-Fi passwords, Keychain, and Health data), run incremental or full backups, and restore directly via `backup2 restore`.
* **Offline Backup Explorer:** Open local backups even without a connected phone. Decrypts password-protected backups in memory (passwords are never stored on disk) and exports:
  * **Contacts** → `.vcf` (Android/Google import-ready) & `.csv`
  * **SMS / iMessage** → standalone `.html` chat view & `.csv`
  * **Notes** → `.html` & `.txt`
  * **Call History** → `.csv`
* **App Files (HouseArrest):** Browse `Documents` folders of apps with USB File Sharing enabled, download files/directories to PC, or upload files straight back to the iPhone.
* **Broken-Screen & Recovery Support:** Built-in Preflight check for Apple USB drivers, one-click Exit Recovery Mode, and an interactive broken-screen unlock/trust guide.

### iOS — Live Control (WebDriverAgent)
* **True `1:1 (mm)` or Fit-to-Window Viewport:** Display your iPhone at calibrated physical millimeter dimensions or scaled to window height, with touch ripple feedback, mouse drag/swipe, wheel scroll, direct PC keyboard typing, clipboard paste, and customizable hotkeys.
* **Native MP4 Screen Recording:** Capture the live MJPEG stream directly to H.264 `.mp4` using bundled `ffmpeg`.
* **WDA Toolbar & App Switcher:** Launch key iOS Settings panes or system apps in one click, and view or force-close running apps.

### Android — ADB & `scrcpy`
* **Live ADB Telemetry:** Reads `/data` storage usage, battery level, charging state, and device temperature.
* **Resumable ADB File Export:** Pull `/DCIM`, `/Download`, `/Pictures`, and messenger media (WhatsApp, Telegram, Messenger, Signal) while preserving modification timestamps and sorting into `Year / Month` folders.
* **Configurable `scrcpy` Launcher:** Adjust resolution, FPS (`30/60/90`), bitrate, stay-awake, physical screen-off, and audio forwarding — plus one-click ADB hardware buttons (Back, Home, Recents, Volume, Wake/Sleep) and PNG screenshots.

### Desktop Ergonomics
* **Independent UI Scaling (`90%–140%`):** Adjust interface readability via header controls, Settings slider, or `Ctrl +` / `Ctrl -` / `Ctrl 0` — completely isolated from the phone `Viewport` so `1:1` sizing and touch coordinate mapping remain exact.
* **Instant Bilingual UI (`EN / PL`):** Switch between English and Polish on the fly without restarting, leaving personal device data untouched.

---

## 📦 Download & Install

1. Download **`OmniControl_1.0.0_x64-setup.exe`** from the **[Latest Release](https://github.com/kstefanowskiqa/omnicontrol/releases/latest)**.
2. Run the NSIS installer (per-user install — no admin privileges required to install) and launch **OmniControl** from the Start Menu or Desktop shortcut.
3. **Device prerequisites:**
   * **iOS:** Install **Apple Devices** from Microsoft Store (or **iTunes for Windows**) so Windows provides the Apple Mobile Device USB driver.
   * **Android:** Enable **USB Debugging** under *Settings → Developer Options* and approve the computer prompt on your phone screen.

> **Where are my files saved?**  
> In installed mode, configuration and logs are stored in `%APPDATA%\com.omnicontrol.app\`, while exported photos, backups, recordings, and screenshots default to `%USERPROFILE%\OmniControl\` (fully customizable in *Settings → Files & Backups*).

---

## 🏗 Architecture

```text
┌──────────────────────────────────────────────────────────────────────┐
│                   Tauri v2 Desktop Shell (Rust)                      │
│  • Auto-starts bundled omnicontrol-backend.exe (CREATE_NO_WINDOW)    │
│  • Cleanly shuts down engine, USB tunnels & scrcpy on window exit    │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ HTTP / SSE (127.0.0.1:17420)
┌───────────────────────────────▼──────────────────────────────────────┐
│            React 19 + TypeScript + Tailwind CSS v4 UI                │
│  • Isolated 1:1 Viewport (scale 1.0) + independent .ui-scaled Chrome │
│  • Live EN / PL localization & customizable keyboard shortcuts       │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────┐
│         Bundled Python Engine (FastAPI + PyInstaller --onedir)       │
│  • iOS: pymobiledevice3, iproxy, pillow-heif, ffmpeg (H.264 MP4)     │
│  • Android: bundled adb.exe & scrcpy.exe                             │
└──────────────────────────────────────────────────────────────────────┘
```

<details>
<summary><strong>Project Directory Layout</strong></summary>

```text
omnicontrol/
├── backend/                     # FastAPI engine, iOS & Android drivers, Backup Explorer
│   ├── core/
│   │   ├── drivers/             # ios_driver, ios_services, android_driver
│   │   ├── android_services.py  # scrcpy lifecycle + resumable ADB pull
│   │   ├── backup_explorer.py   # Manifest.db + Keybag decryption + exporters
│   │   ├── device_health.py     # SSE live diagnostics (NAND, battery, disks)
│   │   ├── house_arrest.py      # iOS App Files (download & upload)
│   │   ├── photo_processor.py   # Year/Month sorting + HEIC -> JPG
│   │   ├── runtime_paths.py     # DEV vs FROZEN (.exe) path resolution
│   │   ├── screen_recorder.py   # MJPEG -> H.264 MP4 via ffmpeg
│   │   └── settings_store.py    # Atomic config.json persistence
│   ├── engine_entry.py          # PyInstaller entry point + internal CLI dispatcher
│   ├── main.py                  # FastAPI API routes
│   ├── omnicontrol_engine.spec  # PyInstaller --onedir specification
│   └── build_engine.py          # Engine build + Tauri resource bundler
├── desktop/                     # Tauri v2 + React frontend
│   ├── src/                     # Components, API client, i18n, shortcuts
│   └── src-tauri/               # Rust sidecar supervisor & NSIS bundle config
├── start.ps1                    # Local dev launcher (Python + Tauri dev)
└── build_release.ps1            # One-command release pipeline (Engine + NSIS .exe)
```

</details>

---

## 🛠 Building from Source

### Prerequisites (Windows x64)
* **Python 3.11+** (tested on Python 3.14)
* **Node.js 20+** and **npm**
* **Rust toolchain** (`rustup` / `cargo`) + **Microsoft C++ Build Tools**
* **Optional runtime binaries** placed locally before running a release build:
  * `bin/` — `iproxy.exe` + libimobiledevice DLLs (faster native USB tunneling; automatically falls back to Python tunneling if omitted)
  * `tools/scrcpy/` — `scrcpy.exe` & `adb.exe` from [Genymobile/scrcpy](https://github.com/Genymobile/scrcpy/releases)

### 1. Clone & Setup Backend
```powershell
git clone https://github.com/kstefanowskiqa/omnicontrol.git
cd omnicontrol\backend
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

The signed-structure NSIS installer and its **SHA-256** checksum are output to `desktop\src-tauri\target\release\bundle\nsis\`.

---

## ❓ FAQ & Troubleshooting

<details>
<summary><strong>Windows SmartScreen warns that the installer is from an unknown publisher</strong></summary>

Open-source releases without a paid EV code-signing certificate trigger Windows SmartScreen by default. You can verify the installer integrity against the **SHA-256 checksum** published on the Release page (`Get-FileHash .\OmniControl_1.0.0_x64-setup.exe -Algorithm SHA256`), or build the binary directly from source using `build_release.ps1`.

</details>

<details>
<summary><strong>My iPhone is not detected over USB</strong></summary>

Install **Apple Devices** from the Microsoft Store (or iTunes for Windows), unlock the iPhone, and tap **Trust** when prompted. OmniControl's built-in **Preflight** banner will automatically alert you if the Apple Mobile Device Service is missing or stopped.

</details>

<details>
<summary><strong>Do I need WebDriverAgent / Sideloadly to recover photos or backups?</strong></summary>

No. Diagnostics, `/DCIM` photo/video export, local backups, Backup Explorer, App Files, and Recovery Mode exit all work over plain USB without WebDriverAgent or Developer Mode. WebDriverAgent is only required for live iOS screen mirroring and touch control.

</details>

---

## 📄 License

Distributed under the **[MIT License](LICENSE)**.  
Third-party tools bundled in release binaries (`scrcpy`, `adb`, `ffmpeg`, `libimobiledevice`/`iproxy`, `pymobiledevice3`) remain subject to their respective open-source licenses.
