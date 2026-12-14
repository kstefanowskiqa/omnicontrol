import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Check,
  FolderOpen,
  HardDrive,
  Keyboard,
  Loader2,
  Monitor,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import {
  browseFolder,
  clearAppsCache,
  detectDeviceWda,
  fetchDiagnostics,
  openSystemFolder,
  restartDeviceTunnel,
  startTunneld,
  type AppSettings,
  type DeviceInfo,
  type DiagnosticsInfo,
  type DisplayMode,
  type EscBehavior,
  type PreferredTunnel,
  type SettingsPatch,
} from "../lib/api";
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_META,
  eventToShortcutCombo,
  formatShortcutLabel,
  type ShortcutAction,
} from "../lib/shortcuts";

type SettingsTab = "general" | "stream" | "controls" | "files" | "engine";

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  restartRequired: boolean;
  selectedDevice: DeviceInfo | null;
  onUpdate: (patch: SettingsPatch) => Promise<void>;
  onResetAll: () => Promise<void>;
  onDeviceUpdated: (device: DeviceInfo) => void;
  onNotify: (message: string) => void;
  onClose: () => void;
}

const STREAM_PRESETS: { id: string; label: string; fps: number; scale: number; quality: number }[] = [
  { id: "smooth", label: "Płynny", fps: 60, scale: 35, quality: 20 },
  { id: "balanced", label: "Zbalansowany", fps: 45, scale: 50, quality: 30 },
  { id: "sharp", label: "Ostry", fps: 30, scale: 75, quality: 55 },
];

const TABS: { id: SettingsTab; label: string; icon: typeof Monitor }[] = [
  { id: "general", label: "Ogólne i okno", icon: Monitor },
  { id: "stream", label: "Obraz i wydajność", icon: SlidersHorizontal },
  { id: "controls", label: "Sterowanie i skróty", icon: Keyboard },
  { id: "files", label: "Pliki i kopie", icon: HardDrive },
  { id: "engine", label: "Silnik iOS i logi", icon: Wrench },
];

