import { useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FolderOpen,
  HardDriveDownload,
  Home,
  Layers,
  Loader2,
  Lock,
  MonitorPlay,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Square,
  Terminal,
  Undo2,
  Unlock,
  Volume1,
  Volume2,
} from "lucide-react";
import type {
  AndroidExportScope,
  DeviceHealthInfo,
  DeviceInfo,
  DeviceServicesState,
  HardwareButton,
  ScrcpyStartOptions,
} from "../lib/api";
import { DeviceHealthCard, type HealthLiveState } from "./DeviceHealthCard";

interface AndroidWorkspaceProps {
  device: DeviceInfo;
  services: DeviceServicesState | null;
  health: DeviceHealthInfo | null;
  healthLive: HealthLiveState | null;
  healthLoading: boolean;
  scrcpyBusy: boolean;
  onRefreshDevices: () => void;
  onRefreshHealth: () => void;
  onStartScrcpy: (options: ScrcpyStartOptions) => void;
  onStopScrcpy: () => void;
  onStartExport: (
    scope: AndroidExportScope,
    skipExisting: boolean,
    organizeByDate: boolean
  ) => void;
  onCancelExport: () => void;
  onOpenExportFolder: () => void;
  onScreenshot: () => void;
  onButton: (btn: HardwareButton, label: string) => void;
}

const SCOPE_OPTIONS: { id: AndroidExportScope; title: string; desc: string }[] = [
  { id: "dcim", title: "Zdjęcia i filmy", desc: "/DCIM" },
  { id: "downloads", title: "Pobrane", desc: "/Download" },
  { id: "pictures", title: "Obrazy", desc: "/Pictures" },
  { id: "messengers", title: "Komunikatory", desc: "WhatsApp, Telegram, Signal" },
  { id: "all_media", title: "Wszystko razem", desc: "DCIM + Pobrane + Obrazy + Komunikatory" },
];

