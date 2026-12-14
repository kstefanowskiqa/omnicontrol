import { useCallback, useEffect, useRef, useState } from "react";
import {
  Archive,
  Files,
  HardDriveDownload,
  Image as ImageIcon,
  PanelLeft,
  RefreshCw,
  Settings,
} from "lucide-react";
import { AndroidWorkspace } from "./components/AndroidWorkspace";
import { AppFilesModal } from "./components/AppFilesModal";
import { BackupExplorerModal } from "./components/BackupExplorerModal";
import { BackupPopover } from "./components/BackupPopover";
import { type HealthLiveState } from "./components/DeviceHealthCard";
import { FloatingControls, type ControlPanel } from "./components/FloatingControls";
import { I18nBridge } from "./components/I18nBridge";
import { PhotosPopover } from "./components/PhotosPopover";
import { RescueState } from "./components/RescueState";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import { Viewport } from "./components/Viewport";
import { WdaToolbar } from "./components/WdaToolbar";
import {
  DEFAULT_APP_SETTINGS,
  cancelAndroidExport,
  cancelBackup,
  cancelPhotosExport,
  captureDeviceScreenshot,
  connectDevice,
  exitRecoveryMode,
  fetchDeviceHealth,
  fetchDeviceServices,
  fetchDevices,
  fetchPreflight,
  fetchSettings,
  openAndroidExportFolder,
  openBackupFolder,
  openPhotosFolder,
  openRecordingsFolder,
  resetSettings,
  sendButton,
  sendText,
  sendTouch,
  startAndroidExport,
  startBackup,
  startPhotosExport,
  startScrcpy,
  startScreenRecording,
  startTunneld,
  startWda,
  stopScrcpy,
  stopScreenRecording,
  streamDeviceHealth,
  updateSettings,
  updateStreamSettings,
  type AndroidExportScope,
  type AppSettings,
  type DeviceHealthInfo,
  type DeviceInfo,
  type DeviceServicesState,
  type HardwareButton,
  type PhotosMediaFilter,
  type PreflightStatus,
  type RestoreServiceState,
  type ScrcpyStartOptions,
  type SettingsPatch,
  type StreamSettings,
} from "./lib/api";
import { DEFAULT_SHORTCUTS, matchesShortcut } from "./lib/shortcuts";
import { setWindowAlwaysOnTop } from "./lib/window";

function mergeSettingsLocal(prev: AppSettings, patch: SettingsPatch): AppSettings {
  return {
    general: patch.general ? { ...prev.general, ...patch.general } : prev.general,
    stream: patch.stream ? { ...prev.stream, ...patch.stream } : prev.stream,
    controls: patch.controls
      ? {
          ...prev.controls,
          ...patch.controls,
          shortcuts: patch.controls.shortcuts
            ? { ...prev.controls.shortcuts, ...patch.controls.shortcuts }
            : prev.controls.shortcuts,
        }
      : prev.controls,
    files: patch.files ? { ...prev.files, ...patch.files } : prev.files,
    ios_engine: patch.ios_engine ? { ...prev.ios_engine, ...patch.ios_engine } : prev.ios_engine,
  };
}

