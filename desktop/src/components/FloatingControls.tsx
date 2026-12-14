import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  ChevronLeft,
  Home,
  Keyboard,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Unlock,
  Volume1,
  Volume2,
  X,
} from "lucide-react";
import {
  activateDeviceApp,
  fetchDeviceApps,
  terminateDeviceApp,
  type AppItem,
  type DeviceInfo,
  type DisplayMode,
  type EscBehavior,
  type HardwareButton,
  type StreamSettings,
} from "../lib/api";
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_META,
  formatShortcutLabel,
  matchesShortcut,
  type ShortcutMap,
} from "../lib/shortcuts";

export type ControlPanel = "none" | "shortcuts" | "quality" | "apps";

interface FloatingControlsProps {
  device: DeviceInfo;
  panel: ControlPanel;
  onPanelChange: (panel: ControlPanel) => void;
  onNotify?: (message: string) => void;
  directTyping: boolean;
  onToggleDirectTyping: () => void;
  hudMessage: string | null;
  displayMode: DisplayMode;
  monitorScale: number;
  onMonitorScaleChange: (scale: number) => void;
  shortcuts: ShortcutMap;
  escBehavior: EscBehavior;
  onOpenSettings: () => void;
  onButton: (btn: HardwareButton) => void;
  onScreenshot: () => void;
  onUpdateStream: (settings: StreamSettings) => void;
}

const PRESETS: { id: string; label: string; settings: StreamSettings }[] = [
  { id: "smooth", label: "Płynny", settings: { fps: 60, scale: 35, quality: 20 } },
  { id: "balanced", label: "Zbalansowany", settings: { fps: 45, scale: 50, quality: 30 } },
  { id: "sharp", label: "Ostry", settings: { fps: 30, scale: 75, quality: 55 } },
];

const ESC_LABELS: Record<EscBehavior, string> = {
  home: "Ekran główny (Home)",
  back: "Gest Wstecz",
  close_only: "Tylko zamykanie paneli",
};

