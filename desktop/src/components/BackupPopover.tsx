import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  FolderOpen,
  HardDriveDownload,
  KeyRound,
  Loader2,
  Lock,
  Square,
  Unlock,
  X,
} from "lucide-react";
import {
  configureBackupEncryption,
  fetchBackupEncryption,
  type BackupServiceState,
  type DeviceInfo,
} from "../lib/api";

interface BackupPopoverProps {
  device: DeviceInfo;
  backup: BackupServiceState | null;
  backupsDir?: string;
  pcFreeGb?: number | null;
  iphoneUsedGb?: number | null;
  spaceWarning?: boolean;
  onStart: (full: boolean) => void;
  onCancel: () => void;
  onOpenFolder: () => void;
  onOpenExplorer: () => void;
  onNotify: (message: string) => void;
  onClose: () => void;
}

function formatSize(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

export function BackupPopover({
  device,
  backup,
  backupsDir,
  pcFreeGb,
  iphoneUsedGb,
  spaceWarning,
  onStart,
  onCancel,
  onOpenFolder,
  onOpenExplorer,
  onNotify,
  onClose,
}: BackupPopoverProps) {
  const [fullBackup, setFullBackup] = useState(false);
  const [encrypted, setEncrypted] = useState<boolean | null>(null);
  const [encPanelOpen, setEncPanelOpen] = useState(false);
  const [encMode, setEncMode] = useState<"on" | "off" | "change">("on");
  const [encPassword, setEncPassword] = useState("");
  const [encNewPassword, setEncNewPassword] = useState("");
  const [encBusy, setEncBusy] = useState(false);
  const [encError, setEncError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const trusted = device.state !== "untrusted" && device.state !== "locked";

  const loadEncryption = useCallback(async () => {
    if (!trusted) {
      setEncrypted(null);
      return;
    }
    try {
      const res = await fetchBackupEncryption(device.id);
      if (res.ok) {
        setEncrypted(res.encrypted);
        setEncMode(res.encrypted ? "change" : "on");
      }
    } catch {
      setEncrypted(null);
    }
  }, [device.id, trusted]);

  useEffect(() => {
    void loadEncryption();
  }, [loadEncryption]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const timer = window.setTimeout(() => window.addEventListener("mousedown", handleOutside), 0);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("mousedown", handleOutside);
    };
  }, [onClose]);

  const handleApplyEncryption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!encPassword) return;
    if (encMode === "change" && !encNewPassword) return;

    setEncBusy(true);
    setEncError(null);
    try {
      const res = await configureBackupEncryption(
        device.id,
        encMode,
        encPassword,
        encMode === "change" ? encNewPassword : undefined
      );
      setEncrypted(res.encrypted);
      setEncMode(res.encrypted ? "change" : "on");
      setEncPassword("");
      setEncNewPassword("");
      setEncPanelOpen(false);
      onNotify(res.message);
    } catch (err) {
      setEncError(err instanceof Error ? err.message : "Nie udało się zmienić szyfrowania");
    } finally {
      setEncBusy(false);
    }
  };

  const running = backup?.status === "running";
  const progress = backup?.progress ?? null;
  const logs = backup?.logs ?? [];
  const preventFocus = (e: React.MouseEvent) => e.preventDefault();
  const baseDir = (backupsDir || "F:\\omnicontrol\\backups").replace(/[\\/]+$/, "");

  return (
    <div
      style={{ top: "calc(44px * var(--ui-scale, 1) + 8px)" }}
      className="fixed right-3 z-40"
    >
      <div
        ref={panelRef}
        className="ui-scaled w-[410px] max-w-[calc((100vw-24px)/var(--ui-scale,1))] max-h-[calc((100vh-72px)/var(--ui-scale,1))] overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#222225]/96 p-4 shadow-2xl backdrop-blur-xl"
      >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <HardDriveDownload className="h-4 w-4 text-zinc-300" strokeWidth={1.7} />
          <span className="text-[13px] font-medium text-zinc-100">Kopia zapasowa iPhone’a</span>
          {encrypted !== null && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                encrypted
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "bg-white/[0.08] text-zinc-400"
              }`}
            >
              {encrypted ? <Lock className="h-2.5 w-2.5" /> : <Unlock className="h-2.5 w-2.5" />}
              {encrypted ? "Szyfrowana" : "Nieszyfrowana"}
            </span>
          )}
        </div>
        <button
          type="button"
          onMouseDown={preventFocus}
          onClick={onClose}
          className="flex h-6 w-6 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/[0.1] hover:text-white"
          title="Zamknij (Esc)"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="rounded-xl border border-white/[0.07] bg-black/30 px-3 py-2.5 text-[11px]">
        <div className="flex items-center justify-between text-zinc-400">
          <span>Folder docelowy</span>
          <span className="tabular-nums font-medium text-zinc-200">
            {formatSize(backup?.size_mb ?? 0)}
          </span>
        </div>
        <div className="mt-1 truncate font-mono text-[11px] text-zinc-300">
          {backup?.folder || `${baseDir}\\${device.id}`}
        </div>
        {pcFreeGb !== null && pcFreeGb !== undefined && (
          <div className="mt-1.5 flex items-center justify-between border-t border-white/[0.06] pt-1.5 text-[10.5px] text-zinc-400">
            <span>Wolne miejsce na dysku PC</span>
            <span
              className={`tabular-nums font-medium ${
                spaceWarning ? "text-amber-300" : "text-zinc-300"
              }`}
            >
              {pcFreeGb.toFixed(1)} GB
              {iphoneUsedGb !== null && iphoneUsedGb !== undefined
                ? ` (iPhone: ~${iphoneUsedGb.toFixed(1)} GB)`
                : ""}
            </span>
          </div>
        )}
      </div>

      {spaceWarning && !running && (
        <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
          <span>
            Za mało wolnego miejsca na dysku docelowym względem zajętej pamięci iPhone’a. Zmień folder kopii w Ustawieniach albo zwolnij miejsce.
          </span>
        </div>
      )}

      {/* Zarządzanie szyfrowaniem kopii (Wi-Fi, Pęk Kluczy, Zdrowie) */}
      {trusted && !running && (
        <div className="mt-2.5 rounded-xl border border-white/[0.07] bg-black/25 px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11.5px] text-zinc-300">
              <KeyRound className="h-3.5 w-3.5 text-zinc-400" />
              <span>Szyfrowanie kopii (hasła Wi-Fi, Zdrowie)</span>
            </div>
            <button
              type="button"
              onMouseDown={preventFocus}
              onClick={() => {
                setEncError(null);
                setEncPanelOpen((v) => !v);
              }}
              className="rounded-md bg-white/[0.07] px-2 py-0.5 text-[10.5px] font-medium text-zinc-200 transition hover:bg-white/[0.14]"
            >
              {encPanelOpen ? "Ukryj" : encrypted ? "Zarządzaj" : "Włącz"}
            </button>
          </div>

          {encPanelOpen && (
            <form onSubmit={(e) => void handleApplyEncryption(e)} className="mt-2.5 space-y-2 border-t border-white/[0.06] pt-2.5">
              {encrypted && (
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-black/35 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setEncMode("change")}
                    className={`rounded-md py-1 font-medium transition ${
                      encMode === "change" ? "bg-[#3a3a3e] text-white" : "text-zinc-400"
                    }`}
                  >
                    Zmień hasło
                  </button>
                  <button
                    type="button"
                    onClick={() => setEncMode("off")}
                    className={`rounded-md py-1 font-medium transition ${
                      encMode === "off" ? "bg-[#3a3a3e] text-white" : "text-zinc-400"
                    }`}
                  >
                    Wyłącz szyfrowanie
                  </button>
                </div>
              )}

              <input
                type="password"
                value={encPassword}
                onChange={(e) => setEncPassword(e.target.value)}
                placeholder={
                  encMode === "on"
                    ? "Ustaw nowe hasło kopii..."
                    : "Obecne hasło kopii..."
                }
                className="w-full rounded-lg border border-white/[0.1] bg-black/45 px-2.5 py-1.5 text-[12px] text-zinc-100 placeholder-zinc-500 focus:border-[#0a84ff] focus:outline-none"
              />

              {encMode === "change" && (
                <input
                  type="password"
                  value={encNewPassword}
                  onChange={(e) => setEncNewPassword(e.target.value)}
                  placeholder="Nowe hasło kopii..."
                  className="w-full rounded-lg border border-white/[0.1] bg-black/45 px-2.5 py-1.5 text-[12px] text-zinc-100 placeholder-zinc-500 focus:border-[#0a84ff] focus:outline-none"
                />
              )}

              <p className="text-[10.5px] leading-snug text-zinc-500">
                Po kliknięciu iPhone poprosi o wpisanie kodu PIN na ekranie. Zapamiętaj hasło — bez niego nie odszyfrujesz kopii.
              </p>

              {encError && <div className="text-[11px] text-red-400">{encError}</div>}

              <button
                type="submit"
                disabled={encBusy || !encPassword || (encMode === "change" && !encNewPassword)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0a84ff] py-1.5 text-[11.5px] font-medium text-white transition hover:bg-[#1b8fff] disabled:opacity-45"
              >
                {encBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {encMode === "on"
                  ? "Włącz szyfrowanie na iPhone"
                  : encMode === "off"
                    ? "Wyłącz szyfrowanie"
                    : "Zapisz nowe hasło"}
              </button>
            </form>
          )}
        </div>
      )}

      {(running || backup?.message) && (
        <div className="mt-3">
          {running && (
            <div className="mb-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                style={{ width: progress && progress > 0 ? `${Math.min(100, progress)}%` : "35%" }}
                className={`h-full rounded-full bg-[#0a84ff] transition-all duration-300 ${
                  !progress || progress === 0 ? "animate-pulse" : ""
                }`}
              />
            </div>
          )}
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span
              className={`truncate ${
                backup?.status === "error"
                  ? "text-red-400"
                  : backup?.status === "completed"
                    ? "text-emerald-400"
                    : "text-zinc-300"
              }`}
            >
              {backup?.message}
            </span>
            {running && (
              <span className="shrink-0 tabular-nums text-zinc-200">
                {progress !== null && progress > 0
                  ? `${progress.toFixed(0)}%`
                  : formatSize(backup?.size_mb ?? 0)}
              </span>
            )}
          </div>
        </div>
      )}

      {logs.length > 0 && (running || backup?.status === "error") && (
        <div className="mt-2.5 max-h-24 overflow-y-auto rounded-lg border border-white/[0.06] bg-black/45 px-2.5 py-2 font-mono text-[10px] leading-relaxed text-zinc-400">
          {logs.map((line, idx) => (
            <div key={idx} className="break-all">
              {line}
            </div>
          ))}
        </div>
      )}

      {!running && (
        <label className="mt-3 flex cursor-pointer items-center justify-between rounded-lg px-1 py-1 text-[12px] text-zinc-300">
          <span>Pełna kopia od zera (wolniejsza)</span>
          <input
            type="checkbox"
            checked={fullBackup}
            onChange={(e) => setFullBackup(e.target.checked)}
            className="h-3.5 w-3.5 cursor-pointer accent-[#0a84ff]"
          />
        </label>
      )}

      {!trusted && (
        <p className="mt-2 text-[11px] leading-relaxed text-amber-400/90">
          Odblokuj iPhone i zatwierdź komputer, aby wykonać lokalną kopię zapasową.
        </p>
      )}

      <div className="mt-3.5 flex items-center gap-2">
        {running ? (
          <button
            type="button"
            onMouseDown={preventFocus}
            onClick={onCancel}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-red-500/20 px-3 py-2 text-[12px] font-medium text-red-300 transition hover:bg-red-500/30"
          >
            <Square className="h-3 w-3 fill-current" />
            Anuluj kopię
          </button>
        ) : (
          <button
            type="button"
            disabled={!trusted}
            onMouseDown={preventFocus}
            onClick={() => onStart(fullBackup)}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#0a84ff] px-3 py-2 text-[12px] font-medium text-white transition hover:bg-[#1b8fff] disabled:opacity-40"
          >
            {backup?.exists && !fullBackup ? "Aktualizuj kopię" : "Utwórz kopię teraz"}
          </button>
        )}

        <button
          type="button"
          onMouseDown={preventFocus}
          onClick={onOpenFolder}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-2 text-[12px] font-medium text-zinc-200 transition hover:bg-white/[0.1]"
          title="Otwórz folder kopii w Eksploratorze"
        >
          <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.7} />
          Folder
        </button>
      </div>

      <button
        type="button"
        onMouseDown={preventFocus}
        onClick={() => {
          onClose();
          onOpenExplorer();
        }}
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-[11.5px] font-medium text-zinc-200 transition hover:bg-white/[0.09]"
      >
        <Archive className="h-3.5 w-3.5 text-emerald-300" />
        Otwórz Backup Explorer (Kontakty, SMS, Notatki, Przywróć)
      </button>
      </div>
    </div>
  );
}