function formatSize(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

export function AndroidWorkspace({
  device,
  services,
  health,
  healthLive,
  healthLoading,
  scrcpyBusy,
  onRefreshDevices,
  onRefreshHealth,
  onStartScrcpy,
  onStopScrcpy,
  onStartExport,
  onCancelExport,
  onOpenExportFolder,
  onScreenshot,
  onButton,
}: AndroidWorkspaceProps) {
  const [scope, setScope] = useState<AndroidExportScope>(
    services?.android_export?.scope ?? "dcim"
  );
  const [skipExisting, setSkipExisting] = useState(true);
  const [organizeByDate, setOrganizeByDate] = useState(true);

  const [maxSize, setMaxSize] = useState<number>(1280);
  const [maxFps, setMaxFps] = useState<number>(60);
  const [bitRateMbps, setBitRateMbps] = useState<number>(8);
  const [stayAwake, setStayAwake] = useState(true);
  const [turnScreenOff, setTurnScreenOff] = useState(false);
  const [noAudio, setNoAudio] = useState(false);

  // Stan nieautoryzowanego debugowania USB
  if (device.state === "untrusted") {
    return (
      <div className="w-full max-w-2xl space-y-4">
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/25 bg-amber-500/[0.08] p-4">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
            <ShieldAlert className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold text-zinc-100">
                Wymagane zatwierdzenie debugowania USB (ADB)
              </h2>
              <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[11px] text-zinc-300">
                {device.name} · {device.os_version}
              </span>
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-zinc-300/90">
              Telefon został wykryty przez ADB, ale oczekuje na potwierdzenie połączenia z tym komputerem.
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#1e1e21] p-5 text-[12.5px] leading-relaxed text-zinc-300">
          <ol className="list-decimal space-y-2.5 pl-5">
            <li>Odblokuj ekran telefonu Android.</li>
            <li>
              W oknie <strong className="text-white">„Zezwól na debugowanie USB”</strong> zaznacz opcję{" "}
              <strong className="text-white">Zawsze zezwalaj z tego komputera</strong> i dotknij{" "}
              <strong className="text-white">Zezwól</strong>.
            </li>
            <li>
              Jeśli komunikat się nie wyświetla, otwórz{" "}
              <strong className="text-zinc-100">Ustawienia → Opcje programisty → Debugowanie USB</strong>, odłącz i ponownie podepnij kabel USB.
            </li>
          </ol>

          <div className="mt-4 flex items-center gap-3 border-t border-white/[0.07] pt-3.5">
            <button
              type="button"
              onClick={onRefreshDevices}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0a84ff] px-4 py-2 text-[12px] font-medium text-white transition hover:bg-[#1b8fff]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sprawdź ponownie (ADB)
            </button>
            <span className="text-[11px] text-zinc-500">
              Lista urządzeń odświeża się też automatycznie co 3 sekundy.
            </span>
          </div>
        </div>
      </div>
    );
  }

  const scrcpy = services?.scrcpy ?? null;
  const exp = services?.android_export ?? null;
  const scrcpyRunning = Boolean(scrcpy?.running);
  const scrcpyAvailable = scrcpy?.scrcpy_available ?? true;
  const exportRunning = exp?.status === "scanning" || exp?.status === "running";
  const progress = exp?.progress ?? null;
  const totalFiles = exp?.total_files ?? 0;
  const processedFiles =
    (exp?.copied_files ?? 0) + (exp?.skipped_files ?? 0) + (exp?.failed_files ?? 0);

  return (
    <div className="w-full max-w-3xl space-y-4">
      {/* Pasek statusu podłączonego Androida */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#1e1e21] px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <Smartphone className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-semibold text-zinc-100">{device.name}</span>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-300">
                Android · ADB ({device.connection === "wifi" ? "Wi-Fi" : "USB"})
              </span>
            </div>
            <div className="text-[11.5px] text-zinc-400">
              {device.model} · {device.os_version}
              {device.battery !== null ? ` · Bateria ${device.battery}%` : ""}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onScreenshot}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-[11.5px] font-medium text-zinc-200 transition hover:bg-white/[0.1]"
          title="Wykonaj zrzut ekranu Androida (PNG + schowek)"
        >
          <Camera className="h-3.5 w-3.5 text-[#54a8ff]" />
          Zrzut PNG
        </button>
      </div>

      {/* Diagnostyka LIVE Androida i dysku PC */}
      <DeviceHealthCard
        health={health}
        live={healthLive}
        loading={healthLoading}
        platform="android"
        onRefresh={onRefreshHealth}
      />

      {/* Dwa główne tryby: 1. Eksport danych ADB | 2. Sterowanie ekranem scrcpy */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Tryb 1: Szybki eksport danych z Androida */}
        <section className="flex flex-col justify-between rounded-2xl border border-emerald-500/25 bg-[#1f2422]/85 p-5 shadow-xl">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDriveDownload className="h-4 w-4 text-emerald-400" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                  Tryb 1 · Zgrywanie po ADB
                </span>
              </div>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                Wznawianie
              </span>
            </div>

            <h3 className="mt-2 text-[16px] font-semibold text-white">
              Szybki eksport plików
            </h3>
            <p className="mt-1 text-[12px] leading-relaxed text-zinc-300/90">
              Zgrywaj zdjęcia, pobrane dokumenty i media z komunikatorów bezpośrednio po USB z zachowaniem dat modyfikacji.
            </p>

            {!exportRunning ? (
              <div className="mt-3.5 space-y-2.5">
                <div className="grid grid-cols-2 gap-1.5">
                  {SCOPE_OPTIONS.map((opt) => {
                    const active = scope === opt.id;
                    const fullSpan = opt.id === "all_media";
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setScope(opt.id)}
                        className={`rounded-xl border px-2.5 py-2 text-left transition ${
                          fullSpan ? "col-span-2" : ""
                        } ${
                          active
                            ? "border-emerald-400/60 bg-emerald-500/18 text-white"
                            : "border-white/[0.08] bg-black/25 text-zinc-300 hover:bg-white/[0.06]"
                        }`}
                      >
                        <div className="text-[11.5px] font-medium">{opt.title}</div>
                        <div className="truncate text-[10px] text-zinc-400">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-1 rounded-xl border border-white/[0.07] bg-black/25 px-3 py-1.5 text-[11.5px]">
                  <label className="flex cursor-pointer items-center justify-between py-1 text-zinc-200">
                    <span>Sortuj w foldery Rok / Miesiąc</span>
                    <input
                      type="checkbox"
                      checked={organizeByDate}
                      onChange={(e) => setOrganizeByDate(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#0a84ff]"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between border-t border-white/[0.06] py-1 text-zinc-300">
                    <span>Pomiń już zgrane pliki</span>
                    <input
                      type="checkbox"
                      checked={skipExisting}
                      onChange={(e) => setSkipExisting(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#0a84ff]"
                    />
                  </label>
                </div>
              </div>
            ) : null}

            {(exportRunning || exp?.message) && (
              <div className="mt-3 rounded-xl border border-white/[0.07] bg-black/30 p-3">
                {exportRunning && (
                  <div className="mb-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      style={{
                        width:
                          exp?.status === "running" && progress !== null && progress > 0
                            ? `${Math.min(100, progress)}%`
                            : "35%",
                      }}
                      className={`h-full rounded-full bg-emerald-400 transition-all duration-300 ${
                        exp?.status === "scanning" || !progress ? "animate-pulse" : ""
                      }`}
                    />
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span
                    className={`truncate ${
                      exp?.status === "error"
                        ? "text-red-400"
                        : exp?.status === "completed"
                          ? "text-emerald-300"
                          : "text-zinc-200"
                    }`}
                  >
                    {exp?.message}
                  </span>
                  {exportRunning && (
                    <span className="shrink-0 tabular-nums text-zinc-300">
                      {progress !== null && progress > 0 ? `${progress.toFixed(0)}%` : "..."}
                    </span>
                  )}
                </div>

                {totalFiles > 0 && (
                  <div className="mt-2 flex items-center justify-between text-[10.5px] text-zinc-400">
                    <span className="tabular-nums">
                      Pliki: <strong className="text-zinc-200">{processedFiles}/{totalFiles}</strong>
                      {(exp?.skipped_files ?? 0) > 0 ? ` (pom. ${exp?.skipped_files})` : ""}
                    </span>
                    <span className="tabular-nums">
                      {formatSize(exp?.total_mb ?? 0)}
                    </span>
                  </div>
                )}

                {exp?.logs && exp.logs.length > 0 && (exportRunning || exp.status === "error") && (
                  <div className="mt-2 max-h-20 overflow-y-auto rounded-lg bg-black/45 px-2 py-1.5 font-mono text-[10px] text-zinc-400">
                    {exp.logs.map((ln, i) => (
                      <div key={i} className="break-all">
                        {ln}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="mt-4 space-y-2 border-t border-white/[0.07] pt-3">
            <div className="flex items-center gap-2">
              {exportRunning ? (
                <button
                  type="button"
                  onClick={onCancelExport}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-red-500/20 px-3 py-2 text-[12px] font-medium text-red-300 transition hover:bg-red-500/30"
                >
                  <Square className="h-3 w-3 fill-current" />
                  Anuluj eksport
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onStartExport(scope, skipExisting, organizeByDate)}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-3 py-2 text-[12.5px] font-medium text-black transition hover:bg-emerald-400"
                >
                  {exp?.exists && skipExisting ? "Aktualizuj / zgraj nowe" : "Rozpocznij eksport"}
                </button>
              )}

              <button
                type="button"
                onClick={onOpenExportFolder}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] px-3 py-2 text-[12px] text-zinc-200 transition hover:bg-white/[0.1]"
                title="Otwórz folder docelowy w Eksploratorze Windows"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Folder
              </button>
            </div>
            {exp?.folder && (
              <div className="truncate font-mono text-[10px] text-zinc-500">
                {exp.folder} {exp.size_mb > 0 ? `(${formatSize(exp.size_mb)})` : ""}
              </div>
            )}
          </div>
        </section>

        {/* Tryb 2: Pełne sterowanie ekranem (scrcpy) + szybkie przyciski ADB */}
        <section className="flex flex-col justify-between rounded-2xl border border-white/[0.1] bg-[#1e1e21] p-5 shadow-xl">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MonitorPlay className="h-4 w-4 text-[#0a84ff]" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#54a8ff]">
                  Tryb 2 · Podgląd na żywo
                </span>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  scrcpyRunning
                    ? "bg-emerald-500/15 text-emerald-300"
                    : scrcpyAvailable
                      ? "bg-white/[0.07] text-zinc-300"
                      : "bg-amber-500/15 text-amber-300"
                }`}
              >
                {scrcpyRunning ? "scrcpy aktywne" : scrcpyAvailable ? "scrcpy gotowe" : "Brak scrcpy"}
              </span>
            </div>

            <h3 className="mt-2 text-[16px] font-semibold text-white">
              Pełne sterowanie (scrcpy)
            </h3>
            <p className="mt-1 text-[12px] leading-relaxed text-zinc-400">
              Płynny podgląd 60 FPS z minimalnym opóźnieniem, obsługą myszki, klawiatury, schowka i opcjonalnym wygaszeniem ekranu telefonu.
            </p>

            {!scrcpyAvailable && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11.5px] text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Nie znaleziono <code className="font-mono">scrcpy.exe</code>. Umieść paczkę w{" "}
                  <code className="font-mono">F:\omnicontrol\tools\scrcpy</code>.
                </span>
              </div>
            )}

            <div className="mt-3.5 space-y-2.5">
              {/* Szybkie ustawienia jakości scrcpy */}
              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                <label className="rounded-xl border border-white/[0.07] bg-black/25 px-2.5 py-1.5">
                  <span className="block text-[10px] text-zinc-500">Rozdzielczość</span>
                  <select
                    disabled={scrcpyRunning}
                    value={maxSize}
                    onChange={(e) => setMaxSize(Number(e.target.value))}
                    className="mt-0.5 w-full bg-transparent font-medium text-zinc-100 focus:outline-none disabled:opacity-50"
                  >
                    <option value={1024} className="bg-[#1e1e21]">1024 px</option>
                    <option value={1280} className="bg-[#1e1e21]">1280 px</option>
                    <option value={1600} className="bg-[#1e1e21]">1600 px</option>
                    <option value={0} className="bg-[#1e1e21]">Oryginał</option>
                  </select>
                </label>

                <label className="rounded-xl border border-white/[0.07] bg-black/25 px-2.5 py-1.5">
                  <span className="block text-[10px] text-zinc-500">Płynność</span>
                  <select
                    disabled={scrcpyRunning}
                    value={maxFps}
                    onChange={(e) => setMaxFps(Number(e.target.value))}
                    className="mt-0.5 w-full bg-transparent font-medium text-zinc-100 focus:outline-none disabled:opacity-50"
                  >
                    <option value={30} className="bg-[#1e1e21]">30 FPS</option>
                    <option value={60} className="bg-[#1e1e21]">60 FPS</option>
                    <option value={90} className="bg-[#1e1e21]">90 FPS</option>
                  </select>
                </label>

                <label className="rounded-xl border border-white/[0.07] bg-black/25 px-2.5 py-1.5">
                  <span className="block text-[10px] text-zinc-500">Bitrate</span>
                  <select
                    disabled={scrcpyRunning}
                    value={bitRateMbps}
                    onChange={(e) => setBitRateMbps(Number(e.target.value))}
                    className="mt-0.5 w-full bg-transparent font-medium text-zinc-100 focus:outline-none disabled:opacity-50"
                  >
                    <option value={4} className="bg-[#1e1e21]">4 Mbps</option>
                    <option value={8} className="bg-[#1e1e21]">8 Mbps</option>
                    <option value={16} className="bg-[#1e1e21]">16 Mbps</option>
                  </select>
                </label>
              </div>

              <div className="space-y-1 rounded-xl border border-white/[0.07] bg-black/25 px-3 py-1.5 text-[11.5px]">
                <label className="flex cursor-pointer items-center justify-between py-1 text-zinc-200">
                  <span>Nie wygaszaj telefonu podczas sesji</span>
                  <input
                    type="checkbox"
                    disabled={scrcpyRunning}
                    checked={stayAwake}
                    onChange={(e) => setStayAwake(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#0a84ff]"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between border-t border-white/[0.06] py-1 text-zinc-300">
                  <span>Wygaś ekran fizyczny telefonu</span>
                  <input
                    type="checkbox"
                    disabled={scrcpyRunning}
                    checked={turnScreenOff}
                    onChange={(e) => setTurnScreenOff(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#0a84ff]"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between border-t border-white/[0.06] py-1 text-zinc-300">
                  <span>Wyłącz przekazywanie dźwięku</span>
                  <input
                    type="checkbox"
                    disabled={scrcpyRunning}
                    checked={noAudio}
                    onChange={(e) => setNoAudio(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#0a84ff]"
                  />
                </label>
              </div>

              {scrcpyRunning ? (
                <button
                  type="button"
                  disabled={scrcpyBusy}
                  onClick={onStopScrcpy}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-red-500/20 px-3.5 py-2.5 text-[12.5px] font-medium text-red-200 transition hover:bg-red-500/30 disabled:opacity-50"
                >
                  {scrcpyBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Square className="h-3.5 w-3.5 fill-current" />
                  )}
                  Zatrzymaj okno scrcpy
                </button>
              ) : (
                <button
                  type="button"
                  disabled={scrcpyBusy || !scrcpyAvailable}
                  onClick={() =>
                    onStartScrcpy({
                      max_size: maxSize,
                      max_fps: maxFps,
                      bit_rate_mbps: bitRateMbps,
                      stay_awake: stayAwake,
                      turn_screen_off: turnScreenOff,
                      no_audio: noAudio,
                    })
                  }
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0a84ff] px-3.5 py-2.5 text-[12.5px] font-medium text-white transition hover:bg-[#1b8fff] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {scrcpyBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <MonitorPlay className="h-4 w-4" />
                  )}
                  Uruchom podgląd ekranu (scrcpy)
                </button>
              )}

              {scrcpy?.status === "error" && scrcpy.message && (
                <div className="flex items-start gap-1.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
                  <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="break-words">{scrcpy.message}</span>
                </div>
              )}
            </div>
          </div>

          {/* Szybkie przyciski sprzętowe ADB (działają zawsze, także bez otwartego scrcpy) */}
          <div className="mt-4 border-t border-white/[0.07] pt-3">
            <div className="mb-2 flex items-center justify-between text-[10.5px] text-zinc-500">
              <span>Szybkie przyciski sprzętowe (ADB)</span>
              {scrcpyRunning && (
                <span className="inline-flex items-center gap-1 text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" />
                  Okno otwarte
                </span>
              )}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {(
                [
                  { btn: "back", label: "Wstecz", icon: Undo2 },
                  { btn: "home", label: "Ekran główny", icon: Home },
                  { btn: "appSwitcher", label: "Ostatnie aplikacje", icon: Layers },
                  { btn: "volumeDown", label: "Ciszej", icon: Volume1 },
                  { btn: "volumeUp", label: "Głośniej", icon: Volume2 },
                  { btn: "unlock", label: "Wybudź", icon: Unlock },
                  { btn: "lock", label: "Uśpij", icon: Lock },
                ] as { btn: HardwareButton; label: string; icon: typeof Home }[]
              ).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.btn}
                    type="button"
                    onClick={() => onButton(item.btn, item.label)}
                    title={item.label}
                    className="flex h-8 items-center justify-center rounded-lg border border-white/[0.07] bg-black/25 text-zinc-300 transition hover:bg-white/[0.1] hover:text-white"
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