export default function App() {
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [services, setServices] = useState<DeviceServicesState | null>(null);
  const [preflight, setPreflight] = useState<PreflightStatus | null>(null);
  const [deviceHealth, setDeviceHealth] = useState<DeviceHealthInfo | null>(null);
  const [healthLive, setHealthLive] = useState<HealthLiveState | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [exitingRecovery, setExitingRecovery] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const savedLang = localStorage.getItem("omnicontrol_lang");
      if (savedLang === "en" || savedLang === "pl") {
        return {
          ...DEFAULT_APP_SETTINGS,
          general: { ...DEFAULT_APP_SETTINGS.general, language: savedLang },
        };
      }
    } catch {
      // Ignoruj
    }
    return DEFAULT_APP_SETTINGS;
  });
  const [restartRequired, setRestartRequired] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [appFilesOpen, setAppFilesOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [engineOnline, setEngineOnline] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [startingWda, setStartingWda] = useState(false);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [scrcpyBusy, setScrcpyBusy] = useState(false);
  const [activePanel, setActivePanel] = useState<ControlPanel>("none");
  const [backupOpen, setBackupOpen] = useState(false);
  const [photosOpen, setPhotosOpen] = useState(false);
  const [directTyping, setDirectTyping] = useState(true);
  const [hudMessage, setHudMessage] = useState<string | null>(null);

  const pendingTextRef = useRef("");
  const flushingTextRef = useRef(false);
  const hudTimerRef = useRef<number | null>(null);
  const scaleDebounceRef = useRef<number | null>(null);
  const settingsLoadedRef = useRef(false);
  const settingsReqIdRef = useRef(0);
  const healthAbortRef = useRef<AbortController | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const selectedDevice = devices.find((d) => d.id === selectedId) ?? null;

  const showHud = useCallback((msg: string, force = false) => {
    if (!force && !settingsRef.current.general.show_hud) return;
    setHudMessage(msg);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => setHudMessage(null), 1800);
  }, []);

  const flushTypingQueue = useCallback(async (deviceId: string) => {
    if (flushingTextRef.current) return;
    flushingTextRef.current = true;
    try {
      while (pendingTextRef.current.length > 0) {
        const chunk = pendingTextRef.current;
        pendingTextRef.current = "";
        await sendText(deviceId, chunk);
      }
    } finally {
      flushingTextRef.current = false;
    }
  }, []);

  const enqueueText = useCallback(
    (deviceId: string, text: string) => {
      if (!text) return;
      pendingTextRef.current += text;
      void flushTypingQueue(deviceId);
    },
    [flushTypingQueue]
  );

  useEffect(() => {
    pendingTextRef.current = "";
  }, [selectedId]);

  useEffect(() => {
    return () => {
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      if (scaleDebounceRef.current) window.clearTimeout(scaleDebounceRef.current);
      healthAbortRef.current?.abort();
    };
  }, []);

  const refreshDevices = useCallback(async () => {
    try {
      const list = await fetchDevices();
      setEngineOnline(true);
      setDevices(list);
      setSelectedId((curr) => {
        if (curr && list.some((d) => d.id === curr)) return curr;
        return list[0]?.id ?? null;
      });
    } catch {
      setEngineOnline(false);
    }
  }, []);

  const loadSettingsFromBackend = useCallback(async () => {
    try {
      const res = await fetchSettings();
      setSettings(res.settings);
      setRestartRequired(res.restart_required);
      if (!settingsLoadedRef.current) {
        settingsLoadedRef.current = true;
        setSidebarOpen(res.settings.general.sidebar_default_open);
        setDirectTyping(res.settings.controls.direct_typing_on_start);
      }
    } catch {
      // Silnik może jeszcze się uruchamiać
    }
  }, []);

  const refreshPreflight = useCallback(async () => {
    try {
      const pf = await fetchPreflight();
      setPreflight(pf);
    } catch {
      // Silnik może się uruchamiać
    }
  }, []);

  const refreshDeviceHealth = useCallback(async (id: string, deep = false) => {
    healthAbortRef.current?.abort();
    const controller = new AbortController();
    healthAbortRef.current = controller;

    setHealthLoading(true);
    setHealthLive({
      active: true,
      deep,
      label: "Łączenie ze strumieniem diagnostyki...",
      elapsedS: 0,
      completedSteps: [],
    });

    try {
      await streamDeviceHealth(
        id,
        deep,
        (ev) => {
          if (controller.signal.aborted) return;
          if (ev.health) setDeviceHealth(ev.health);
          const done = ev.type === "done" || ev.type === "error";
          setHealthLive({
            active: !done,
            deep: ev.deep,
            label: ev.label,
            elapsedS: ev.elapsed_s,
            completedSteps: ev.completed_steps ?? [],
          });
        },
        controller.signal
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      try {
        const info = await fetchDeviceHealth(id);
        setDeviceHealth(info);
        setHealthLive(null);
      } catch {
        setHealthLive((prev) =>
          prev
            ? {
                ...prev,
                active: false,
                label: err instanceof Error ? err.message : "Błąd pobierania diagnostyki",
              }
            : null
        );
      }
    } finally {
      if (healthAbortRef.current === controller) {
        healthAbortRef.current = null;
        setHealthLoading(false);
      }
    }
  }, []);

  const handleExitRecovery = useCallback(async () => {
    setExitingRecovery(true);
    try {
      const res = await exitRecoveryMode();
      showHud(res.message, true);
      window.setTimeout(() => {
        void refreshPreflight();
        void refreshDevices();
      }, 3000);
    } catch {
      showHud("Nie udało się wysłać polecenia wyjścia z trybu Recovery", true);
    } finally {
      setExitingRecovery(false);
    }
  }, [refreshDevices, refreshPreflight, showHud]);

  useEffect(() => {
    if (engineOnline && !settingsLoadedRef.current) {
      void loadSettingsFromBackend();
    }
    if (engineOnline) {
      void refreshPreflight();
    }
  }, [engineOnline, loadSettingsFromBackend, refreshPreflight]);

  useEffect(() => {
    if (!engineOnline || !selectedDevice) {
      healthAbortRef.current?.abort();
      setDeviceHealth(null);
      setHealthLive(null);
      return;
    }
    if (selectedDevice.state === "locked" || selectedDevice.state === "untrusted") {
      healthAbortRef.current?.abort();
      setDeviceHealth(null);
      setHealthLive(null);
      return;
    }
    void refreshDeviceHealth(selectedDevice.id, false);
  }, [engineOnline, selectedDevice?.id, selectedDevice?.state, refreshDeviceHealth]);

  useEffect(() => {
    void setWindowAlwaysOnTop(settings.general.always_on_top);
  }, [settings.general.always_on_top]);

  useEffect(() => {
    const scale = Math.max(0.9, Math.min(1.4, settings.general.ui_scale ?? 1.1));
    document.documentElement.style.setProperty("--ui-scale", String(scale));
  }, [settings.general.ui_scale]);

  const handleUpdateSettings = useCallback(
    async (patch: SettingsPatch) => {
      const reqId = ++settingsReqIdRef.current;
      setSettings((prev) => mergeSettingsLocal(prev, patch));
      try {
        const res = await updateSettings(patch);
        if (reqId === settingsReqIdRef.current) {
          setSettings(res.settings);
          setRestartRequired(res.restart_required);
        }
        if (patch.stream) {
          void refreshDevices();
        }
      } catch {
        showHud("Nie udało się zapisać ustawień", true);
      }
    },
    [refreshDevices, showHud]
  );

  const handleResetAllSettings = useCallback(async () => {
    try {
      const res = await resetSettings();
      setSettings(res.settings);
      setRestartRequired(res.restart_required);
      setSidebarOpen(res.settings.general.sidebar_default_open);
      setDirectTyping(res.settings.controls.direct_typing_on_start);
      showHud("Przywrócono domyślne ustawienia", true);
      void refreshDevices();
    } catch {
      showHud("Błąd podczas resetowania ustawień", true);
    }
  }, [refreshDevices, showHud]);

  const handleUiScaleChange = useCallback(
    (nextScale: number, notify = true) => {
      const clamped = Math.round(Math.max(0.9, Math.min(1.4, nextScale)) * 100) / 100;
      void handleUpdateSettings({ general: { ui_scale: clamped } });
      if (notify) showHud(`Skala UI: ${Math.round(clamped * 100)}%`);
    },
    [handleUpdateSettings, showHud]
  );

  const handleUiScaleStep = useCallback(
    (delta: number) => {
      const curr = settingsRef.current.general.ui_scale ?? 1.1;
      handleUiScaleChange(curr + delta, true);
    },
    [handleUiScaleChange]
  );

  // Przechwycenie Ctrl + '+' / '-' / '0' dla skali UI (zamiast globalnego zoomu WebView, który zmieniłby ekran telefonu)
  useEffect(() => {
    const onZoomKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        handleUiScaleStep(0.05);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        handleUiScaleStep(-0.05);
      } else if (e.key === "0") {
        e.preventDefault();
        handleUiScaleChange(1.0, true);
      }
    };
    window.addEventListener("keydown", onZoomKey, true);
    return () => window.removeEventListener("keydown", onZoomKey, true);
  }, [handleUiScaleStep, handleUiScaleChange]);

  const handleMonitorScaleChange = useCallback(
    (scale: number) => {
      setSettings((prev) => ({
        ...prev,
        general: { ...prev.general, monitor_scale: scale },
      }));
      if (scaleDebounceRef.current) window.clearTimeout(scaleDebounceRef.current);
      scaleDebounceRef.current = window.setTimeout(() => {
        void handleUpdateSettings({ general: { monitor_scale: scale } });
      }, 220);
    },
    [handleUpdateSettings]
  );

  const refreshServices = useCallback(async (id: string) => {
    try {
      const state = await fetchDeviceServices(id);
      setServices(state);
    } catch {
      // Ignoruj chwilowy brak odpowiedzi podczas restartu silnika
    }
  }, []);

  const handleConnect = useCallback(async (id: string) => {
    setConnecting(true);
    try {
      const updated = await connectDevice(id);
      setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    } catch {
      // Pozostaw bieżący stan urządzenia
    } finally {
      setConnecting(false);
    }
  }, []);

  const handleStartWda = useCallback(
    async (id: string) => {
      setStartingWda(true);
      try {
        const res = await startWda(id);
        setDevices((prev) => prev.map((d) => (d.id === res.device.id ? res.device : d)));
        await refreshServices(id);
      } catch {
        showHud("Nie udało się uruchomić WebDriverAgent", true);
      } finally {
        setStartingWda(false);
      }
    },
    [refreshServices, showHud]
  );

  const handleStartTunneld = useCallback(async () => {
    await startTunneld();
    if (selectedId) {
      window.setTimeout(() => void refreshServices(selectedId), 2000);
    }
  }, [selectedId, refreshServices]);

  const handleStartBackup = useCallback(
    async (full: boolean) => {
      if (!selectedDevice) return;
      try {
        const status = await startBackup(selectedDevice.id, full);
        setServices((prev) => (prev ? { ...prev, backup: status } : prev));
        showHud("Rozpoczęto kopię zapasową");
      } catch {
        showHud("Nie udało się uruchomić kopii zapasowej", true);
      }
    },
    [selectedDevice, showHud]
  );

  const handleCancelBackup = useCallback(async () => {
    if (!selectedDevice) return;
    try {
      const status = await cancelBackup(selectedDevice.id);
      setServices((prev) => (prev ? { ...prev, backup: status } : prev));
    } catch {
      showHud("Nie udało się anulować kopii zapasowej", true);
    }
  }, [selectedDevice, showHud]);

  const handleRestoreUpdated = useCallback((state: RestoreServiceState) => {
    setServices((prev) => (prev ? { ...prev, restore: state } : prev));
  }, []);

  const handleStartPhotos = useCallback(
    async (
      mediaFilter: PhotosMediaFilter,
      skipExisting: boolean,
      organizeByDate: boolean,
      convertHeic: boolean
    ) => {
      if (!selectedDevice) return;
      try {
        const status = await startPhotosExport(
          selectedDevice.id,
          mediaFilter,
          skipExisting,
          organizeByDate,
          convertHeic
        );
        setServices((prev) => (prev ? { ...prev, photos: status } : prev));
        showHud("Rozpoczęto eksport zdjęć i filmów");
      } catch {
        showHud("Nie udało się uruchomić eksportu zdjęć", true);
      }
    },
    [selectedDevice, showHud]
  );

  const handleCancelPhotos = useCallback(async () => {
    if (!selectedDevice) return;
    try {
      const status = await cancelPhotosExport(selectedDevice.id);
      setServices((prev) => (prev ? { ...prev, photos: status } : prev));
    } catch {
      showHud("Nie udało się anulować eksportu zdjęć", true);
    }
  }, [selectedDevice, showHud]);

  const handleUpdateStream = useCallback(async (id: string, streamCfg: StreamSettings) => {
    setDevices((prev) =>
      prev.map((d) =>
        d.id === id
          ? {
              ...d,
              stream_fps: streamCfg.fps,
              stream_scale: streamCfg.scale,
              stream_quality: streamCfg.quality,
            }
          : d
      )
    );
    if (settingsRef.current.stream.remember_last_stream) {
      setSettings((prev) => ({
        ...prev,
        stream: {
          ...prev.stream,
          default_fps: streamCfg.fps,
          default_scale: streamCfg.scale,
          default_quality: streamCfg.quality,
        },
      }));
    }
    try {
      const updated = await updateStreamSettings(id, streamCfg);
      setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    } catch {
      // Zachowaj bieżący podgląd przy chwilowym braku odpowiedzi WDA
    }
  }, []);

  const handleStartRecording = useCallback(async () => {
    if (!selectedDevice) return;
    setRecordingBusy(true);
    try {
      const state = await startScreenRecording(selectedDevice.id);
      setServices((prev) => (prev ? { ...prev, recording: state } : prev));
      if (state.status === "error") {
        showHud(state.message || "Nie udało się rozpocząć nagrywania", true);
      } else {
        showHud("Rozpoczęto nagrywanie ekranu (MP4)", true);
      }
    } catch (err) {
      showHud(err instanceof Error ? err.message : "Błąd startu nagrywania", true);
    } finally {
      setRecordingBusy(false);
    }
  }, [selectedDevice, showHud]);

  const handleStopRecording = useCallback(async () => {
    if (!selectedDevice) return;
    setRecordingBusy(true);
    try {
      const state = await stopScreenRecording(selectedDevice.id);
      setServices((prev) => (prev ? { ...prev, recording: state } : prev));
      showHud(state.message || "Zapisano nagranie MP4", true);
    } catch {
      showHud("Nie udało się zatrzymać nagrywania", true);
    } finally {
      setRecordingBusy(false);
    }
  }, [selectedDevice, showHud]);

  const handleScreenshot = useCallback(async () => {
    if (!selectedDevice) return;
    const filesCfg = settingsRef.current.files;
    if (!filesCfg.screenshot_save_to_disk && !filesCfg.screenshot_copy_clipboard) {
      showHud("Włącz zapis na dysk lub schowek w Ustawieniach", true);
      return;
    }
    try {
      const res = await captureDeviceScreenshot(selectedDevice.id);
      if (res.saved && res.copied) {
        showHud("Zapisano PNG i skopiowano do schowka");
      } else if (res.copied) {
        showHud("Skopiowano zrzut ekranu do schowka");
      } else if (res.saved) {
        showHud(`Zapisano zrzut: ${res.filename}`);
      }
    } catch {
      showHud("Nie udało się wykonać zrzutu ekranu", true);
    }
  }, [selectedDevice, showHud]);

  const handleStartScrcpy = useCallback(
    async (options: ScrcpyStartOptions) => {
      if (!selectedDevice) return;
      setScrcpyBusy(true);
      try {
        const state = await startScrcpy(selectedDevice.id, options);
        setServices((prev) => (prev ? { ...prev, scrcpy: state } : prev));
        if (state.status === "error") {
          showHud(state.message || "Nie udało się uruchomić scrcpy", true);
        } else {
          showHud("Uruchomiono okno sterowania scrcpy", true);
        }
      } catch (err) {
        showHud(err instanceof Error ? err.message : "Błąd uruchamiania scrcpy", true);
      } finally {
        setScrcpyBusy(false);
      }
    },
    [selectedDevice, showHud]
  );

  const handleStopScrcpy = useCallback(async () => {
    if (!selectedDevice) return;
    setScrcpyBusy(true);
    try {
      const state = await stopScrcpy(selectedDevice.id);
      setServices((prev) => (prev ? { ...prev, scrcpy: state } : prev));
      showHud("Zamknięto okno scrcpy", true);
    } catch {
      showHud("Nie udało się zatrzymać scrcpy", true);
    } finally {
      setScrcpyBusy(false);
    }
  }, [selectedDevice, showHud]);

  const handleStartAndroidExport = useCallback(
    async (scope: AndroidExportScope, skipExisting: boolean, organizeByDate: boolean) => {
      if (!selectedDevice) return;
      try {
        const state = await startAndroidExport(
          selectedDevice.id,
          scope,
          skipExisting,
          organizeByDate
        );
        setServices((prev) => (prev ? { ...prev, android_export: state } : prev));
        showHud("Rozpoczęto eksport danych z Androida", true);
      } catch (err) {
        showHud(err instanceof Error ? err.message : "Błąd eksportu z Androida", true);
      }
    },
    [selectedDevice, showHud]
  );

  const handleCancelAndroidExport = useCallback(async () => {
    if (!selectedDevice) return;
    try {
      const state = await cancelAndroidExport(selectedDevice.id);
      setServices((prev) => (prev ? { ...prev, android_export: state } : prev));
    } catch {
      showHud("Nie udało się anulować eksportu", true);
    }
  }, [selectedDevice, showHud]);

  const handleHardwareButton = useCallback(
    (btn: HardwareButton, label?: string) => {
      if (!selectedDevice) return;
      void sendButton(selectedDevice.id, btn);
      if (label) showHud(label);
    },
    [selectedDevice, showHud]
  );

  const openExplorerModal = useCallback(() => {
    setBackupOpen(false);
    setPhotosOpen(false);
    setSettingsOpen(false);
    setAppFilesOpen(false);
    setActivePanel("none");
    setExplorerOpen(true);
  }, []);

  const openAppFilesModal = useCallback(() => {
    setBackupOpen(false);
    setPhotosOpen(false);
    setSettingsOpen(false);
    setExplorerOpen(false);
    setActivePanel("none");
    setAppFilesOpen(true);
  }, []);

  useEffect(() => {
    void refreshDevices();
    const timer = setInterval(() => void refreshDevices(), 3000);
    return () => clearInterval(timer);
  }, [refreshDevices]);

  useEffect(() => {
    if (!selectedId || !engineOnline) {
      setServices(null);
      return;
    }
    void refreshServices(selectedId);
    const timer = setInterval(() => void refreshServices(selectedId), 2000);
    return () => clearInterval(timer);
  }, [selectedId, engineOnline, refreshServices]);

  useEffect(() => {
    if (
      settings.general.auto_connect_usb &&
      selectedDevice &&
      selectedDevice.platform === "ios" &&
      selectedDevice.state === "needs_agent" &&
      !connecting
    ) {
      void handleConnect(selectedDevice.id);
    }
  }, [selectedDevice?.id, settings.general.auto_connect_usb]);

  const anyModalOpen = settingsOpen || explorerOpen || appFilesOpen;

  // Zamykanie BackupPopover / PhotosPopover klawiszem Esc (gdy modale są zamknięte)
  useEffect(() => {
    if ((!backupOpen && !photosOpen) || anyModalOpen) return;
    const handlePopoverEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setBackupOpen(false);
        setPhotosOpen(false);
      }
    };
    window.addEventListener("keydown", handlePopoverEsc);
    return () => window.removeEventListener("keydown", handlePopoverEsc);
  }, [backupOpen, photosOpen, anyModalOpen]);

  // Globalna obsługa bezpośredniego pisania i konfigurowalnych skrótów klawiszowych
  useEffect(() => {
    if (anyModalOpen || !selectedDevice || selectedDevice.state !== "ready") return;

    const shortcuts = settings.controls.shortcuts || DEFAULT_SHORTCUTS;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.key === "Dead" || e.key === "Process") return;

      const target = e.target as HTMLElement | null;
      const isTextInput =
        target &&
        ((target.tagName === "INPUT" &&
          (target as HTMLInputElement).type !== "range" &&
          (target as HTMLInputElement).type !== "checkbox") ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (isTextInput) return;

      if (e.key === "Escape") {
        e.preventDefault();
        if (photosOpen) {
          setPhotosOpen(false);
        } else if (backupOpen) {
          setBackupOpen(false);
        } else if (activePanel !== "none") {
          setActivePanel("none");
        } else if (settings.controls.esc_behavior === "home") {
          handleHardwareButton("home", "Ekran główny");
        } else if (settings.controls.esc_behavior === "back") {
          handleHardwareButton("back", "Wstecz");
        }
        return;
      }

      if (matchesShortcut(e, shortcuts.toggle_typing)) {
        e.preventDefault();
        setDirectTyping((prev) => {
          const next = !prev;
          showHud(next ? "Klawiatura bezpośrednia: Wł." : "Klawiatura bezpośrednia: Wył.");
          return next;
        });
        return;
      }
      if (matchesShortcut(e, shortcuts.paste)) {
        e.preventDefault();
        void navigator.clipboard
          ?.readText()
          .then((clip) => {
            if (clip) {
              enqueueText(selectedDevice.id, clip);
              showHud("Wklejono ze schowka");
            }
          })
          .catch(() => showHud("Brak dostępu do schowka"));
        return;
      }
      if (matchesShortcut(e, shortcuts.back)) {
        e.preventDefault();
        handleHardwareButton("back", "Wstecz");
        return;
      }
      if (matchesShortcut(e, shortcuts.app_switcher)) {
        e.preventDefault();
        setActivePanel((prev) => (prev === "apps" ? "none" : "apps"));
        return;
      }
      if (matchesShortcut(e, shortcuts.lock)) {
        e.preventDefault();
        handleHardwareButton("lock", "Zablokowano ekran");
        return;
      }
      if (matchesShortcut(e, shortcuts.unlock)) {
        e.preventDefault();
        handleHardwareButton("unlock", "Odblokowywanie");
        return;
      }
      if (matchesShortcut(e, shortcuts.volume_up)) {
        e.preventDefault();
        handleHardwareButton("volumeUp", "Głośniej");
        return;
      }
      if (matchesShortcut(e, shortcuts.volume_down)) {
        e.preventDefault();
        handleHardwareButton("volumeDown", "Ciszej");
        return;
      }
      if (matchesShortcut(e, shortcuts.screenshot)) {
        e.preventDefault();
        void handleScreenshot();
        return;
      }

      if (e.metaKey || activePanel !== "none" || backupOpen || photosOpen) return;

      if (e.key === "PageDown" || e.key === "PageUp") {
        e.preventDefault();
        const cx = Math.round(selectedDevice.screen_width / 2);
        const distFrac = Math.max(0.15, Math.min(0.6, settings.controls.scroll_distance_pct / 100));
        const half = distFrac / 2;
        const center = 0.51;
        const down = e.key === "PageDown";
        void sendTouch(selectedDevice.id, {
          kind: "swipe",
          x1: cx,
          y1: Math.round(selectedDevice.screen_height * (down ? center + half : center - half)),
          x2: cx,
          y2: Math.round(selectedDevice.screen_height * (down ? center - half : center + half)),
          duration_ms: settings.controls.scroll_duration_ms,
        });
        return;
      }

      if (!directTyping) return;

      const isAltGr = e.getModifierState("AltGraph") || (e.ctrlKey && e.altKey);

      if (e.key === "Backspace") {
        e.preventDefault();
        enqueueText(selectedDevice.id, "\b");
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        enqueueText(selectedDevice.id, "\n");
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        enqueueText(selectedDevice.id, "\t");
        return;
      }
      if (e.key.length === 1 && ((!e.ctrlKey && !e.altKey) || isAltGr)) {
        e.preventDefault();
        enqueueText(selectedDevice.id, e.key);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    anyModalOpen,
    selectedDevice,
    settings.controls,
    activePanel,
    backupOpen,
    photosOpen,
    directTyping,
    enqueueText,
    handleHardwareButton,
    handleScreenshot,
    showHud,
  ]);

  const backupRunning = services?.backup.status === "running";
  const photosRunning =
    services?.photos.status === "scanning" || services?.photos.status === "running";
  const restoreRunning = services?.restore?.status === "running";
  const deviceTrusted =
    selectedDevice !== null &&
    selectedDevice.state !== "locked" &&
    selectedDevice.state !== "untrusted";

  return (
    <div className="flex h-screen w-screen flex-col bg-[#161618] text-zinc-100">
      <I18nBridge language={settings.general.language || "pl"} />
      <header className="ui-scaled flex h-11 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#1c1c1e]/85 px-3 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <button
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setSidebarOpen((v) => !v)}
            className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/[0.07] hover:text-zinc-100"
            title="Przełącz pasek boczny"
          >
            <PanelLeft className="h-4 w-4" strokeWidth={1.6} />
          </button>
          <span className="text-[13px] font-medium tracking-tight text-zinc-200">
            OmniControl
          </span>
        </div>

        <div className="truncate px-2 text-[12px] text-zinc-400">
          {selectedDevice ? `${selectedDevice.name} · ${selectedDevice.os_version}` : "Gotowy"}
        </div>

        <div className="flex items-center gap-1">
          {selectedDevice && selectedDevice.platform === "ios" && (
            <>
              <button
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setSettingsOpen(false);
                  setExplorerOpen(false);
                  setAppFilesOpen(false);
                  setBackupOpen(false);
                  setPhotosOpen((v) => !v);
                }}
                className={`relative flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] transition ${
                  photosOpen
                    ? "bg-white/[0.12] text-white"
                    : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
                }`}
                title="Szybki eksport zdjęć i filmów (DCIM) bez WDA"
              >
                <ImageIcon className="h-3.5 w-3.5" strokeWidth={1.7} />
                <span className="hidden md:inline">
                  {photosRunning && services?.photos.progress && services.photos.progress > 0
                    ? `Zdjęcia ${services.photos.progress.toFixed(0)}%`
                    : "Zdjęcia"}
                </span>
                {photosRunning && (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                )}
              </button>

              <button
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setSettingsOpen(false);
                  setExplorerOpen(false);
                  setAppFilesOpen(false);
                  setPhotosOpen(false);
                  setBackupOpen((v) => !v);
                }}
                className={`relative flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] transition ${
                  backupOpen
                    ? "bg-white/[0.12] text-white"
                    : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
                }`}
                title="Lokalna kopia zapasowa iPhone’a"
              >
                <HardDriveDownload className="h-3.5 w-3.5" strokeWidth={1.7} />
                <span className="hidden md:inline">
                  {backupRunning && services?.backup.progress
                    ? `Kopia ${services.backup.progress.toFixed(0)}%`
                    : "Kopia"}
                </span>
                {backupRunning && (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#0a84ff]" />
                )}
              </button>

              {deviceTrusted && (
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={openAppFilesModal}
                  className={`flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] transition ${
                    appFilesOpen
                      ? "bg-white/[0.12] text-white"
                      : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
                  }`}
                  title="Pliki aplikacji (HouseArrest / USB File Sharing)"
                >
                  <Files className="h-3.5 w-3.5" strokeWidth={1.7} />
                  <span className="hidden lg:inline">Pliki</span>
                </button>
              )}
            </>
          )}

          {engineOnline && (
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={openExplorerModal}
              className={`relative flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] transition ${
                explorerOpen
                  ? "bg-white/[0.12] text-white"
                  : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
              }`}
              title="Backup Explorer — Kontakty, SMS, Notatki, Połączenia i Przywracanie"
            >
              <Archive className="h-3.5 w-3.5" strokeWidth={1.7} />
              <span className="hidden lg:inline">Eksplorator</span>
              {restoreRunning && (
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
              )}
            </button>
          )}

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const next = (settings.general.language || "pl") === "pl" ? "en" : "pl";
              void handleUpdateSettings({ general: { language: next } });
              showHud(next === "en" ? "Language: English" : "Język: Polski");
            }}
            className="flex h-7 items-center justify-center rounded-md border border-white/[0.08] bg-black/25 px-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-300 transition hover:bg-white/[0.09] hover:text-white"
            title="Przełącz język: Polski / English"
          >
            {(settings.general.language || "pl").toUpperCase()}
          </button>

          <div
            className="hidden items-center rounded-md border border-white/[0.08] bg-black/25 px-0.5 sm:flex"
            title="Skala interfejsu (Ctrl + / Ctrl - / Ctrl 0 — nie zmienia rozmiaru ekranu telefonu)"
          >
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleUiScaleStep(-0.05)}
              disabled={(settings.general.ui_scale ?? 1.1) <= 0.91}
              className="flex h-6 w-5 items-center justify-center rounded text-[11px] font-medium text-zinc-400 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-35"
              title="Zmniejsz UI (Ctrl -)"
            >
              −
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleUiScaleChange(1.0, true)}
              className="px-1 text-[10.5px] tabular-nums text-zinc-300 transition hover:text-white"
              title="Resetuj skalę UI do 100% (Ctrl 0)"
            >
              {Math.round((settings.general.ui_scale ?? 1.1) * 100)}%
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleUiScaleStep(0.05)}
              disabled={(settings.general.ui_scale ?? 1.1) >= 1.39}
              className="flex h-6 w-5 items-center justify-center rounded text-[11px] font-medium text-zinc-400 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-35"
              title="Powiększ UI (Ctrl +)"
            >
              +
            </button>
          </div>

          <button
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setBackupOpen(false);
              setPhotosOpen(false);
              setExplorerOpen(false);
              setAppFilesOpen(false);
              setActivePanel("none");
              setSettingsOpen(true);
            }}
            className={`relative flex h-7 w-7 items-center justify-center rounded-md transition ${
              settingsOpen
                ? "bg-white/[0.12] text-white"
                : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
            }`}
            title="Ustawienia OmniControl"
          >
            <Settings className="h-3.5 w-3.5" strokeWidth={1.7} />
            {restartRequired && (
              <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-400" />
            )}
          </button>

          <button
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              void refreshDevices();
              void refreshPreflight();
              if (
                selectedDevice &&
                selectedDevice.state !== "locked" &&
                selectedDevice.state !== "untrusted"
              ) {
                void refreshDeviceHealth(selectedDevice.id, false);
              }
            }}
            className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/[0.07] hover:text-zinc-100"
            title="Odśwież urządzenia USB"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.7} />
          </button>
        </div>
      </header>

      {photosOpen && selectedDevice && (
        <PhotosPopover
          device={selectedDevice}
          photos={services?.photos ?? null}
          photosDir={settings.files.photos_dir}
          pcFreeGb={
            deviceHealth?.pc_disks.photos.free_gb ?? preflight?.disks.photos.free_gb ?? null
          }
          heicAvailable={preflight?.heic_converter_available}
          onStart={(filter, skip, byDate, heic) =>
            void handleStartPhotos(filter, skip, byDate, heic)
          }
          onCancel={() => void handleCancelPhotos()}
          onOpenFolder={() => void openPhotosFolder(selectedDevice.id)}
          onClose={() => setPhotosOpen(false)}
        />
      )}

      {backupOpen && selectedDevice && (
        <BackupPopover
          device={selectedDevice}
          backup={services?.backup ?? null}
          backupsDir={settings.files.backups_dir}
          pcFreeGb={
            deviceHealth?.pc_disks.backups.free_gb ?? preflight?.disks.backups.free_gb ?? null
          }
          iphoneUsedGb={null}
          spaceWarning={Boolean(deviceHealth?.backup_space_warning)}
          onStart={(full) => void handleStartBackup(full)}
          onCancel={() => void handleCancelBackup()}
          onOpenFolder={() => void openBackupFolder(selectedDevice.id)}
          onOpenExplorer={openExplorerModal}
          onNotify={(msg) => showHud(msg, true)}
          onClose={() => setBackupOpen(false)}
        />
      )}

      <BackupExplorerModal
        open={explorerOpen}
        selectedDevice={selectedDevice}
        restoreState={services?.restore ?? null}
        onRestoreUpdated={handleRestoreUpdated}
        onNotify={(msg) => showHud(msg, true)}
        onClose={() => setExplorerOpen(false)}
      />

      <AppFilesModal
        open={appFilesOpen}
        device={selectedDevice}
        onNotify={(msg) => showHud(msg, true)}
        onClose={() => setAppFilesOpen(false)}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        restartRequired={restartRequired}
        selectedDevice={selectedDevice}
        onUpdate={handleUpdateSettings}
        onResetAll={handleResetAllSettings}
        onDeviceUpdated={(updated) =>
          setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)))
        }
        onNotify={(msg) => showHud(msg, true)}
        onClose={() => setSettingsOpen(false)}
      />

      {/* Globalny toast HUD widoczny również na ekranie startowym (gdy Viewport WDA nie jest aktywny) */}
      {hudMessage && (!selectedDevice || selectedDevice.platform === "android" || selectedDevice.state !== "ready") && (
        <div className="pointer-events-none fixed bottom-5 left-1/2 z-[60] -translate-x-1/2">
          <div className="ui-scaled whitespace-nowrap rounded-full border border-white/[0.12] bg-[#1e1e21]/95 px-4 py-1.5 text-[12px] font-medium text-zinc-100 shadow-2xl backdrop-blur-xl">
            {hudMessage}
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {sidebarOpen && (
          <Sidebar
            devices={devices}
            selectedId={selectedId}
            engineOnline={engineOnline}
            onSelect={(id) => {
              setSelectedId(id);
              setBackupOpen(false);
              setPhotosOpen(false);
              const dev = devices.find((d) => d.id === id);
              if (!dev || dev.platform === "ios") {
                void handleConnect(id);
              }
            }}
          />
        )}

        <main className="relative flex-1 overflow-hidden">
          {selectedDevice && selectedDevice.platform === "android" ? (
            <div className="h-full w-full overflow-y-auto">
              <div className="ui-scaled flex min-h-full w-full items-center justify-center p-6">
                <AndroidWorkspace
                  device={selectedDevice}
                  services={services}
                  health={deviceHealth}
                  healthLive={healthLive}
                  healthLoading={healthLoading}
                  scrcpyBusy={scrcpyBusy}
                  onRefreshDevices={() => void refreshDevices()}
                  onRefreshHealth={() => void refreshDeviceHealth(selectedDevice.id, false)}
                  onStartScrcpy={(opts) => void handleStartScrcpy(opts)}
                  onStopScrcpy={() => void handleStopScrcpy()}
                  onStartExport={(scope, skip, byDate) =>
                    void handleStartAndroidExport(scope, skip, byDate)
                  }
                  onCancelExport={() => void handleCancelAndroidExport()}
                  onOpenExportFolder={() => void openAndroidExportFolder(selectedDevice.id)}
                  onScreenshot={() => void handleScreenshot()}
                  onButton={(btn, label) => handleHardwareButton(btn, label)}
                />
              </div>
            </div>
          ) : selectedDevice && selectedDevice.state === "ready" ? (
            <>
              <WdaToolbar
                device={selectedDevice}
                recording={services?.recording ?? null}
                recordingBusy={recordingBusy}
                onStartRecording={() => void handleStartRecording()}
                onStopRecording={() => void handleStopRecording()}
                onOpenRecordingsFolder={() => void openRecordingsFolder(selectedDevice.id)}
                onOpenAppFiles={openAppFilesModal}
                onNotify={(msg) => showHud(msg, true)}
              />
              <div
                className={
                  settings.general.display_mode === "real_1_1"
                    ? "h-full w-full overflow-auto"
                    : "flex h-full w-full items-center justify-center overflow-hidden p-6 pt-15 pb-24"
                }
              >
                {settings.general.display_mode === "real_1_1" ? (
                  <div className="flex min-h-full min-w-full items-center justify-center p-6 pt-15 pb-24">
                    <Viewport
                      device={selectedDevice}
                      displayMode={settings.general.display_mode}
                      monitorScale={settings.general.monitor_scale}
                      showTouchRipple={settings.general.show_touch_ripple}
                      showDeviceFrame={settings.general.show_device_frame}
                      invertScroll={settings.controls.invert_scroll}
                      scrollDistancePct={settings.controls.scroll_distance_pct}
                      scrollDurationMs={settings.controls.scroll_duration_ms}
                    />
                  </div>
                ) : (
                  <Viewport
                    device={selectedDevice}
                    displayMode={settings.general.display_mode}
                    monitorScale={settings.general.monitor_scale}
                    showTouchRipple={settings.general.show_touch_ripple}
                    showDeviceFrame={settings.general.show_device_frame}
                    invertScroll={settings.controls.invert_scroll}
                    scrollDistancePct={settings.controls.scroll_distance_pct}
                    scrollDurationMs={settings.controls.scroll_duration_ms}
                  />
                )}
              </div>
              <FloatingControls
                device={selectedDevice}
                panel={activePanel}
                onPanelChange={setActivePanel}
                onNotify={(msg) => showHud(msg)}
                directTyping={directTyping}
                onToggleDirectTyping={() =>
                  setDirectTyping((prev) => {
                    const next = !prev;
                    showHud(next ? "Klawiatura bezpośrednia: Wł." : "Klawiatura bezpośrednia: Wył.");
                    return next;
                  })
                }
                hudMessage={hudMessage}
                displayMode={settings.general.display_mode}
                monitorScale={settings.general.monitor_scale}
                onMonitorScaleChange={handleMonitorScaleChange}
                shortcuts={settings.controls.shortcuts}
                escBehavior={settings.controls.esc_behavior}
                onOpenSettings={() => setSettingsOpen(true)}
                onButton={(btn) => handleHardwareButton(btn)}
                onScreenshot={() => void handleScreenshot()}
                onUpdateStream={(s) => void handleUpdateStream(selectedDevice.id, s)}
              />
            </>
          ) : (
            <div className="h-full w-full overflow-y-auto">
              <div className="ui-scaled flex min-h-full w-full items-center justify-center p-6">
                <RescueState
                  device={selectedDevice}
                  services={services}
                  preflight={preflight}
                  health={deviceHealth}
                  healthLive={healthLive}
                  healthLoading={healthLoading}
                  exitingRecovery={exitingRecovery}
                  engineOnline={engineOnline}
                  connecting={connecting}
                  startingWda={startingWda}
                  onStartTunneld={() => void handleStartTunneld()}
                  onStartWda={() => selectedDevice && void handleStartWda(selectedDevice.id)}
                  onRetry={() => selectedDevice && void handleConnect(selectedDevice.id)}
                  onRefreshDevices={() => void refreshDevices()}
                  onRefreshPreflight={() => void refreshPreflight()}
                  onRefreshHealth={() =>
                    selectedDevice && void refreshDeviceHealth(selectedDevice.id, false)
                  }
                  onExitRecovery={() => void handleExitRecovery()}
                  onOpenPhotos={() => {
                    setBackupOpen(false);
                    setSettingsOpen(false);
                    setExplorerOpen(false);
                    setAppFilesOpen(false);
                    setPhotosOpen(true);
                  }}
                  onOpenBackup={() => {
                    setPhotosOpen(false);
                    setSettingsOpen(false);
                    setExplorerOpen(false);
                    setAppFilesOpen(false);
                    setBackupOpen(true);
                  }}
                  onOpenExplorer={openExplorerModal}
                  onOpenAppFiles={openAppFilesModal}
                />
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
