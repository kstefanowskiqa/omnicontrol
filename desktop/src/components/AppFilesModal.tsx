import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Download,
  File,
  Folder,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
  Upload,
  X,
} from "lucide-react";
import {
  downloadAppFileItem,
  fetchAppFilesDir,
  fetchFileSharingApps,
  openAppFilesRoot,
  openSystemFolder,
  uploadAppFileItem,
  type AppFileEntry,
  type DeviceInfo,
  type FileSharingApp,
} from "../lib/api";

interface AppFilesModalProps {
  open: boolean;
  device: DeviceInfo | null;
  onNotify: (message: string) => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function AppFilesModal({ open, device, onNotify, onClose }: AppFilesModalProps) {
  const deviceId = device?.id ?? null;

  const [apps, setApps] = useState<FileSharingApp[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [includeAll, setIncludeAll] = useState(false);
  const [appQuery, setAppQuery] = useState("");
  const [selectedBundle, setSelectedBundle] = useState<string | null>(null);

  const [currentPath, setCurrentPath] = useState("/Documents");
  const [entries, setEntries] = useState<AppFileEntry[]>([]);
  const [dirLoading, setDirLoading] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);
  const [lastSavedFolder, setLastSavedFolder] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dirReqIdRef = useRef(0);

  const selectedApp = apps.find((a) => a.bundle_id === selectedBundle) ?? null;

  const loadApps = useCallback(async () => {
    if (!deviceId) return;
    setAppsLoading(true);
    try {
      const list = await fetchFileSharingApps(deviceId, includeAll);
      setApps(list);
      setSelectedBundle((curr) => {
        if (curr && list.some((a) => a.bundle_id === curr)) return curr;
        return list[0]?.bundle_id ?? null;
      });
    } catch {
      setApps([]);
    } finally {
      setAppsLoading(false);
    }
  }, [deviceId, includeAll]);

  const loadDir = useCallback(
    async (bundleId: string, path: string, clearEntries = false) => {
      if (!deviceId) return;
      const reqId = ++dirReqIdRef.current;
      if (clearEntries) setEntries([]);
      setDirLoading(true);
      setDirError(null);
      try {
        const res = await fetchAppFilesDir(deviceId, bundleId, path);
        if (reqId !== dirReqIdRef.current) return;
        setCurrentPath(res.path);
        setEntries(res.entries);
      } catch (err) {
        if (reqId !== dirReqIdRef.current) return;
        setEntries([]);
        setDirError(err instanceof Error ? err.message : "Nie udało się otworzyć folderu");
      } finally {
        if (reqId === dirReqIdRef.current) {
          setDirLoading(false);
        }
      }
    },
    [deviceId]
  );

  useEffect(() => {
    if (!open || !deviceId) return;
    void loadApps();
  }, [open, deviceId, loadApps]);

  useEffect(() => {
    if (!open || !deviceId || !selectedBundle) {
      setEntries([]);
      return;
    }
    setCurrentPath("/Documents");
    void loadDir(selectedBundle, "/Documents", true);
  }, [open, deviceId, selectedBundle, loadDir]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  const filteredApps = useMemo(() => {
    const q = appQuery.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter(
      (a) => a.name.toLowerCase().includes(q) || a.bundle_id.toLowerCase().includes(q)
    );
  }, [apps, appQuery]);

  if (!open) return null;

  const canGoUp = currentPath !== "/" && currentPath !== "/Documents";

  const handleGoUp = () => {
    if (!selectedBundle || !canGoUp) return;
    const parts = currentPath.split("/").filter(Boolean);
    parts.pop();
    const parent = "/" + parts.join("/");
    void loadDir(selectedBundle, parent || "/", true);
  };

  const handleDownload = async (remotePath: string) => {
    if (!deviceId || !selectedBundle) return;
    setDownloadingPath(remotePath);
    try {
      const res = await downloadAppFileItem(
        deviceId,
        selectedBundle,
        remotePath,
        selectedApp?.name
      );
      setLastSavedFolder(res.folder);
      onNotify(
        `Pobrano ${res.files_count} plik(i) (${res.size_mb.toFixed(1)} MB) z ${selectedApp?.name || selectedBundle}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Błąd pobierania pliku");
    } finally {
      setDownloadingPath(null);
    }
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!deviceId || !selectedBundle || !fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    e.target.value = "";
    setUploading(true);
    let sent = 0;
    try {
      for (const file of files) {
        await uploadAppFileItem(deviceId, selectedBundle, file, currentPath);
        sent += 1;
      }
      onNotify(
        sent === 1
          ? `Wysłano „${files[0].name}” do ${selectedApp?.name || selectedBundle}`
          : `Wysłano ${sent} plików do ${selectedApp?.name || selectedBundle}`
      );
      await loadDir(selectedBundle, currentPath, false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Błąd wysyłania pliku na iPhone");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="ui-scaled flex h-[min(660px,calc((100vh-40px)/var(--ui-scale,1)))] w-[min(980px,calc((100vw-32px)/var(--ui-scale,1)))] overflow-hidden rounded-2xl border border-white/[0.1] bg-[#1c1c1e] shadow-[0_28px_90px_rgba(0,0,0,0.78)]">
        {/* Lewa kolumna: lista aplikacji udostępniających pliki */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-white/[0.08] bg-[#18181a] p-3">
          <div className="mb-2.5 flex items-center justify-between px-1">
            <div>
              <h2 className="text-[13.5px] font-semibold text-zinc-100">Pliki aplikacji</h2>
              <p className="text-[11px] text-zinc-500">HouseArrest · USB File Sharing</p>
            </div>
            <button
              type="button"
              onClick={() => void loadApps()}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
              title="Odśwież aplikacje"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${appsLoading ? "animate-spin" : ""}`} />
            </button>
          </div>

          <div className="mb-2 flex items-center gap-2 rounded-lg border border-white/[0.08] bg-black/35 px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 text-zinc-500" />
            <input
              type="text"
              value={appQuery}
              onChange={(e) => setAppQuery(e.target.value)}
              placeholder="Szukaj aplikacji..."
              className="w-full bg-transparent text-[11.5px] text-zinc-100 placeholder-zinc-500 focus:outline-none"
            />
          </div>

          <label className="mb-2 flex cursor-pointer items-center justify-between px-1 text-[11px] text-zinc-400">
            <span>Pokaż wszystkie aplikacje</span>
            <input
              type="checkbox"
              checked={includeAll}
              onChange={(e) => setIncludeAll(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#0a84ff]"
            />
          </label>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
            {appsLoading && apps.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                Wczytywanie...
              </div>
            ) : filteredApps.length === 0 ? (
              <div className="py-8 text-center text-[11.5px] text-zinc-500">
                Brak pasujących aplikacji
              </div>
            ) : (
              filteredApps.map((app) => {
                const active = app.bundle_id === selectedBundle;
                return (
                  <button
                    key={app.bundle_id}
                    type="button"
                    onClick={() => setSelectedBundle(app.bundle_id)}
                    className={`w-full rounded-lg px-2.5 py-2 text-left transition ${
                      active ? "bg-[#0a84ff]/20 text-white" : "text-zinc-300 hover:bg-white/[0.05]"
                    }`}
                  >
                    <div className="truncate text-[12px] font-medium">{app.name}</div>
                    <div className="truncate text-[10px] text-zinc-500">{app.bundle_id}</div>
                  </button>
                );
              })
            )}
          </div>

          {deviceId && (
            <div className="mt-2 border-t border-white/[0.07] pt-2.5">
              <button
                type="button"
                onClick={() => void openAppFilesRoot(deviceId)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-[11.5px] text-zinc-300 transition hover:bg-white/[0.09]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Otwórz pobrane pliki
              </button>
            </div>
          )}
        </aside>

        {/* Prawa część: zawartość folderu Documents wybranej aplikacji */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.08] px-4">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[14px] font-semibold text-zinc-100">
                {selectedApp ? selectedApp.name : "Wybierz aplikację"}
              </span>
              {lastSavedFolder && (
                <button
                  type="button"
                  onClick={() => void openSystemFolder(undefined, lastSavedFolder)}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-medium text-emerald-300 hover:bg-emerald-500/25"
                >
                  <FolderOpen className="h-3 w-3" />
                  Otwórz ostatni zapis
                </button>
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

          {/* Pasek ścieżki i akcji */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#1a1a1c] px-4 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                disabled={!canGoUp || dirLoading}
                onClick={handleGoUp}
                className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-zinc-300 transition hover:bg-white/[0.09] disabled:opacity-35"
                title="Katalog wyżej"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <span className="truncate rounded-lg bg-black/35 px-2.5 py-1 font-mono text-[11.5px] text-zinc-300">
                {currentPath}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {selectedBundle && (
                <>
                  <button
                    type="button"
                    disabled={dirLoading}
                    onClick={() => void loadDir(selectedBundle, currentPath, false)}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11.5px] text-zinc-300 hover:bg-white/[0.09]"
                  >
                    <RefreshCw className={`h-3 w-3 ${dirLoading ? "animate-spin" : ""}`} />
                    Odśwież
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    onChange={(e) => void handleUploadFiles(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploading || dirLoading}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-[11.5px] font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-45"
                    title="Wyślij plik(i) z komputera do bieżącego folderu aplikacji na iPhone"
                  >
                    {uploading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    {uploading ? "Wysyłanie..." : "Wyślij plik"}
                  </button>
                  <button
                    type="button"
                    disabled={downloadingPath !== null || entries.length === 0}
                    onClick={() => void handleDownload(currentPath)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a84ff] px-3 py-1 text-[11.5px] font-medium text-white hover:bg-[#1b8fff] disabled:opacity-45"
                  >
                    {downloadingPath === currentPath ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    Pobierz cały folder
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Lista plików */}
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {!deviceId ? (
              <div className="py-12 text-center text-[12.5px] text-zinc-500">
                Podłącz zaufany iPhone przez USB, aby przeglądać pliki aplikacji.
              </div>
            ) : dirLoading && entries.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin text-[#0a84ff]" />
                Odczytywanie katalogu {currentPath}...
              </div>
            ) : dirError ? (
              <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-4 text-[12px] text-amber-200">
                {dirError}
              </div>
            ) : entries.length === 0 ? (
              <div className="py-12 text-center text-[12px] text-zinc-500">
                Ten katalog w aplikacji jest pusty.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.05] rounded-xl border border-white/[0.07] bg-black/20">
                {entries.map((entry) => {
                  const busy = downloadingPath === entry.path;
                  return (
                    <div
                      key={entry.path}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-white/[0.03]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (entry.is_dir && selectedBundle) {
                            void loadDir(selectedBundle, entry.path, true);
                          }
                        }}
                        className={`flex min-w-0 flex-1 items-center gap-2.5 text-left ${
                          entry.is_dir ? "cursor-pointer" : "cursor-default"
                        }`}
                      >
                        {entry.is_dir ? (
                          <Folder className="h-4 w-4 shrink-0 text-[#54a8ff]" />
                        ) : (
                          <File className="h-4 w-4 shrink-0 text-zinc-400" />
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] font-medium text-zinc-100">
                            {entry.name}
                          </div>
                          <div className="text-[10.5px] text-zinc-500">
                            {entry.is_dir ? "Folder" : formatBytes(entry.size_bytes)}
                            {entry.modified_at ? ` · ${entry.modified_at}` : ""}
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={downloadingPath !== null}
                        onClick={() => void handleDownload(entry.path)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-200 transition hover:bg-white/[0.1] disabled:opacity-45"
                        title="Pobierz na komputer"
                      >
                        {busy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        Pobierz
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