function formatSize(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

function ToggleRow({
  label,
  desc,
  checked,
  onChange,
}: {
  label: string;
  desc?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-zinc-100">{label}</div>
        {desc && <div className="mt-0.5 text-[11px] leading-snug text-zinc-500">{desc}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
          checked ? "bg-[#0a84ff]" : "bg-zinc-700"
        }`}
      >
        <span
          className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsModal({
  open,
  settings,
  restartRequired,
  selectedDevice,
  onUpdate,
  onResetAll,
  onDeviceUpdated,
  onNotify,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("general");
  const [diag, setDiag] = useState<DiagnosticsInfo | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [logSource, setLogSource] = useState<"out" | "err">("out");

  const [backupsDir, setBackupsDir] = useState(settings.files.backups_dir);
  const [photosDir, setPhotosDir] = useState(settings.files.photos_dir);
  const [recordingsDir, setRecordingsDir] = useState(
    settings.files.recordings_dir || "F:\\omnicontrol\\recordings"
  );
  const [screenshotsDir, setScreenshotsDir] = useState(settings.files.screenshots_dir);
  const [bundleIdDraft, setBundleIdDraft] = useState(settings.ios_engine.wda_bundle_id);
  const [enginePortDraft, setEnginePortDraft] = useState(String(settings.ios_engine.engine_port));
  const [wdaPortDraft, setWdaPortDraft] = useState(String(settings.ios_engine.wda_base_port));
  const [mjpegPortDraft, setMjpegPortDraft] = useState(String(settings.ios_engine.mjpeg_base_port));

  const [recordingAction, setRecordingAction] = useState<ShortcutAction | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    setBackupsDir(settings.files.backups_dir);
    setPhotosDir(settings.files.photos_dir);
    setRecordingsDir(settings.files.recordings_dir || "F:\\omnicontrol\\recordings");
    setScreenshotsDir(settings.files.screenshots_dir);
    setBundleIdDraft(settings.ios_engine.wda_bundle_id);
    setEnginePortDraft(String(settings.ios_engine.engine_port));
    setWdaPortDraft(String(settings.ios_engine.wda_base_port));
    setMjpegPortDraft(String(settings.ios_engine.mjpeg_base_port));
  }, [settings]);

  const loadDiagnostics = useCallback(async () => {
    setDiagLoading(true);
    try {
      const info = await fetchDiagnostics();
      setDiag(info);
    } catch {
      // Brak połączenia z silnikiem
    } finally {
      setDiagLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setRecordingAction(null);
      setConfirmReset(false);
      return;
    }
    void loadDiagnostics();
  }, [open, loadDiagnostics]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (recordingAction) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") {
          setRecordingAction(null);
          return;
        }
        const combo = eventToShortcutCombo(e, true);
        if (!combo) return;
        const action = recordingAction;
        setRecordingAction(null);
        void onUpdate({ controls: { shortcuts: { [action]: combo } } });
        onNotify(`Zapisano skrót: ${formatShortcutLabel(combo)}`);
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [open, recordingAction, onUpdate, onNotify, onClose]);

  if (!open) return null;

  const handleBrowseFolder = async (
    kind: "backups" | "photos" | "recordings" | "screenshots"
  ) => {
    setBusyAction(`browse_${kind}`);
    try {
      const current =
        kind === "backups"
          ? backupsDir
          : kind === "photos"
            ? photosDir
            : kind === "recordings"
              ? recordingsDir
              : screenshotsDir;
      const chosen = await browseFolder(current);
      if (chosen) {
        if (kind === "backups") {
          setBackupsDir(chosen);
          await onUpdate({ files: { backups_dir: chosen } });
        } else if (kind === "photos") {
          setPhotosDir(chosen);
          await onUpdate({ files: { photos_dir: chosen } });
        } else if (kind === "recordings") {
          setRecordingsDir(chosen);
          await onUpdate({ files: { recordings_dir: chosen } });
        } else {
          setScreenshotsDir(chosen);
          await onUpdate({ files: { screenshots_dir: chosen } });
        }
        onNotify("Zaktualizowano folder docelowy");
        void loadDiagnostics();
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSavePaths = async () => {
    const cleanBackups = backupsDir.trim();
    const cleanPhotos = photosDir.trim();
    const cleanRecs = recordingsDir.trim();
    const cleanShots = screenshotsDir.trim();
    if (!cleanBackups || !cleanPhotos || !cleanRecs || !cleanShots) return;
    await onUpdate({
      files: {
        backups_dir: cleanBackups,
        photos_dir: cleanPhotos,
        recordings_dir: cleanRecs,
        screenshots_dir: cleanShots,
      },
    });
    onNotify("Zapisano ścieżki folderów");
    void loadDiagnostics();
  };

  const handleSavePorts = async () => {
    const ep = Number(enginePortDraft);
    const wp = Number(wdaPortDraft);
    const mp = Number(mjpegPortDraft);
    const valid = (n: number) => Number.isInteger(n) && n >= 1024 && n <= 65535;
    if (!valid(ep) || !valid(wp) || !valid(mp) || new Set([ep, wp, mp]).size !== 3) {
      onNotify("Podaj trzy różne porty z zakresu 1024–65535");
      return;
    }
    await onUpdate({
      ios_engine: {
        engine_port: ep,
        wda_base_port: wp,
        mjpeg_base_port: mp,
      },
    });
    onNotify("Zapisano porty (wymagany restart aplikacji)");
    void loadDiagnostics();
  };

  const handleDetectWda = async () => {
    if (!selectedDevice) {
      onNotify("Podłącz iPhone przez USB, aby wykryć WDA");
      return;
    }
    setBusyAction("detect_wda");
    try {
      const res = await detectDeviceWda(selectedDevice.id);
      if (res.found) {
        setBundleIdDraft(res.bundle_id);
        await onUpdate({ ios_engine: { wda_bundle_id: res.bundle_id } });
        onNotify(`Wykryto WDA: ${res.bundle_id}`);
      } else {
        onNotify("Nie znaleziono WebDriverAgent na podpiętym iPhone");
      }
      void loadDiagnostics();
    } catch {
      onNotify("Błąd podczas skanowania aplikacji iPhone");
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestartTunnel = async () => {
    if (!selectedDevice) {
      onNotify("Brak wybranego urządzenia USB");
      return;
    }
    setBusyAction("restart_tunnel");
    try {
      const updated = await restartDeviceTunnel(selectedDevice.id);
      onDeviceUpdated(updated);
      onNotify(
        `Zrestartowano tunel (${updated.tunnel_backend === "iproxy" ? "iproxy" : "Python"})`
      );
      void loadDiagnostics();
    } catch {
      onNotify("Nie udało się zrestartować tunelu USB");
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearCache = async () => {
    setBusyAction("clear_cache");
    try {
      await clearAppsCache();
      onNotify("Wyczyszczono cache listy aplikacji");
    } finally {
      setBusyAction(null);
    }
  };

  const activePreset = STREAM_PRESETS.find(
    (p) =>
      p.fps === settings.stream.default_fps &&
      p.scale === settings.stream.default_scale &&
      p.quality === settings.stream.default_quality
  )?.id;

  const currentLogs = logSource === "out" ? (diag?.logs_out ?? []) : (diag?.logs_err ?? []);
  const pathsDirty =
    backupsDir.trim() !== settings.files.backups_dir ||
    photosDir.trim() !== settings.files.photos_dir ||
    recordingsDir.trim() !== (settings.files.recordings_dir || "F:\\omnicontrol\\recordings") ||
    screenshotsDir.trim() !== settings.files.screenshots_dir;
  const portsDirty =
    Number(enginePortDraft) !== settings.ios_engine.engine_port ||
    Number(wdaPortDraft) !== settings.ios_engine.wda_base_port ||
    Number(mjpegPortDraft) !== settings.ios_engine.mjpeg_base_port;
  const bundleDirty = bundleIdDraft.trim() !== settings.ios_engine.wda_bundle_id;

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !recordingAction) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
    >
      <div className="ui-scaled flex h-[min(640px,calc((100vh-48px)/var(--ui-scale,1)))] w-[min(860px,calc((100vw-32px)/var(--ui-scale,1)))] overflow-hidden rounded-2xl border border-white/[0.1] bg-[#1c1c1e] shadow-[0_28px_90px_rgba(0,0,0,0.75)]">
        {/* Lewy pasek zakładek */}
        <aside className="flex w-56 shrink-0 flex-col border-r border-white/[0.08] bg-[#18181a] p-3">
          <div className="px-2.5 pb-3 pt-1">
            <h2 className="text-[14px] font-semibold tracking-tight text-zinc-100">Ustawienia</h2>
            <p className="mt-0.5 text-[11px] text-zinc-500">OmniControl · config.json</p>
          </div>

          <nav className="flex-1 space-y-1">
            {TABS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium transition ${
                    active
                      ? "bg-[#0a84ff]/20 text-white"
                      : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${active ? "text-[#0a84ff]" : "text-zinc-500"}`}
                    strokeWidth={1.7}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="border-t border-white/[0.07] pt-2.5">
            {confirmReset ? (
              <div className="space-y-1.5 rounded-lg border border-red-500/25 bg-red-500/10 p-2">
                <p className="text-[11px] text-red-200">Przywrócić domyślne ustawienia?</p>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmReset(false);
                      void onResetAll();
                    }}
                    className="flex-1 rounded-md bg-red-500/80 py-1 text-[11px] font-medium text-white hover:bg-red-500"
                  >
                    Tak, resetuj
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="rounded-md bg-white/[0.08] px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.14]"
                  >
                    Anuluj
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] text-zinc-500 transition hover:bg-white/[0.05] hover:text-zinc-300"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Przywróć domyślne
              </button>
            )}
          </div>
        </aside>

        {/* Prawa kolumna z treścią */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.08] px-5">
            <div className="flex items-center gap-2">
              <span className="text-[14px] font-semibold text-zinc-100">
                {TABS.find((t) => t.id === tab)?.label}
              </span>
              {restartRequired && (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                  Wymagany restart aplikacji
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
              title="Zamknij (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4">
            {/* 1. OGÓLNE I OKNO */}
            {tab === "general" && (
              <div className="space-y-5">
                <section className="space-y-4 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-medium text-zinc-100">
                        Język interfejsu / Language
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">
                        Wybierz język aplikacji (Polski lub English).
                      </div>
                    </div>
                    <div className="inline-flex rounded-lg border border-white/[0.08] bg-black/35 p-0.5 text-[11.5px]">
                      {(
                        [
                          { id: "pl", label: "Polski" },
                          { id: "en", label: "English" },
                        ] as const
                      ).map((opt) => {
                        const active = (settings.general.language || "pl") === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void onUpdate({ general: { language: opt.id } })}
                            className={`rounded-md px-3 py-1 font-medium transition ${
                              active
                                ? "bg-[#0a84ff] text-white"
                                : "text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="border-t border-white/[0.06] pt-3.5">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[13px] font-medium text-zinc-100">
                          Rozmiar interfejsu (UI Scale)
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-500">
                          Powiększa paski, karty i okna bez zmiany rozmiaru ekranu telefonu (1:1 / Dopasuj). Skróty: Ctrl +, Ctrl −, Ctrl 0.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onUpdate({ general: { ui_scale: 1.0 } })}
                        className="shrink-0 rounded-md bg-white/[0.07] px-2 py-0.5 text-[12px] font-medium tabular-nums text-zinc-100 transition hover:bg-white/[0.14]"
                        title="Przywróć 100%"
                      >
                        {Math.round((settings.general.ui_scale ?? 1.1) * 100)}%
                      </button>
                    </div>

                    <input
                      type="range"
                      min={0.9}
                      max={1.4}
                      step={0.05}
                      value={settings.general.ui_scale ?? 1.1}
                      onChange={(e) =>
                        void onUpdate({ general: { ui_scale: Number(e.target.value) } })
                      }
                      className="h-1.5 w-full cursor-pointer accent-[#0a84ff]"
                    />

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {[1.0, 1.1, 1.2, 1.3, 1.4].map((preset) => {
                        const active = Math.abs((settings.general.ui_scale ?? 1.1) - preset) < 0.01;
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => void onUpdate({ general: { ui_scale: preset } })}
                            className={`rounded-md border px-2 py-0.5 text-[11px] tabular-nums transition ${
                              active
                                ? "border-[#0a84ff]/60 bg-[#0a84ff]/20 text-white"
                                : "border-white/[0.08] bg-black/25 text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200"
                            }`}
                          >
                            {Math.round(preset * 100)}%
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>

                <section className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#222225]/70 px-4 py-1">
                  <ToggleRow
                    label="Zawsze na wierzchu (Always on top)"
                    desc="Przypina okno OmniControl nad przeglądarką i innymi aplikacjami Windows."
                    checked={settings.general.always_on_top}
                    onChange={(v) => void onUpdate({ general: { always_on_top: v } })}
                  />
                  <ToggleRow
                    label="Automatyczne łączenie po podpięciu USB"
                    desc="Po wykryciu telefonu od razu próbuje połączyć się z uruchomionym WebDriverAgent."
                    checked={settings.general.auto_connect_usb}
                    onChange={(v) => void onUpdate({ general: { auto_connect_usb: v } })}
                  />
                  <ToggleRow
                    label="Pasek boczny otwarty przy starcie"
                    desc="Zapamiętuje domyślny stan listy urządzeń po uruchomieniu aplikacji."
                    checked={settings.general.sidebar_default_open}
                    onChange={(v) => void onUpdate({ general: { sidebar_default_open: v } })}
                  />
                </section>

                <section className="space-y-3 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-100">
                      Tryb wyświetlania ekranu
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-500">
                      Wybierz między fizycznym rozmiarem telefonu w milimetrach a dopasowaniem do wysokości okna.
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        {
                          id: "real_1_1",
                          title: "Rzeczywisty 1:1 (mm)",
                          desc: "Stały wymiar niezależnie od okna",
                        },
                        {
                          id: "fit_window",
                          title: "Dopasuj do okna",
                          desc: "Skaluje telefon do wysokości ekranu",
                        },
                      ] as { id: DisplayMode; title: string; desc: string }[]
                    ).map((opt) => {
                      const active = settings.general.display_mode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => void onUpdate({ general: { display_mode: opt.id } })}
                          className={`rounded-xl border px-3 py-2.5 text-left transition ${
                            active
                              ? "border-[#0a84ff] bg-[#0a84ff]/15 text-white"
                              : "border-white/[0.08] bg-black/20 text-zinc-300 hover:bg-white/[0.05]"
                          }`}
                        >
                          <div className="text-[12.5px] font-medium">{opt.title}</div>
                          <div className="mt-0.5 text-[11px] text-zinc-400">{opt.desc}</div>
                        </button>
                      );
                    })}
                  </div>

                  {settings.general.display_mode === "real_1_1" && (
                    <label className="block pt-1 text-[12px]">
                      <div className="mb-1 flex justify-between text-zinc-400">
                        <span>Kalibracja monitora (skala 1:1)</span>
                        <button
                          type="button"
                          onClick={() => void onUpdate({ general: { monitor_scale: 1 } })}
                          className="tabular-nums text-zinc-200 hover:text-[#0a84ff]"
                          title="Przywróć 100%"
                        >
                          {Math.round(settings.general.monitor_scale * 100)}%
                        </button>
                      </div>
                      <input
                        type="range"
                        min={0.75}
                        max={1.35}
                        step={0.01}
                        value={settings.general.monitor_scale}
                        onChange={(e) =>
                          void onUpdate({ general: { monitor_scale: Number(e.target.value) } })
                        }
                        className="h-1 w-full cursor-pointer accent-[#0a84ff]"
                      />
                    </label>
                  )}
                </section>

                <section className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#222225]/70 px-4 py-1">
                  <ToggleRow
                    label="Animacja kliknięć na ekranie (ripple)"
                    desc="Pokazuje delikatny krąg w miejscu dotknięcia myszką."
                    checked={settings.general.show_touch_ripple}
                    onChange={(v) => void onUpdate({ general: { show_touch_ripple: v } })}
                  />
                  <ToggleRow
                    label="Dymki potwierdzeń (HUD)"
                    desc="Krótkie powiadomienia nad dolnym paskiem po użyciu skrótów."
                    checked={settings.general.show_hud}
                    onChange={(v) => void onUpdate({ general: { show_hud: v } })}
                  />
                  <ToggleRow
                    label="Ramka obudowy wokół ekranu iPhone’a"
                    desc="Wyświetla zaokrągloną ciemną ramkę urządzenia wokół obrazu."
                    checked={settings.general.show_device_frame}
                    onChange={(v) => void onUpdate({ general: { show_device_frame: v } })}
                  />
                </section>
              </div>
            )}

            {/* 2. OBRAZ I WYDAJNOŚĆ */}
            {tab === "stream" && (
              <div className="space-y-5">
                <section className="rounded-xl border border-white/[0.08] bg-[#222225]/70 px-4 py-1">
                  <ToggleRow
                    label="Zapamiętuj ostatnie ustawienia płynności"
                    desc="Zmiany wprowadzone w dolnym panelu „Płynność i obraz” będą zapisywane w config.json na kolejne uruchomienia."
                    checked={settings.stream.remember_last_stream}
                    onChange={(v) => void onUpdate({ stream: { remember_last_stream: v } })}
                  />
                </section>

                <section className="space-y-3.5 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-medium text-zinc-100">
                        Domyślne parametry strumienia MJPEG
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">
                        Stosowane natychmiast dla aktywnego telefonu i przy każdym nowym połączeniu.
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-black/35 p-1">
                    {STREAM_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          void onUpdate({
                            stream: {
                              default_fps: preset.fps,
                              default_scale: preset.scale,
                              default_quality: preset.quality,
                            },
                          })
                        }
                        className={`rounded-md py-1.5 text-[12px] font-medium transition ${
                          activePreset === preset.id
                            ? "bg-[#3a3a3e] text-white shadow-sm"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-3 text-[12px]">
                    <label className="block">
                      <div className="mb-1 flex justify-between text-zinc-400">
                        <span>Domyślny limit klatek</span>
                        <span className="tabular-nums text-zinc-200">
                          {settings.stream.default_fps} FPS
                        </span>
                      </div>
                      <input
                        type="range"
                        min={15}
                        max={60}
                        step={5}
                        value={settings.stream.default_fps}
                        onChange={(e) =>
                          void onUpdate({ stream: { default_fps: Number(e.target.value) } })
                        }
                        className="h-1 w-full cursor-pointer accent-[#0a84ff]"
                      />
                    </label>

                    <label className="block">
                      <div className="mb-1 flex justify-between text-zinc-400">
                        <span>Domyślna skala rozdzielczości</span>
                        <span className="tabular-nums text-zinc-200">
                          {settings.stream.default_scale}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={25}
                        max={100}
                        step={5}
                        value={settings.stream.default_scale}
                        onChange={(e) =>
                          void onUpdate({ stream: { default_scale: Number(e.target.value) } })
                        }
                        className="h-1 w-full cursor-pointer accent-[#0a84ff]"
                      />
                    </label>

                    <label className="block">
                      <div className="mb-1 flex justify-between text-zinc-400">
                        <span>Domyślna jakość JPEG</span>
                        <span className="tabular-nums text-zinc-200">
                          {settings.stream.default_quality}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={15}
                        max={80}
                        step={5}
                        value={settings.stream.default_quality}
                        onChange={(e) =>
                          void onUpdate({ stream: { default_quality: Number(e.target.value) } })
                        }
                        className="h-1 w-full cursor-pointer accent-[#0a84ff]"
                      />
                    </label>
                  </div>
                </section>

                <section className="space-y-3 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[13px] font-medium text-zinc-100">
                        Preferowany tunel USB
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">
                        Zmiana natychmiast przełącza aktywny tunel podpiętego telefonu.
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        diag?.iproxy_available
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      {diag?.iproxy_available ? "iproxy.exe wykryte" : "Brak iproxy.exe"}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: "auto", label: "Automatyczny", desc: "iproxy → Python" },
                        { id: "iproxy", label: "Wymuś iproxy", desc: "Natywny binarek C" },
                        { id: "python", label: "Wymuś Python", desc: "pymobiledevice3" },
                      ] as { id: PreferredTunnel; label: string; desc: string }[]
                    ).map((opt) => {
                      const active = settings.stream.preferred_tunnel === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            void onUpdate({ stream: { preferred_tunnel: opt.id } }).then(() =>
                              void loadDiagnostics()
                            );
                          }}
                          className={`rounded-xl border px-3 py-2 text-left transition ${
                            active
                              ? "border-[#0a84ff] bg-[#0a84ff]/15 text-white"
                              : "border-white/[0.08] bg-black/20 text-zinc-300 hover:bg-white/[0.05]"
                          }`}
                        >
                          <div className="text-[12px] font-medium">{opt.label}</div>
                          <div className="mt-0.5 text-[10.5px] text-zinc-400">{opt.desc}</div>
                        </button>
                      );
                    })}
                  </div>

                  {diag?.iproxy_path && (
                    <div className="truncate rounded-lg bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-zinc-400">
                      {diag.iproxy_path}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* 3. STEROWANIE I SKRÓTY */}
            {tab === "controls" && (
              <div className="space-y-5">
                <section className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#222225]/70 px-4 py-1">
                  <ToggleRow
                    label="Bezpośrednie pisanie aktywne przy starcie"
                    desc="Pozwala od razu pisać z klawiatury komputera w polach tekstowych iPhone’a."
                    checked={settings.controls.direct_typing_on_start}
                    onChange={(v) => void onUpdate({ controls: { direct_typing_on_start: v } })}
                  />
                  <ToggleRow
                    label="Odwróć kierunek kółka myszy (naturalny iOS)"
                    desc="Przewijanie w dół przesuwa stronę w przeciwną stronę jak na gładziku/ekranie."
                    checked={settings.controls.invert_scroll}
                    onChange={(v) => void onUpdate({ controls: { invert_scroll: v } })}
                  />
                </section>

                <section className="space-y-3 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div className="text-[13px] font-medium text-zinc-100">
                    Czułość przewijania kółkiem myszy
                  </div>
                  <div className="grid grid-cols-2 gap-4 text-[12px]">
                    <label className="block">
                      <div className="mb-1 flex justify-between text-zinc-400">
                        <span>Skok przewijania</span>
                        <span className="tabular-nums text-zinc-200">
                          {settings.controls.scroll_distance_pct}% ekranu
                        </span>
                      </div>
                      <input
                        type="range"
                        min={15}
                        max={60}
                        step={1}
                        value={settings.controls.scroll_distance_pct}
                        onChange={(e) =>
                          void onUpdate({
                            controls: { scroll_distance_pct: Number(e.target.value) },
                          })
                        }
                        className="h-1 w-full cursor-pointer accent-[#0a84ff]"
                      />
                    </label>

                    <label className="block">
                      <div className="mb-1 flex justify-between text-zinc-400">
                        <span>Czas gestu (płynność)</span>
                        <span className="tabular-nums text-zinc-200">
                          {settings.controls.scroll_duration_ms} ms
                        </span>
                      </div>
                      <input
                        type="range"
                        min={100}
                        max={450}
                        step={10}
                        value={settings.controls.scroll_duration_ms}
                        onChange={(e) =>
                          void onUpdate({
                            controls: { scroll_duration_ms: Number(e.target.value) },
                          })
                        }
                        className="h-1 w-full cursor-pointer accent-[#0a84ff]"
                      />
                    </label>
                  </div>
                </section>

                <section className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-100">
                      Zachowanie klawisza Esc (gdy panele są zamknięte)
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-500">
                      Gdy otwarty jest panel lub okno ustawień, Esc zawsze najpierw je zamyka.
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: "home", label: "Ekran główny (Home)" },
                        { id: "back", label: "Gest Wstecz" },
                        { id: "close_only", label: "Tylko zamykaj panele" },
                      ] as { id: EscBehavior; label: string }[]
                    ).map((opt) => {
                      const active = settings.controls.esc_behavior === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => void onUpdate({ controls: { esc_behavior: opt.id } })}
                          className={`rounded-lg border px-3 py-2 text-[12px] font-medium transition ${
                            active
                              ? "border-[#0a84ff] bg-[#0a84ff]/15 text-white"
                              : "border-white/[0.08] bg-black/20 text-zinc-300 hover:bg-white/[0.05]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-medium text-zinc-100">
                        Skróty klawiszowe
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">
                        Kliknij przycisk ze skrótem i naciśnij nową kombinację (z Ctrl, Alt lub klawisz F1–F12).
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void onUpdate({ controls: { shortcuts: { ...DEFAULT_SHORTCUTS } } });
                        onNotify("Przywrócono domyślne skróty");
                      }}
                      className="rounded-md border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300 transition hover:bg-white/[0.09]"
                    >
                      Resetuj skróty
                    </button>
                  </div>

                  <div className="divide-y divide-white/[0.06]">
                    {SHORTCUT_META.map((item) => {
                      const isRecording = recordingAction === item.action;
                      const currentCombo =
                        settings.controls.shortcuts[item.action] || DEFAULT_SHORTCUTS[item.action];
                      return (
                        <div
                          key={item.action}
                          className="flex items-center justify-between gap-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-medium text-zinc-200">
                              {item.label}
                            </div>
                            <div className="text-[11px] text-zinc-500">{item.desc}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setRecordingAction(isRecording ? null : item.action)
                            }
                            className={`shrink-0 rounded-lg border px-2.5 py-1 font-mono text-[11px] transition ${
                              isRecording
                                ? "animate-pulse border-[#0a84ff] bg-[#0a84ff]/20 text-[#66b3ff]"
                                : "border-white/[0.1] bg-black/35 text-zinc-200 hover:border-white/[0.25]"
                            }`}
                          >
                            {isRecording
                              ? "Naciśnij skrót..."
                              : formatShortcutLabel(currentCombo)}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}

            {/* 4. PLIKI I KOPIE ZAPASOWE */}
            {tab === "files" && (
              <div className="space-y-5">
                <section className="space-y-3 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-medium text-zinc-100">
                        Folder eksportu zdjęć i filmów (DCIM)
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">
                        Lokalizacja szybkiego zgrywania rolki aparatu po USB (działa bez WebDriverAgent).
                      </div>
                    </div>
                    {diag && (
                      <span className="rounded-full bg-white/[0.07] px-2.5 py-0.5 text-[11px] tabular-nums text-zinc-300">
                        Zajęte: {formatSize(diag.photos_size_mb)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={photosDir}
                      onChange={(e) => setPhotosDir(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-black/35 px-3 py-1.5 font-mono text-[12px] text-zinc-200 focus:border-[#0a84ff] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={busyAction === "browse_photos"}
                      onClick={() => void handleBrowseFolder("photos")}
                      className="rounded-lg border border-white/[0.1] bg-white/[0.06] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.12] disabled:opacity-50"
                    >
                      Wybierz...
                    </button>
                    <button
                      type="button"
                      onClick={() => void openSystemFolder("photos")}
                      className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.06] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.12]"
                      title="Otwórz w Eksploratorze Windows"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Otwórz
                    </button>
                  </div>
                </section>

                <section className="space-y-3 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-medium text-zinc-100">
                        Folder kopii zapasowych iPhone’a
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">
                        Lokalizacja zapisu lokalnych kopii wykonywanych przez moduł Kopia.
                      </div>
                    </div>
                    {diag && (
                      <span className="rounded-full bg-white/[0.07] px-2.5 py-0.5 text-[11px] tabular-nums text-zinc-300">
                        Zajęte: {formatSize(diag.backups_size_mb)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={backupsDir}
                      onChange={(e) => setBackupsDir(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-black/35 px-3 py-1.5 font-mono text-[12px] text-zinc-200 focus:border-[#0a84ff] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={busyAction === "browse_backups"}
                      onClick={() => void handleBrowseFolder("backups")}
                      className="rounded-lg border border-white/[0.1] bg-white/[0.06] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.12] disabled:opacity-50"
                    >
                      Wybierz...
                    </button>
                    <button
                      type="button"
                      onClick={() => void openSystemFolder("backups")}
                      className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.06] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.12]"
                      title="Otwórz w Eksploratorze Windows"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Otwórz
                    </button>
                  </div>
                </section>

                <section className="space-y-3 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-medium text-zinc-100">
                        Folder nagrań ekranu (MP4)
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">
                        Lokalizacja zapisu filmów nagrywanych w trybie pełnego sterowania WDA.
                      </div>
                    </div>
                    {diag?.recordings_size_mb !== undefined && (
                      <span className="rounded-full bg-white/[0.07] px-2.5 py-0.5 text-[11px] tabular-nums text-zinc-300">
                        Zajęte: {formatSize(diag.recordings_size_mb)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={recordingsDir}
                      onChange={(e) => setRecordingsDir(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-black/35 px-3 py-1.5 font-mono text-[12px] text-zinc-200 focus:border-[#0a84ff] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={busyAction === "browse_recordings"}
                      onClick={() => void handleBrowseFolder("recordings")}
                      className="rounded-lg border border-white/[0.1] bg-white/[0.06] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.12] disabled:opacity-50"
                    >
                      Wybierz...
                    </button>
                    <button
                      type="button"
                      onClick={() => void openSystemFolder("recordings")}
                      className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.06] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.12]"
                      title="Otwórz w Eksploratorze Windows"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Otwórz
                    </button>
                  </div>
                </section>

                <section className="space-y-3 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-100">
                      Zrzuty ekranu (PNG)
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-500">
                      Zrzuty zapisywane są bezpośrednio przez silnik Pythona — bez okna pobierania przeglądarki.
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={screenshotsDir}
                      onChange={(e) => setScreenshotsDir(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-black/35 px-3 py-1.5 font-mono text-[12px] text-zinc-200 focus:border-[#0a84ff] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={busyAction === "browse_screenshots"}
                      onClick={() => void handleBrowseFolder("screenshots")}
                      className="rounded-lg border border-white/[0.1] bg-white/[0.06] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.12] disabled:opacity-50"
                    >
                      Wybierz...
                    </button>
                    <button
                      type="button"
                      onClick={() => void openSystemFolder("screenshots")}
                      className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.06] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.12]"
                      title="Otwórz w Eksploratorze Windows"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Otwórz
                    </button>
                  </div>

                  <div className="divide-y divide-white/[0.06] pt-1">
                    <ToggleRow
                      label="Zapisuj zrzuty ekranu na dysku"
                      desc="Tworzy plik PNG z datą w wybranym folderze powyżej."
                      checked={settings.files.screenshot_save_to_disk}
                      onChange={(v) => void onUpdate({ files: { screenshot_save_to_disk: v } })}
                    />
                    <ToggleRow
                      label="Kopiuj zrzut ekranu od razu do schowka Windows"
                      desc="Możesz natychmiast wkleić obraz przez Ctrl + V w Discordzie, komunikatorze lub edytorze."
                      checked={settings.files.screenshot_copy_clipboard}
                      onChange={(v) =>
                        void onUpdate({ files: { screenshot_copy_clipboard: v } })
                      }
                    />
                  </div>
                </section>

                {pathsDirty && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleSavePaths()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a84ff] px-4 py-1.5 text-[12px] font-medium text-white transition hover:bg-[#1b8fff]"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Zapisz wpisane ścieżki
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 5. SILNIK iOS I DIAGNOSTYKA */}
            {tab === "engine" && (
              <div className="space-y-5">
                <section className="rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-[13px] font-medium text-zinc-100">
                      <Activity className="h-4 w-4 text-[#0a84ff]" />
                      Status usług lokalnych
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadDiagnostics()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.09]"
                    >
                      <RefreshCw className={`h-3 w-3 ${diagLoading ? "animate-spin" : ""}`} />
                      Odśwież
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {[
                      {
                        label: "Silnik Python",
                        ok: Boolean(diag?.engine_online),
                        detail: diag ? `Port ${diag.engine_port}` : "Offline",
                      },
                      {
                        label: "Tunel USB (tunneld)",
                        ok: Boolean(diag?.tunneld_running),
                        detail: diag?.tunneld_running ? "Aktywny (49151)" : "Wyłączony",
                      },
                      {
                        label: "Natywne iproxy",
                        ok: Boolean(diag?.iproxy_available),
                        detail: diag?.iproxy_available ? "Gotowe" : "Brak pliku",
                      },
                      {
                        label: "Aktywne WDA",
                        ok: Boolean(diag?.active_devices.some((d) => d.state === "ready")),
                        detail:
                          diag?.active_devices[0]
                            ? `${diag.active_devices[0].tunnel_backend} · ${diag.active_devices[0].wda_port}`
                            : "Brak sesji",
                      },
                    ].map((card) => (
                      <div
                        key={card.label}
                        className="rounded-lg border border-white/[0.06] bg-black/30 px-3 py-2"
                      >
                        <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              card.ok ? "bg-emerald-400" : "bg-zinc-600"
                            }`}
                          />
                          <span className="truncate">{card.label}</span>
                        </div>
                        <div className="mt-1 truncate text-[12px] font-medium text-zinc-200">
                          {card.detail}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyAction === "restart_tunnel"}
                      onClick={() => void handleRestartTunnel()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.1] disabled:opacity-50"
                    >
                      {busyAction === "restart_tunnel" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      Zrestartuj tunel USB
                    </button>

                    {!diag?.tunneld_running && (
                      <button
                        type="button"
                        onClick={() => {
                          void startTunneld();
                          onNotify("Uruchamianie tunneld (zatwierdź UAC)...");
                          window.setTimeout(() => void loadDiagnostics(), 2500);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.1]"
                      >
                        Uruchom tunneld (Admin)
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busyAction === "clear_cache"}
                      onClick={() => void handleClearCache()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.1] disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Wyczyść cache aplikacji
                    </button>

                    <button
                      type="button"
                      onClick={() => void openSystemFolder("root")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.1]"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Folder OmniControl
                    </button>
                  </div>
                </section>

                <section className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-100">
                      Zapamiętane Bundle ID (WebDriverAgent)
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-500">
                      Przyspiesza start WDA, pomijając skanowanie listy aplikacji przy każdym uruchomieniu.
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={bundleIdDraft}
                      onChange={(e) => setBundleIdDraft(e.target.value)}
                      placeholder="np. com.facebook.WebDriverAgentRunner.xctrunner.XXXXXXXXXX"
                      className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-black/35 px-3 py-1.5 font-mono text-[11.5px] text-zinc-200 placeholder-zinc-600 focus:border-[#0a84ff] focus:outline-none"
                    />
                    {bundleDirty && (
                      <button
                        type="button"
                        onClick={() => {
                          void onUpdate({
                            ios_engine: { wda_bundle_id: bundleIdDraft.trim() },
                          });
                          onNotify("Zapisano Bundle ID WDA");
                        }}
                        className="rounded-lg bg-[#0a84ff] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#1b8fff]"
                      >
                        Zapisz
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyAction === "detect_wda"}
                      onClick={() => void handleDetectWda()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.06] px-3 py-1.5 text-[12px] text-zinc-200 transition hover:bg-white/[0.12] disabled:opacity-50"
                    >
                      {busyAction === "detect_wda" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Search className="h-3.5 w-3.5" />
                      )}
                      Wykryj ponownie
                    </button>
                  </div>
                </section>

                <section className="space-y-3 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[13px] font-medium text-zinc-100">Porty lokalne</div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">
                        Zmień tylko w razie konfliktu z innym oprogramowaniem (zmiana wymaga restartu OmniControl).
                      </div>
                    </div>
                    {portsDirty && (
                      <button
                        type="button"
                        onClick={() => void handleSavePorts()}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0a84ff] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#1b8fff]"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Zapisz porty
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-3 text-[12px]">
                    <label className="block">
                      <span className="mb-1 block text-zinc-400">Silnik API</span>
                      <input
                        type="number"
                        min={1024}
                        max={65535}
                        value={enginePortDraft}
                        onChange={(e) => setEnginePortDraft(e.target.value)}
                        className="w-full rounded-lg border border-white/[0.1] bg-black/35 px-2.5 py-1.5 font-mono text-zinc-200 focus:border-[#0a84ff] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-zinc-400">WDA (bazowy)</span>
                      <input
                        type="number"
                        min={1024}
                        max={65535}
                        value={wdaPortDraft}
                        onChange={(e) => setWdaPortDraft(e.target.value)}
                        className="w-full rounded-lg border border-white/[0.1] bg-black/35 px-2.5 py-1.5 font-mono text-zinc-200 focus:border-[#0a84ff] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-zinc-400">MJPEG (bazowy)</span>
                      <input
                        type="number"
                        min={1024}
                        max={65535}
                        value={mjpegPortDraft}
                        onChange={(e) => setMjpegPortDraft(e.target.value)}
                        className="w-full rounded-lg border border-white/[0.1] bg-black/35 px-2.5 py-1.5 font-mono text-zinc-200 focus:border-[#0a84ff] focus:outline-none"
                      />
                    </label>
                  </div>
                </section>

                <section className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#222225]/70 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[13px] font-medium text-zinc-100">
                      <Terminal className="h-4 w-4 text-zinc-400" />
                      Logi silnika Pythona
                    </div>
                    <div className="flex items-center gap-1 rounded-lg bg-black/35 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setLogSource("out")}
                        className={`rounded-md px-2.5 py-1 font-medium transition ${
                          logSource === "out"
                            ? "bg-[#3a3a3e] text-white"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        backend_out.log
                      </button>
                      <button
                        type="button"
                        onClick={() => setLogSource("err")}
                        className={`rounded-md px-2.5 py-1 font-medium transition ${
                          logSource === "err"
                            ? "bg-[#3a3a3e] text-white"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        backend_err.log
                      </button>
                    </div>
                  </div>

                  <div className="max-h-44 overflow-y-auto rounded-lg border border-white/[0.06] bg-black/50 p-2.5 font-mono text-[10.5px] leading-relaxed text-zinc-400">
                    {currentLogs.length === 0 ? (
                      <div className="py-4 text-center text-zinc-600">Brak wpisów w tym logu.</div>
                    ) : (
                      currentLogs.map((line, i) => (
                        <div key={i} className="break-all">
                          {line}
                        </div>
                      ))
                    )}
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