export function FloatingControls({
  device,
  panel,
  onPanelChange,
  onNotify,
  directTyping,
  onToggleDirectTyping,
  hudMessage,
  displayMode,
  monitorScale,
  onMonitorScaleChange,
  shortcuts,
  escBehavior,
  onOpenSettings,
  onButton,
  onScreenshot,
  onUpdateStream,
}: FloatingControlsProps) {
  const [localSettings, setLocalSettings] = useState<StreamSettings>({
    fps: device.stream_fps ?? 45,
    scale: device.stream_scale ?? 50,
    quality: device.stream_quality ?? 30,
  });
  const [apps, setApps] = useState<AppItem[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [appQuery, setAppQuery] = useState("");
  const [busyBundle, setBusyBundle] = useState<string | null>(null);

  const debounceRef = useRef<number | null>(null);
  const lastEditRef = useRef<number>(0);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (Date.now() - lastEditRef.current < 1500) return;
    setLocalSettings({
      fps: device.stream_fps ?? 45,
      scale: device.stream_scale ?? 50,
      quality: device.stream_quality ?? 30,
    });
  }, [device.id, device.stream_fps, device.stream_scale, device.stream_quality]);

  const loadApps = useCallback(
    async (refresh = false) => {
      setAppsLoading(true);
      setAppsError(null);
      try {
        const list = await fetchDeviceApps(device.id, refresh);
        setApps(list);
      } catch {
        setAppsError("Nie udało się pobrać listy aplikacji.");
      } finally {
        setAppsLoading(false);
      }
    },
    [device.id]
  );

  useEffect(() => {
    if (panel === "apps") {
      setAppQuery("");
      void loadApps(false);
    }
  }, [panel, loadApps]);

  useEffect(() => {
    if (panel === "none") return;
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        onPanelChange("none");
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    return () => window.removeEventListener("mousedown", handlePointerDown);
  }, [panel, onPanelChange]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, []);

  const filteredApps = useMemo(() => {
    const q = appQuery.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter(
      (a) => a.name.toLowerCase().includes(q) || a.bundle_id.toLowerCase().includes(q)
    );
  }, [apps, appQuery]);

  const handleActivateApp = async (app: AppItem) => {
    setBusyBundle(app.bundle_id);
    try {
      await activateDeviceApp(device.id, app.bundle_id);
      onPanelChange("none");
      onNotify?.(`Otwarto: ${app.name}`);
    } catch {
      onNotify?.(`Nie udało się otworzyć: ${app.name}`);
    } finally {
      setBusyBundle(null);
    }
  };

  const handleTerminateApp = async (e: React.MouseEvent, app: AppItem) => {
    e.stopPropagation();
    setBusyBundle(app.bundle_id);
    try {
      await terminateDeviceApp(device.id, app.bundle_id);
      setApps((prev) =>
        prev.map((a) =>
          a.bundle_id === app.bundle_id ? { ...a, active: false, running: false, recent: false } : a
        )
      );
      onNotify?.(`Zamknięto: ${app.name}`);
    } finally {
      setBusyBundle(null);
    }
  };

  const applyPreset = (settings: StreamSettings) => {
    lastEditRef.current = Date.now();
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    setLocalSettings(settings);
    onUpdateStream(settings);
  };

  const updateSlider = (key: keyof StreamSettings, value: number) => {
    lastEditRef.current = Date.now();
    const next = { ...localSettings, [key]: value };
    setLocalSettings(next);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      onUpdateStream(next);
    }, 180);
  };

  const activePreset = PRESETS.find(
    (p) =>
      p.settings.fps === localSettings.fps &&
      p.settings.scale === localSettings.scale &&
      p.settings.quality === localSettings.quality
  )?.id;

  const shortcutFor = (action: keyof ShortcutMap) =>
    formatShortcutLabel(shortcuts[action] || DEFAULT_SHORTCUTS[action]);

  const preventFocus = (e: React.MouseEvent) => e.preventDefault();
  const iconBtn =
    "flex h-8 w-8 items-center justify-center rounded-full text-zinc-300 transition hover:bg-white/[0.1] hover:text-white active:scale-95";

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-30 flex justify-center">
      <div className="ui-scaled flex flex-col items-center gap-2">
      <div ref={rootRef} className="pointer-events-auto relative flex flex-col items-center">
        {hudMessage && panel === "none" && (
          <div className="pointer-events-none absolute bottom-full mb-3 whitespace-nowrap rounded-full border border-white/[0.1] bg-[#1e1e21]/92 px-3.5 py-1.5 text-[12px] font-medium text-zinc-100 shadow-xl backdrop-blur-xl">
            {hudMessage}
          </div>
        )}

        {panel === "apps" && (
          <div className="absolute bottom-full mb-3 flex max-h-[min(440px,calc(100vh-140px))] w-84 flex-col rounded-2xl border border-white/[0.1] bg-[#222225]/96 p-3.5 shadow-2xl backdrop-blur-xl">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-zinc-200">Przełącznik aplikacji</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onMouseDown={preventFocus}
                  onClick={() => void loadApps(true)}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/[0.1] hover:text-white"
                  title="Odśwież listę aplikacji"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${appsLoading ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  onMouseDown={preventFocus}
                  onClick={() => onPanelChange("none")}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/[0.1] hover:text-white"
                  title="Zamknij (Esc)"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mb-2.5 flex items-center gap-2 rounded-lg border border-white/[0.08] bg-black/35 px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              <input
                autoFocus
                type="text"
                value={appQuery}
                onChange={(e) => setAppQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Escape" ||
                    matchesShortcut(e.nativeEvent, shortcuts.app_switcher)
                  ) {
                    e.preventDefault();
                    onPanelChange("none");
                  } else if (e.key === "Enter" && filteredApps.length > 0) {
                    e.preventDefault();
                    void handleActivateApp(filteredApps[0]);
                  }
                }}
                placeholder="Szukaj aplikacji i naciśnij Enter..."
                className="w-full bg-transparent text-[12px] text-zinc-100 placeholder-zinc-500 focus:outline-none"
              />
            </div>

            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {appsLoading && apps.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Wczytywanie aplikacji...
                </div>
              ) : appsError ? (
                <div className="py-6 text-center text-[12px] text-red-400">{appsError}</div>
              ) : filteredApps.length === 0 ? (
                <div className="py-6 text-center text-[12px] text-zinc-500">
                  Brak pasujących aplikacji
                </div>
              ) : (
                filteredApps.map((app) => {
                  const isBusy = busyBundle === app.bundle_id;
                  return (
                    <div
                      key={app.bundle_id}
                      onClick={() => void handleActivateApp(app)}
                      className={`group flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 transition ${
                        app.active
                          ? "bg-[#0a84ff]/20 text-white"
                          : "text-zinc-200 hover:bg-white/[0.07]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              app.active
                                ? "bg-emerald-400"
                                : app.running || app.recent
                                  ? "bg-[#0a84ff]"
                                  : "bg-zinc-600"
                            }`}
                          />
                          <span className="truncate text-[12px] font-medium">{app.name}</span>
                        </div>
                        <div className="truncate pl-3 text-[10px] text-zinc-500">
                          {app.active
                            ? "Aktywna teraz"
                            : app.running
                              ? "Działa w tle"
                              : app.recent
                                ? "Ostatnio używana"
                                : app.bundle_id}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isBusy}
                        onMouseDown={preventFocus}
                        onClick={(e) => void handleTerminateApp(e, app)}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-500 opacity-70 transition hover:bg-red-500/20 hover:text-red-300 group-hover:opacity-100"
                        title="Wymuś zamknięcie aplikacji"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <X className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {panel === "shortcuts" && (
          <div className="absolute bottom-full mb-3 max-h-[calc(100vh-140px)] w-80 overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#222225]/95 p-3.5 shadow-2xl backdrop-blur-xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-zinc-200">Klawiatura i skróty</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onMouseDown={preventFocus}
                  onClick={() => {
                    onPanelChange("none");
                    onOpenSettings();
                  }}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/[0.1] hover:text-white"
                  title="Edytuj skróty w Ustawieniach"
                >
                  <Settings className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={preventFocus}
                  onClick={() => onPanelChange("none")}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/[0.1] hover:text-white"
                  title="Zamknij (Esc)"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mb-3 flex items-center justify-between rounded-xl border border-white/[0.08] bg-black/30 px-3 py-2.5">
              <div>
                <div className="text-[12px] font-medium text-zinc-100">Bezpośrednie pisanie</div>
                <div className="text-[11px] text-zinc-500">
                  Pisz prosto z klawiatury PC w polach iPhone’a
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={directTyping}
                onMouseDown={preventFocus}
                onClick={onToggleDirectTyping}
                className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                  directTyping ? "bg-[#0a84ff]" : "bg-zinc-700"
                }`}
              >
                <span
                  className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                    directTyping ? "translate-x-4" : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between py-0.5 text-[11px]">
                <span className="text-zinc-400">{ESC_LABELS[escBehavior]}</span>
                <kbd className="rounded-md border border-white/[0.1] bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                  Esc
                </kbd>
              </div>
              {SHORTCUT_META.map((item) => (
                <div
                  key={item.action}
                  className="flex items-center justify-between py-0.5 text-[11px]"
                >
                  <span className="text-zinc-400">{item.label}</span>
                  <kbd className="rounded-md border border-white/[0.1] bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                    {shortcutFor(item.action)}
                  </kbd>
                </div>
              ))}
              <div className="flex items-center justify-between py-0.5 text-[11px]">
                <span className="text-zinc-400">Przewijanie ekranu</span>
                <kbd className="rounded-md border border-white/[0.1] bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                  PgUp / PgDn
                </kbd>
              </div>
            </div>
          </div>
        )}

        {panel === "quality" && (
          <div className="absolute bottom-full mb-3 max-h-[calc(100vh-140px)] w-80 overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#222225]/95 p-3.5 shadow-2xl backdrop-blur-xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-medium text-zinc-200">Płynność i obraz</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    device.tunnel_backend === "iproxy"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-white/[0.07] text-zinc-400"
                  }`}
                >
                  {device.tunnel_backend === "iproxy" ? "Tunel iproxy" : "Tunel Python"}
                </span>
              </div>
              <button
                type="button"
                onMouseDown={preventFocus}
                onClick={() => onPanelChange("none")}
                className="flex h-6 w-6 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/[0.1] hover:text-white"
                title="Zamknij (Esc)"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mb-3.5 grid grid-cols-3 gap-1 rounded-lg bg-black/35 p-1">
              {PRESETS.map((preset) => {
                const active = activePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onMouseDown={preventFocus}
                    onClick={() => applyPreset(preset.settings)}
                    className={`rounded-md py-1 text-[11px] font-medium transition ${
                      active
                        ? "bg-[#3a3a3e] text-white shadow-sm"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="space-y-2.5 text-[11px]">
              <label className="block">
                <div className="mb-1 flex justify-between text-zinc-400">
                  <span>Limit klatek</span>
                  <span className="tabular-nums text-zinc-200">{localSettings.fps} FPS</span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={60}
                  step={5}
                  value={localSettings.fps}
                  onChange={(e) => updateSlider("fps", Number(e.target.value))}
                  className="h-1 w-full cursor-pointer accent-[#0a84ff]"
                />
              </label>

              <label className="block">
                <div className="mb-1 flex justify-between text-zinc-400">
                  <span>Skala rozdzielczości</span>
                  <span className="tabular-nums text-zinc-200">{localSettings.scale}%</span>
                </div>
                <input
                  type="range"
                  min={25}
                  max={100}
                  step={5}
                  value={localSettings.scale}
                  onChange={(e) => updateSlider("scale", Number(e.target.value))}
                  className="h-1 w-full cursor-pointer accent-[#0a84ff]"
                />
              </label>

              <label className="block">
                <div className="mb-1 flex justify-between text-zinc-400">
                  <span>Jakość JPEG</span>
                  <span className="tabular-nums text-zinc-200">{localSettings.quality}%</span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={80}
                  step={5}
                  value={localSettings.quality}
                  onChange={(e) => updateSlider("quality", Number(e.target.value))}
                  className="h-1 w-full cursor-pointer accent-[#0a84ff]"
                />
              </label>

              {displayMode === "real_1_1" && (
                <div className="border-t border-white/[0.08] pt-2.5">
                  <label className="block">
                    <div className="mb-1 flex justify-between text-zinc-400">
                      <span>Kalibracja rozmiaru 1:1</span>
                      <button
                        type="button"
                        onMouseDown={preventFocus}
                        onClick={() => onMonitorScaleChange(1)}
                        className="tabular-nums text-zinc-200 hover:text-[#0a84ff]"
                        title="Kliknij, aby przywrócić 100%"
                      >
                        {Math.round(monitorScale * 100)}%
                      </button>
                    </div>
                    <input
                      type="range"
                      min={0.75}
                      max={1.35}
                      step={0.01}
                      value={monitorScale}
                      onChange={(e) => onMonitorScaleChange(Number(e.target.value))}
                      className="h-1 w-full cursor-pointer accent-[#0a84ff]"
                    />
                  </label>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#222225]/92 px-2 py-1.5 shadow-2xl backdrop-blur-xl">
          <button
            className={iconBtn}
            onMouseDown={preventFocus}
            onClick={() => onButton("back")}
            title={`Wstecz (${shortcutFor("back")})`}
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={1.8} />
          </button>
          <button
            className={iconBtn}
            onMouseDown={preventFocus}
            onClick={() => onButton("home")}
            title="Ekran główny (Home)"
          >
            <Home className="h-4 w-4" strokeWidth={1.7} />
          </button>
          <button
            className={`${iconBtn} ${panel === "apps" ? "bg-white/[0.14] text-white" : ""}`}
            onMouseDown={preventFocus}
            onClick={() => onPanelChange(panel === "apps" ? "none" : "apps")}
            title={`Przełącznik aplikacji (${shortcutFor("app_switcher")})`}
          >
            <Layers className="h-4 w-4" strokeWidth={1.7} />
          </button>

          <div className="mx-1 h-4 w-px bg-white/[0.1]" />

          <button
            className={iconBtn}
            onMouseDown={preventFocus}
            onClick={() => onButton("unlock")}
            title={`Odblokuj (${shortcutFor("unlock")})`}
          >
            <Unlock className="h-4 w-4" strokeWidth={1.7} />
          </button>
          <button
            className={iconBtn}
            onMouseDown={preventFocus}
            onClick={() => onButton("lock")}
            title={`Zablokuj ekran (${shortcutFor("lock")})`}
          >
            <Lock className="h-4 w-4" strokeWidth={1.7} />
          </button>

          <div className="mx-1 h-4 w-px bg-white/[0.1]" />

          <button
            className={iconBtn}
            onMouseDown={preventFocus}
            onClick={() => onButton("volumeDown")}
            title={`Ciszej (${shortcutFor("volume_down")})`}
          >
            <Volume1 className="h-4 w-4" strokeWidth={1.7} />
          </button>
          <button
            className={iconBtn}
            onMouseDown={preventFocus}
            onClick={() => onButton("volumeUp")}
            title={`Głośniej (${shortcutFor("volume_up")})`}
          >
            <Volume2 className="h-4 w-4" strokeWidth={1.7} />
          </button>

          <div className="mx-1 h-4 w-px bg-white/[0.1]" />

          <button
            className={`${iconBtn} relative ${
              panel === "shortcuts"
                ? "bg-white/[0.14] text-white"
                : directTyping
                  ? "text-[#0a84ff] hover:text-[#3b9cff]"
                  : ""
            }`}
            onMouseDown={preventFocus}
            onClick={() => onPanelChange(panel === "shortcuts" ? "none" : "shortcuts")}
            title={`Klawiatura bezpośrednia ${directTyping ? "aktywna" : "wyłączona"} · Skróty (${shortcutFor("toggle_typing")})`}
          >
            <Keyboard className="h-4 w-4" strokeWidth={1.7} />
            {directTyping && (
              <span className="absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full bg-[#0a84ff]" />
            )}
          </button>
          <button
            className={`${iconBtn} ${panel === "quality" ? "bg-white/[0.14] text-white" : ""}`}
            onMouseDown={preventFocus}
            onClick={() => onPanelChange(panel === "quality" ? "none" : "quality")}
            title="Płynność i obraz"
          >
            <SlidersHorizontal className="h-4 w-4" strokeWidth={1.7} />
          </button>
          <button
            className={iconBtn}
            onMouseDown={preventFocus}
            onClick={onScreenshot}
            title={`Zrzut ekranu (${shortcutFor("screenshot")})`}
          >
            <Camera className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>
      </div>
      </div>
    </div>
  );
}
