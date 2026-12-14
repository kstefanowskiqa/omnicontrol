import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Circle,
  FolderOpen,
  Loader2,
  Settings2,
  Smartphone,
  Square,
  Upload,
  Zap,
} from "lucide-react";
import {
  fetchQuickActions,
  runQuickAction,
  type DeviceInfo,
  type QuickActionItem,
  type RecordingServiceState,
} from "../lib/api";

interface WdaToolbarProps {
  device: DeviceInfo;
  recording: RecordingServiceState | null;
  recordingBusy: boolean;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onOpenRecordingsFolder: () => void;
  onOpenAppFiles: () => void;
  onNotify: (message: string) => void;
}

function formatTimer(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function WdaToolbar({
  device,
  recording,
  recordingBusy,
  onStartRecording,
  onStopRecording,
  onOpenRecordingsFolder,
  onOpenAppFiles,
  onNotify,
}: WdaToolbarProps) {
  const [actionsOpen, setActionsOpen] = useState(false);
  const [actions, setActions] = useState<QuickActionItem[]>([]);
  const [actionsLoading, setActionsLoading] = useState(false);
  const [runningActionId, setRunningActionId] = useState<string | null>(null);
  const [displaySec, setDisplaySec] = useState(0);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const isRecording = Boolean(recording?.recording);
  const isFinalizing = recording?.status === "finalizing";
  const ffmpegAvailable = recording?.ffmpeg_available ?? true;

  // Płynny licznik co 1 s podczas nagrywania, synchronizowany z czasem backendu
  useEffect(() => {
    if (!isRecording) {
      setDisplaySec(0);
      return;
    }
    setDisplaySec(Math.floor(recording?.duration_s ?? 0));
    const timer = window.setInterval(() => {
      setDisplaySec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRecording, recording?.duration_s]);

  useEffect(() => {
    if (!actionsOpen) return;
    if (actions.length === 0) {
      setActionsLoading(true);
      void fetchQuickActions(device.id)
        .then((list) => setActions(list))
        .catch(() => setActions([]))
        .finally(() => setActionsLoading(false));
    }

    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setActionsOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActionsOpen(false);
    };
    const t = window.setTimeout(() => {
      window.addEventListener("mousedown", handleOutside);
      window.addEventListener("keydown", handleEsc);
    }, 0);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [actionsOpen, actions.length, device.id]);

  const handleRunAction = async (item: QuickActionItem) => {
    setRunningActionId(item.id);
    try {
      await runQuickAction(device.id, item.id);
      setActionsOpen(false);
      onNotify(`Otwarto: ${item.label}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Nie udało się wykonać akcji");
    } finally {
      setRunningActionId(null);
    }
  };

  const preventFocus = (e: React.MouseEvent) => e.preventDefault();
  const settingsActions = actions.filter((a) => a.category === "settings");
  const appActions = actions.filter((a) => a.category === "app");

  return (
    <div className="pointer-events-none absolute left-1/2 top-3 z-30 -translate-x-1/2">
      <div
        ref={menuRef}
        className="ui-scaled pointer-events-auto flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#1e1e21]/92 px-2 py-1 shadow-xl backdrop-blur-xl"
      >
      {/* Nagrywanie ekranu MP4 */}
      {isRecording ? (
        <button
          type="button"
          disabled={recordingBusy || isFinalizing}
          onMouseDown={preventFocus}
          onClick={onStopRecording}
          className="inline-flex h-7 items-center gap-1.5 rounded-full bg-red-500/20 px-2.5 text-[11.5px] font-medium text-red-200 transition hover:bg-red-500/30 disabled:opacity-60"
          title="Zatrzymaj i zapisz nagranie MP4"
        >
          {isFinalizing || recordingBusy ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Square className="h-2.5 w-2.5 fill-red-400 text-red-400" />
          )}
          <span className="tabular-nums">
            {isFinalizing ? "Zapisywanie..." : `REC ${formatTimer(displaySec)}`}
          </span>
          {!isFinalizing && recording && recording.size_mb > 0 && (
            <span className="hidden tabular-nums text-[10.5px] text-red-300/80 sm:inline">
              · {recording.size_mb.toFixed(1)} MB
            </span>
          )}
        </button>
      ) : (
        <button
          type="button"
          disabled={recordingBusy || !ffmpegAvailable}
          onMouseDown={preventFocus}
          onClick={onStartRecording}
          className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium text-zinc-200 transition hover:bg-white/[0.09] disabled:opacity-45"
          title={
            ffmpegAvailable
              ? "Nagraj ekran iPhone’a do pliku MP4 (H.264)"
              : "Brak ffmpeg — zainstaluj imageio-ffmpeg w .venv"
          }
        >
          {recordingBusy ? (
            <Loader2 className="h-3 w-3 animate-spin text-red-400" />
          ) : (
            <Circle className="h-2.5 w-2.5 fill-red-500 text-red-500" />
          )}
          <span>Nagrywaj</span>
        </button>
      )}

      <button
        type="button"
        onMouseDown={preventFocus}
        onClick={onOpenRecordingsFolder}
        className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/[0.09] hover:text-zinc-100"
        title="Otwórz folder nagrań MP4"
      >
        <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.7} />
      </button>

      <div className="mx-0.5 h-4 w-px bg-white/[0.1]" />

      {/* Szybkie akcje iOS */}
      <div className="relative">
        <button
          type="button"
          onMouseDown={preventFocus}
          onClick={() => setActionsOpen((v) => !v)}
          className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium transition ${
            actionsOpen
              ? "bg-[#0a84ff]/20 text-white"
              : "text-zinc-200 hover:bg-white/[0.09]"
          }`}
          title="Otwórz wybrane ustawienia lub aplikację na iPhone"
        >
          <Zap className="h-3.5 w-3.5 text-amber-300" strokeWidth={1.8} />
          <span>Szybkie akcje</span>
          <ChevronDown className="h-3 w-3 text-zinc-400" />
        </button>

        {actionsOpen && (
          <div className="absolute left-1/2 top-9 z-40 w-72 -translate-x-1/2 rounded-2xl border border-white/[0.1] bg-[#222225]/96 p-2 shadow-2xl backdrop-blur-xl">
            {actionsLoading ? (
              <div className="flex items-center justify-center gap-2 py-5 text-[11.5px] text-zinc-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Wczytywanie akcji...
              </div>
            ) : (
              <div className="space-y-2">
                {settingsActions.length > 0 && (
                  <div>
                    <div className="flex items-center gap-1.5 px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      <Settings2 className="h-3 w-3" />
                      Ustawienia iOS
                    </div>
                    <div className="space-y-0.5">
                      {settingsActions.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          disabled={runningActionId !== null}
                          onMouseDown={preventFocus}
                          onClick={() => void handleRunAction(item)}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] text-zinc-200 transition hover:bg-white/[0.08] disabled:opacity-50"
                        >
                          <span className="truncate">{item.label}</span>
                          {runningActionId === item.id && (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#0a84ff]" />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {appActions.length > 0 && (
                  <div className="border-t border-white/[0.07] pt-2">
                    <div className="flex items-center gap-1.5 px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      <Smartphone className="h-3 w-3" />
                      Aplikacje systemowe
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {appActions.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          disabled={runningActionId !== null}
                          onMouseDown={preventFocus}
                          onClick={() => void handleRunAction(item)}
                          className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-black/25 px-2.5 py-1.5 text-left text-[11.5px] text-zinc-200 transition hover:bg-white/[0.09] disabled:opacity-50"
                        >
                          <span className="truncate">{item.label}</span>
                          {runningActionId === item.id && (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#0a84ff]" />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="mx-0.5 h-4 w-px bg-white/[0.1]" />

      {/* Szybki skrót do wysyłania plików na telefon (HouseArrest) */}
      <button
        type="button"
        onMouseDown={preventFocus}
        onClick={onOpenAppFiles}
        className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium text-zinc-200 transition hover:bg-white/[0.09]"
        title="Wyślij pliki z komputera na iPhone (Pliki aplikacji)"
      >
        <Upload className="h-3.5 w-3.5 text-[#54a8ff]" strokeWidth={1.7} />
        <span className="hidden sm:inline">Wyślij plik</span>
      </button>
      </div>
    </div>
  );
}
