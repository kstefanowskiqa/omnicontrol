import { useEffect, useRef, useState } from "react";
import { FolderOpen, Image as ImageIcon, Loader2, Square, X } from "lucide-react";
import type {
  DeviceInfo,
  PhotosExportServiceState,
  PhotosMediaFilter,
} from "../lib/api";

interface PhotosPopoverProps {
  device: DeviceInfo;
  photos: PhotosExportServiceState | null;
  photosDir?: string;
  pcFreeGb?: number | null;
  heicAvailable?: boolean;
  onStart: (
    mediaFilter: PhotosMediaFilter,
    skipExisting: boolean,
    organizeByDate: boolean,
    convertHeic: boolean
  ) => void;
  onCancel: () => void;
  onOpenFolder: () => void;
  onClose: () => void;
}

const FILTER_OPTIONS: { id: PhotosMediaFilter; label: string }[] = [
  { id: "all", label: "Wszystko" },
  { id: "photos", label: "Tylko zdjęcia" },
  { id: "videos", label: "Tylko filmy" },
];

function formatSize(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

export function PhotosPopover({
  device,
  photos,
  photosDir,
  pcFreeGb,
  heicAvailable,
  onStart,
  onCancel,
  onOpenFolder,
  onClose,
}: PhotosPopoverProps) {
  const [mediaFilter, setMediaFilter] = useState<PhotosMediaFilter>(
    photos?.media_filter ?? "all"
  );
  const [skipExisting, setSkipExisting] = useState(true);
  const [organizeByDate, setOrganizeByDate] = useState(true);
  const [convertHeic, setConvertHeic] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);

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

  const running = photos?.status === "scanning" || photos?.status === "running";
  const trusted = device.state !== "untrusted" && device.state !== "locked";
  const canConvertHeic = photos?.heic_converter_available ?? heicAvailable ?? true;
  const heicApplicable = mediaFilter !== "videos" && canConvertHeic;
  const progress = photos?.progress ?? null;
  const logs = photos?.logs ?? [];
  const totalFiles = photos?.total_files ?? 0;
  const processedFiles =
    (photos?.copied_files ?? 0) + (photos?.skipped_files ?? 0) + (photos?.failed_files ?? 0);
  const preventFocus = (e: React.MouseEvent) => e.preventDefault();
  const baseDir = (photosDir || "F:\\omnicontrol\\photos").replace(/[\\/]+$/, "");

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
          <ImageIcon className="h-4 w-4 text-zinc-300" strokeWidth={1.7} />
          <span className="text-[13px] font-medium text-zinc-100">Zdjęcia i filmy (DCIM)</span>
          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
            Bez WDA
          </span>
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
            {formatSize(photos?.size_mb ?? 0)}
          </span>
        </div>
        <div className="mt-1 truncate font-mono text-[11px] text-zinc-300">
          {photos?.folder || `${baseDir}\\${device.id}`}
        </div>
        {pcFreeGb !== null && pcFreeGb !== undefined && (
          <div className="mt-1.5 flex items-center justify-between border-t border-white/[0.06] pt-1.5 text-[10.5px] text-zinc-400">
            <span>Wolne miejsce na dysku PC</span>
            <span className="tabular-nums font-medium text-zinc-300">
              {pcFreeGb.toFixed(1)} GB
            </span>
          </div>
        )}
      </div>

      {!running && !photos?.message && (
        <p className="mt-2.5 text-[11.5px] leading-relaxed text-zinc-400">
          Zgrywa oryginalne zdjęcia i nagrania bezpośrednio z rolki aparatu po USB, z opcjonalnym sortowaniem po dacie i konwersją HEIC do JPG dla Windows.
        </p>
      )}

      {(running || photos?.message) && (
        <div className="mt-3">
          {running && (
            <div className="mb-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                style={{
                  width:
                    photos?.status === "running" && progress !== null && progress > 0
                      ? `${Math.min(100, progress)}%`
                      : "35%",
                }}
                className={`h-full rounded-full bg-[#0a84ff] transition-all duration-300 ${
                  photos?.status === "scanning" || !progress || progress === 0 ? "animate-pulse" : ""
                }`}
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <div className="flex min-w-0 items-center gap-1.5">
              {running && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#0a84ff]" />}
              <span
                className={`truncate ${
                  photos?.status === "error"
                    ? "text-red-400"
                    : photos?.status === "completed"
                      ? "text-emerald-400"
                      : "text-zinc-300"
                }`}
              >
                {photos?.message}
              </span>
            </div>
            {running && (
              <span className="shrink-0 tabular-nums text-zinc-200">
                {photos?.status === "running" && progress !== null && progress > 0
                  ? `${progress.toFixed(0)}%`
                  : totalFiles > 0
                    ? `${totalFiles} pl.`
                    : "..."}
              </span>
            )}
          </div>

          {totalFiles > 0 && (
            <div className="mt-2 grid grid-cols-3 gap-1.5 rounded-lg border border-white/[0.06] bg-black/25 px-2.5 py-1.5 text-[10.5px]">
              <div>
                <div className="text-zinc-500">Postęp plików</div>
                <div className="tabular-nums font-medium text-zinc-200">
                  {processedFiles} / {totalFiles}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">Skopiowane</div>
                <div className="tabular-nums font-medium text-emerald-300">
                  {photos?.copied_files ?? 0}
                  {(photos?.converted_files ?? 0) > 0
                    ? ` (${photos?.converted_files} JPG)`
                    : (photos?.skipped_files ?? 0) > 0
                      ? ` (+${photos?.skipped_files} pom.)`
                      : ""}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">Rozmiar sesji</div>
                <div className="tabular-nums font-medium text-zinc-200">
                  {formatSize(photos?.total_mb ?? 0)}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {logs.length > 0 && (running || photos?.status === "error") && (
        <div className="mt-2.5 max-h-24 overflow-y-auto rounded-lg border border-white/[0.06] bg-black/45 px-2.5 py-2 font-mono text-[10px] leading-relaxed text-zinc-400">
          {logs.map((line, idx) => (
            <div key={idx} className="break-all">
              {line}
            </div>
          ))}
        </div>
      )}

      {!running && (
        <>
          <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-black/35 p-1">
            {FILTER_OPTIONS.map((opt) => {
              const active = mediaFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onMouseDown={preventFocus}
                  onClick={() => setMediaFilter(opt.id)}
                  className={`rounded-md py-1 text-[11px] font-medium transition ${
                    active
                      ? "bg-[#3a3a3e] text-white shadow-sm"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 space-y-1 rounded-xl border border-white/[0.06] bg-black/20 px-2.5 py-1.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 py-1 text-[12px] text-zinc-200">
              <div>
                <div>Sortuj w foldery Rok / Miesiąc</div>
                <div className="text-[10.5px] text-zinc-500">
                  np. 2026 / 2026-12 zamiast 100APPLE
                </div>
              </div>
              <input
                type="checkbox"
                checked={organizeByDate}
                onChange={(e) => setOrganizeByDate(e.target.checked)}
                className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[#0a84ff]"
              />
            </label>

            <label
              className={`flex items-center justify-between gap-2 border-t border-white/[0.05] py-1 text-[12px] ${
                heicApplicable ? "cursor-pointer text-zinc-200" : "cursor-not-allowed text-zinc-500"
              }`}
            >
              <div>
                <div>Konwertuj zdjęcia HEIC → JPG</div>
                <div className="text-[10.5px] text-zinc-500">
                  {!canConvertHeic
                    ? "Konwerter niedostępny (brak pillow-heif)"
                    : mediaFilter === "videos"
                      ? "Dotyczy tylko zdjęć"
                      : "Czytelne w Windows bez płatnych rozszerzeń"}
                </div>
              </div>
              <input
                type="checkbox"
                disabled={!heicApplicable}
                checked={heicApplicable && convertHeic}
                onChange={(e) => setConvertHeic(e.target.checked)}
                className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[#0a84ff] disabled:opacity-40"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 border-t border-white/[0.05] py-1 text-[12px] text-zinc-300">
              <span>Pomiń już zgrane pliki (wznawianie)</span>
              <input
                type="checkbox"
                checked={skipExisting}
                onChange={(e) => setSkipExisting(e.target.checked)}
                className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[#0a84ff]"
              />
            </label>
          </div>
        </>
      )}

      {!trusted && (
        <p className="mt-2 text-[11px] leading-relaxed text-amber-400/90">
          Odblokuj iPhone i zatwierdź komputer, aby zgrać zdjęcia i filmy z rolki aparatu.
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
            Anuluj eksport
          </button>
        ) : (
          <button
            type="button"
            disabled={!trusted}
            onMouseDown={preventFocus}
            onClick={() =>
              onStart(mediaFilter, skipExisting, organizeByDate, heicApplicable && convertHeic)
            }
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#0a84ff] px-3 py-2 text-[12px] font-medium text-white transition hover:bg-[#1b8fff] disabled:opacity-40"
          >
            {photos?.exists && skipExisting ? "Aktualizuj / dokończ eksport" : "Eksportuj teraz"}
          </button>
        )}

        <button
          type="button"
          onMouseDown={preventFocus}
          onClick={onOpenFolder}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-2 text-[12px] font-medium text-zinc-200 transition hover:bg-white/[0.1]"
          title="Otwórz folder zdjęć w Eksploratorze"
        >
          <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.7} />
          Folder
        </button>
      </div>
      </div>
    </div>
  );
}
