import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Download,
  FileText,
  FolderOpen,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Users,
  X,
} from "lucide-react";
import {
  BackupApiError,
  cancelBackupRestore,
  exportBackupData,
  fetchBackupCalls,
  fetchBackupChatMessages,
  fetchBackupChats,
  fetchBackupContacts,
  fetchBackupNotes,
  fetchBackupSummary,
  fetchLocalBackups,
  openSystemFolder,
  startBackupRestore,
  type BackupCall,
  type BackupChat,
  type BackupContact,
  type BackupExportKind,
  type BackupMessage,
  type BackupNote,
  type BackupSummary,
  type DeviceInfo,
  type LocalBackupItem,
  type RestoreServiceState,
} from "../lib/api";

type ExplorerTab = "overview" | "contacts" | "messages" | "notes" | "calls" | "restore";

interface BackupExplorerModalProps {
  open: boolean;
  selectedDevice: DeviceInfo | null;
  restoreState: RestoreServiceState | null;
  onRestoreUpdated: (state: RestoreServiceState) => void;
  onNotify: (message: string) => void;
  onClose: () => void;
}

function formatSize(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins === 0) return `${rem} s`;
  return `${mins}m ${String(rem).padStart(2, "0")}s`;
}

export function BackupExplorerModal({
  open,
  selectedDevice,
  restoreState,
  onRestoreUpdated,
  onNotify,
  onClose,
}: BackupExplorerModalProps) {
  const [backups, setBackups] = useState<LocalBackupItem[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [selectedBackupId, setSelectedBackupId] = useState<string | null>(null);
  const [tab, setTab] = useState<ExplorerTab>("overview");

  // Hasło do kopii zaszyfrowanej (trzymane wyłącznie w pamięci RAM podczas sesji)
  const [passwordsByBackup, setPasswordsByBackup] = useState<Record<string, string>>({});
  const [passwordDraft, setPasswordDraft] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Dane wczytane z Manifest.db
  const [summary, setSummary] = useState<BackupSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [contacts, setContacts] = useState<BackupContact[]>([]);
  const [contactsQuery, setContactsQuery] = useState("");
  const [chats, setChats] = useState<BackupChat[]>([]);
  const [chatsQuery, setChatsQuery] = useState("");
  const [selectedChatId, setSelectedChatId] = useState<number | null>(null);
  const [messages, setMessages] = useState<BackupMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [notes, setNotes] = useState<BackupNote[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState<number | null>(null);
  const [calls, setCalls] = useState<BackupCall[]>([]);
  const [tabLoading, setTabLoading] = useState(false);

  // Eksport
  const [exportingKind, setExportingKind] = useState<string | null>(null);
  const [lastExportFolder, setLastExportFolder] = useState<string | null>(null);

  // Opcje przywracania
  const [restoreReboot, setRestoreReboot] = useState(true);
  const [restoreSettings, setRestoreSettings] = useState(true);
  const [restoreSystem, setRestoreSystem] = useState(true);
  const [restoreSkipApps, setRestoreSkipApps] = useState(false);
  const [restoreConfirm, setRestoreConfirm] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);

  const selectedBackup = backups.find((b) => b.id === selectedBackupId) ?? null;
  const activePassword = selectedBackupId ? passwordsByBackup[selectedBackupId] ?? "" : "";

  const loadBackupsList = useCallback(async () => {
    setBackupsLoading(true);
    try {
      const list = await fetchLocalBackups();
      setBackups(list);
      setSelectedBackupId((curr) => {
        if (curr && list.some((b) => b.id === curr)) return curr;
        return list[0]?.id ?? null;
      });
    } catch {
      setBackups([]);
    } finally {
      setBackupsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadBackupsList();
  }, [open, loadBackupsList]);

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

  const loadSummary = useCallback(async (backupId: string, pwd: string) => {
    setSummaryLoading(true);
    setLoadError(null);
    setPasswordError(null);
    setNeedsPassword(false);
    try {
      const data = await fetchBackupSummary(backupId, pwd);
      setSummary(data);
    } catch (err) {
      setSummary(null);
      if (err instanceof BackupApiError && err.code === "password_required") {
        setNeedsPassword(true);
      } else if (err instanceof BackupApiError && err.code === "wrong_password") {
        setNeedsPassword(true);
        setPasswordError(err.message);
      } else {
        setLoadError(err instanceof Error ? err.message : "Nie udało się otworzyć kopii");
      }
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  // Reset danych przy zmianie wybranej kopii
  useEffect(() => {
    if (!open || !selectedBackupId) {
      setSummary(null);
      return;
    }
    setContacts([]);
    setChats([]);
    setSelectedChatId(null);
    setMessages([]);
    setNotes([]);
    setSelectedNoteId(null);
    setCalls([]);
    setLastExportFolder(null);
    setRestoreConfirm(false);
    setPasswordDraft(passwordsByBackup[selectedBackupId] ?? "");
    void loadSummary(selectedBackupId, passwordsByBackup[selectedBackupId] ?? "");
  }, [open, selectedBackupId, loadSummary]);

  // Leniwe ładowanie aktywnej zakładki
  useEffect(() => {
    if (!open || !selectedBackupId || !summary) return;
    if (tab === "overview" || tab === "restore") return;

    let cancelled = false;
    const run = async () => {
      setTabLoading(true);
      try {
        if (tab === "contacts" && contacts.length === 0) {
          const items = await fetchBackupContacts(selectedBackupId, activePassword);
          if (!cancelled) setContacts(items);
        } else if (tab === "messages" && chats.length === 0) {
          const items = await fetchBackupChats(selectedBackupId, activePassword);
          if (!cancelled) {
            setChats(items);
            if (items.length > 0) setSelectedChatId(items[0].id);
          }
        } else if (tab === "notes" && notes.length === 0) {
          const items = await fetchBackupNotes(selectedBackupId, activePassword);
          if (!cancelled) {
            setNotes(items);
            if (items.length > 0) setSelectedNoteId(items[0].id);
          }
        } else if (tab === "calls" && calls.length === 0) {
          const items = await fetchBackupCalls(selectedBackupId, activePassword, 500);
          if (!cancelled) setCalls(items);
        }
      } catch (err) {
        if (!cancelled) {
          onNotify(err instanceof Error ? err.message : "Błąd wczytywania danych z kopii");
        }
      } finally {
        if (!cancelled) setTabLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [open, selectedBackupId, summary, tab, activePassword]);

  // Wczytywanie wiadomości wybranego czatu
  useEffect(() => {
    if (!open || !selectedBackupId || tab !== "messages" || selectedChatId === null) return;
    let cancelled = false;
    setMessagesLoading(true);
    void fetchBackupChatMessages(selectedBackupId, selectedChatId, activePassword, 600)
      .then((items) => {
        if (!cancelled) setMessages(items);
      })
      .catch(() => {
        if (!cancelled) setMessages([]);
      })
      .finally(() => {
        if (!cancelled) setMessagesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, selectedBackupId, tab, selectedChatId, activePassword]);

  const filteredContacts = useMemo(() => {
    const q = contactsQuery.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.full_name.toLowerCase().includes(q) ||
        c.organization.toLowerCase().includes(q) ||
        c.phones.some((p) => p.toLowerCase().includes(q)) ||
        c.emails.some((e) => e.toLowerCase().includes(q))
    );
  }, [contacts, contactsQuery]);

  const filteredChats = useMemo(() => {
    const q = chatsQuery.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter(
      (c) =>
        c.display_name.toLowerCase().includes(q) ||
        c.identifier.toLowerCase().includes(q) ||
        c.preview.toLowerCase().includes(q)
    );
  }, [chats, chatsQuery]);

  if (!open) return null;

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBackupId || !passwordDraft) return;
    setPasswordsByBackup((prev) => ({ ...prev, [selectedBackupId]: passwordDraft }));
    await loadSummary(selectedBackupId, passwordDraft);
  };

  const handleExport = async (kind: BackupExportKind, chatId?: number | null) => {
    if (!selectedBackupId) return;
    setExportingKind(kind);
    try {
      const res = await exportBackupData(selectedBackupId, kind, activePassword, chatId);
      setLastExportFolder(res.folder);
      onNotify(`Wyeksportowano ${res.files.length} plik(i) do folderu _exports`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Błąd eksportu danych");
    } finally {
      setExportingKind(null);
    }
  };

  const handleStartRestore = async () => {
    if (!selectedDevice || !selectedBackupId) return;
    setRestoreBusy(true);
    try {
      const state = await startBackupRestore(selectedDevice.id, {
        backup_id: selectedBackupId,
        password: activePassword || undefined,
        reboot: restoreReboot,
        restore_settings: restoreSettings,
        restore_system: restoreSystem,
        skip_apps: restoreSkipApps,
      });
      onRestoreUpdated(state);
      onNotify("Rozpoczęto przywracanie kopii na iPhone");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Nie udało się uruchomić przywracania");
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleCancelRestore = async () => {
    if (!selectedDevice) return;
    const state = await cancelBackupRestore(selectedDevice.id);
    onRestoreUpdated(state);
  };

  const selectedNote = notes.find((n) => n.id === selectedNoteId) ?? null;
  const selectedChat = chats.find((c) => c.id === selectedChatId) ?? null;
  const deviceTrusted =
    selectedDevice !== null &&
    selectedDevice.state !== "locked" &&
    selectedDevice.state !== "untrusted";
  const restoreRunning = restoreState?.status === "running";

  const navTabs: { id: ExplorerTab; label: string; count?: number; icon: typeof Archive }[] = [
    { id: "overview", label: "Podsumowanie", icon: Archive },
    { id: "contacts", label: "Kontakty", count: summary?.counts.contacts, icon: Users },
    { id: "messages", label: "SMS / iMessage", count: summary?.counts.chats, icon: MessageSquare },
    { id: "notes", label: "Notatki", count: summary?.counts.notes, icon: FileText },
    { id: "calls", label: "Połączenia", count: summary?.counts.calls, icon: Phone },
    { id: "restore", label: "Przywróć na iPhone", icon: RotateCcw },
  ];

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="ui-scaled flex h-[min(700px,calc((100vh-40px)/var(--ui-scale,1)))] w-[min(1060px,calc((100vw-32px)/var(--ui-scale,1)))] overflow-hidden rounded-2xl border border-white/[0.1] bg-[#1c1c1e] shadow-[0_28px_90px_rgba(0,0,0,0.78)]">
        {/* Lewa kolumna: lista kopii zapasowych na dysku */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-white/[0.08] bg-[#18181a] p-3">
          <div className="mb-3 flex items-center justify-between px-1">
            <div>
              <h2 className="text-[13.5px] font-semibold text-zinc-100">Backup Explorer</h2>
              <p className="text-[11px] text-zinc-500">Lokalne kopie iPhone’a</p>
            </div>
            <button
              type="button"
              onClick={() => void loadBackupsList()}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
              title="Odśwież listę kopii"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${backupsLoading ? "animate-spin" : ""}`} />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">
            {backupsLoading && backups.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                Skanowanie kopii...
              </div>
            ) : backups.length === 0 ? (
              <div className="rounded-xl border border-white/[0.07] bg-black/25 p-3 text-[11.5px] leading-relaxed text-zinc-400">
                Brak lokalnych kopii zapasowych w folderze kopii. Najpierw utwórz kopię przez przycisk{" "}
                <strong className="text-zinc-200">Kopia</strong>.
              </div>
            ) : (
              backups.map((b) => {
                const active = b.id === selectedBackupId;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setSelectedBackupId(b.id)}
                    className={`w-full rounded-xl border p-2.5 text-left transition ${
                      active
                        ? "border-[#0a84ff]/60 bg-[#0a84ff]/15 text-white"
                        : "border-white/[0.06] bg-black/20 text-zinc-300 hover:bg-white/[0.05]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-[12.5px] font-medium">{b.device_name}</span>
                      {b.is_encrypted && (
                        <Lock className="h-3 w-3 shrink-0 text-amber-300" />
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-zinc-400">
                      <span>{b.product_version ? `iOS ${b.product_version}` : b.product_type || "Kopia"}</span>
                      <span className="tabular-nums">{formatSize(b.size_mb)}</span>
                    </div>
                    {b.last_backup_date && (
                      <div className="mt-0.5 text-[10px] text-zinc-500">{b.last_backup_date}</div>
                    )}
                    {!b.has_manifest_db && (
                      <div className="mt-1 text-[10px] text-amber-400">Brak Manifest.db (niepełna)</div>
                    )}
                  </button>
                );
              })
            )}
          </div>

          <div className="mt-2 border-t border-white/[0.07] pt-2.5">
            <button
              type="button"
              onClick={() => void openSystemFolder("backups")}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-[11.5px] text-zinc-300 transition hover:bg-white/[0.09]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Otwórz folder kopii
            </button>
          </div>
        </aside>

        {/* Prawa część: zakładki i zawartość wybranej kopii */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Nagłówek */}
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.08] px-4">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[14px] font-semibold text-zinc-100">
                {selectedBackup ? selectedBackup.device_name : "Wybierz kopię zapasową"}
              </span>
              {selectedBackup?.is_encrypted && (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-300">
                  Zaszyfrowana
                </span>
              )}
              {lastExportFolder && (
                <button
                  type="button"
                  onClick={() => void openSystemFolder(undefined, lastExportFolder)}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-medium text-emerald-300 hover:bg-emerald-500/25"
                >
                  <FolderOpen className="h-3 w-3" />
                  Otwórz wyeksportowane pliki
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

          {/* Pasek zakładek */}
          {summary && (
            <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-white/[0.07] bg-[#1a1a1c] px-4 py-2">
              {navTabs.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition ${
                      active
                        ? "bg-[#0a84ff]/20 text-white"
                        : "text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                    {item.count !== undefined && (
                      <span className="rounded-full bg-white/[0.08] px-1.5 py-0.2 text-[10px] tabular-nums text-zinc-300">
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Główny obszar treści */}
          <div className="min-h-0 flex-1 overflow-hidden">
            {!selectedBackup ? (
              <div className="flex h-full items-center justify-center p-6 text-[13px] text-zinc-500">
                Wybierz lokalną kopię zapasową z panelu po lewej stronie.
              </div>
            ) : summaryLoading ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-[12.5px] text-zinc-400">
                <Loader2 className="h-5 w-5 animate-spin text-[#0a84ff]" />
                <span>Odczytywanie bazy Manifest.db...</span>
              </div>
            ) : needsPassword ? (
              <div className="flex h-full items-center justify-center p-6">
                <form
                  onSubmit={(e) => void handleUnlock(e)}
                  className="w-full max-w-md space-y-3 rounded-2xl border border-amber-500/25 bg-[#222225] p-5"
                >
                  <div className="flex items-center gap-2 text-[14px] font-semibold text-zinc-100">
                    <KeyRound className="h-4 w-4 text-amber-300" />
                    Kopia jest zaszyfrowana
                  </div>
                  <p className="text-[12px] leading-relaxed text-zinc-400">
                    Wpisz hasło lokalnej kopii zapasowej iPhone’a, aby odszyfrować Manifest.db oraz bazy kontaktów, SMS-ów i notatek (hasło nie jest zapisywane na dysku).
                  </p>
                  <input
                    autoFocus
                    type="password"
                    value={passwordDraft}
                    onChange={(e) => setPasswordDraft(e.target.value)}
                    placeholder="Hasło kopii zapasowej..."
                    className="w-full rounded-lg border border-white/[0.12] bg-black/40 px-3 py-2 text-[12.5px] text-zinc-100 placeholder-zinc-500 focus:border-[#0a84ff] focus:outline-none"
                  />
                  {passwordError && (
                    <div className="text-[11.5px] text-red-400">{passwordError}</div>
                  )}
                  <button
                    type="submit"
                    disabled={!passwordDraft}
                    className="w-full rounded-lg bg-[#0a84ff] py-2 text-[12.5px] font-medium text-white transition hover:bg-[#1b8fff] disabled:opacity-45"
                  >
                    Odszyfruj i otwórz kopię
                  </button>
                </form>
              </div>
            ) : loadError ? (
              <div className="flex h-full items-center justify-center p-6">
                <div className="max-w-md rounded-2xl border border-red-500/25 bg-red-500/10 p-4 text-center text-[12.5px] text-red-200">
                  {loadError}
                </div>
              </div>
            ) : summary && tab === "overview" ? (
              <div className="h-full overflow-y-auto p-5 space-y-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    { label: "Kontakty", val: summary.counts.contacts, target: "contacts" as ExplorerTab },
                    { label: "Konwersacje SMS", val: summary.counts.chats, sub: `${summary.counts.messages} wiad.`, target: "messages" as ExplorerTab },
                    { label: "Notatki", val: summary.counts.notes, target: "notes" as ExplorerTab },
                    { label: "Połączenia", val: summary.counts.calls, target: "calls" as ExplorerTab },
                  ].map((card) => (
                    <button
                      key={card.label}
                      type="button"
                      onClick={() => setTab(card.target)}
                      className="rounded-xl border border-white/[0.08] bg-[#222225]/80 p-3.5 text-left transition hover:border-[#0a84ff]/50 hover:bg-[#26262a]"
                    >
                      <div className="text-[11px] text-zinc-400">{card.label}</div>
                      <div className="mt-1 text-[22px] font-semibold tabular-nums text-white">
                        {card.val}
                      </div>
                      {card.sub && <div className="text-[10.5px] text-zinc-500">{card.sub}</div>}
                    </button>
                  ))}
                </div>

                <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.08] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[13.5px] font-semibold text-white">
                        Eksport jednym kliknięciem (czytelne pliki na komputer)
                      </div>
                      <p className="mt-0.5 text-[12px] text-zinc-300/90">
                        Zapisuje Kontakty (.vcf do Androida/Google i .csv), SMS/iMessage (.html i .csv), Notatki (.html i .txt) oraz Historię połączeń (.csv).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={exportingKind !== null}
                      onClick={() => void handleExport("all")}
                      className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-[12.5px] font-medium text-black transition hover:bg-emerald-400 disabled:opacity-50"
                    >
                      {exportingKind === "all" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      Eksportuj wszystko
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.07] bg-black/25 p-3.5 text-[11.5px] text-zinc-400">
                  <div className="font-mono text-[11px] text-zinc-300 break-all">
                    Ścieżka: {selectedBackup.path}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-500">
                    <span>iOS: {summary.product_version || "—"}</span>
                    <span>Rozmiar: {formatSize(selectedBackup.size_mb)}</span>
                    {selectedBackup.udid && <span>UDID: {selectedBackup.udid}</span>}
                  </div>
                </div>
              </div>
            ) : summary && tab === "contacts" ? (
              <div className="flex h-full flex-col p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-white/[0.08] bg-black/35 px-2.5 py-1.5">
                    <Search className="h-3.5 w-3.5 text-zinc-500" />
                    <input
                      type="text"
                      value={contactsQuery}
                      onChange={(e) => setContactsQuery(e.target.value)}
                      placeholder="Szukaj po nazwisku, numerze lub e-mailu..."
                      className="w-full bg-transparent text-[12px] text-zinc-100 placeholder-zinc-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={exportingKind !== null}
                      onClick={() => void handleExport("contacts_vcf")}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a84ff] px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-[#1b8fff] disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Eksportuj .VCF
                    </button>
                    <button
                      type="button"
                      disabled={exportingKind !== null}
                      onClick={() => void handleExport("contacts_csv")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-[11.5px] text-zinc-200 hover:bg-white/[0.1] disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      .CSV
                    </button>
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-white/[0.07] bg-black/20">
                  {tabLoading ? (
                    <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-zinc-400">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Wczytywanie kontaktów...
                    </div>
                  ) : filteredContacts.length === 0 ? (
                    <div className="py-12 text-center text-[12px] text-zinc-500">
                      Brak pasujących kontaktów.
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.05]">
                      {filteredContacts.map((c) => (
                        <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-medium text-zinc-100">{c.full_name}</div>
                            {c.organization && (
                              <div className="text-[11px] text-zinc-500">{c.organization}</div>
                            )}
                          </div>
                          <div className="text-right font-mono text-[11.5px] text-zinc-300">
                            {c.phones.map((p) => (
                              <div key={p}>{p}</div>
                            ))}
                            {c.emails.map((em) => (
                              <div key={em} className="font-sans text-[11px] text-zinc-400">
                                {em}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : summary && tab === "messages" ? (
              <div className="flex h-full min-h-0">
                {/* Lista czatów */}
                <div className="flex w-64 shrink-0 flex-col border-r border-white/[0.07] p-3">
                  <div className="mb-2 flex items-center gap-2 rounded-lg border border-white/[0.08] bg-black/35 px-2 py-1">
                    <Search className="h-3.5 w-3.5 text-zinc-500" />
                    <input
                      type="text"
                      value={chatsQuery}
                      onChange={(e) => setChatsQuery(e.target.value)}
                      placeholder="Szukaj rozmowy..."
                      className="w-full bg-transparent text-[11.5px] text-zinc-100 placeholder-zinc-500 focus:outline-none"
                    />
                  </div>
                  <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
                    {tabLoading ? (
                      <div className="py-8 text-center text-[11.5px] text-zinc-400">Wczytywanie...</div>
                    ) : (
                      filteredChats.map((ch) => {
                        const active = ch.id === selectedChatId;
                        return (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => setSelectedChatId(ch.id)}
                            className={`w-full rounded-lg px-2.5 py-2 text-left transition ${
                              active ? "bg-[#0a84ff]/20 text-white" : "text-zinc-300 hover:bg-white/[0.05]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate text-[12px] font-medium">{ch.display_name}</span>
                              <span className="shrink-0 text-[10px] tabular-nums text-zinc-400">
                                {ch.message_count}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-[10.5px] text-zinc-500">
                              {ch.preview || ch.identifier}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Podgląd wybranej rozmowy */}
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] px-4 py-2">
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-medium text-zinc-100">
                        {selectedChat ? selectedChat.display_name : "Wybierz konwersację"}
                      </div>
                      {selectedChat && (
                        <div className="text-[10.5px] text-zinc-500">
                          {selectedChat.identifier} · {selectedChat.service}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {selectedChat && (
                        <button
                          type="button"
                          disabled={exportingKind !== null}
                          onClick={() => void handleExport("messages_html", selectedChat.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#0a84ff] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#1b8fff] disabled:opacity-50"
                        >
                          <Download className="h-3 w-3" />
                          Ten czat (.HTML)
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={exportingKind !== null}
                        onClick={() => void handleExport("messages_html")}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.1] disabled:opacity-50"
                      >
                        Wszystkie (.HTML)
                      </button>
                    </div>
                  </div>

                  <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
                    {messagesLoading ? (
                      <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-zinc-400">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Wczytywanie wiadomości...
                      </div>
                    ) : messages.length === 0 ? (
                      <div className="py-12 text-center text-[12px] text-zinc-500">
                        Brak wiadomości do wyświetlenia.
                      </div>
                    ) : (
                      messages.map((m) => (
                        <div
                          key={m.id}
                          className={`flex flex-col ${m.is_from_me ? "items-end" : "items-start"}`}
                        >
                          <div
                            className={`max-w-[78%] rounded-2xl px-3 py-2 text-[12.5px] leading-relaxed break-words whitespace-pre-wrap ${
                              m.is_from_me
                                ? "bg-[#0a84ff] text-white"
                                : "bg-[#2c2c30] text-zinc-100"
                            }`}
                          >
                            {m.text}
                          </div>
                          <span className="mt-0.5 px-1 text-[10px] text-zinc-500">
                            {m.date || ""}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            ) : summary && tab === "notes" ? (
              <div className="flex h-full min-h-0">
                <div className="flex w-64 shrink-0 flex-col border-r border-white/[0.07] p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[11.5px] font-medium text-zinc-300">Lista notatek</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={exportingKind !== null}
                        onClick={() => void handleExport("notes_html")}
                        className="rounded-md bg-[#0a84ff] px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-[#1b8fff]"
                      >
                        .HTML
                      </button>
                      <button
                        type="button"
                        disabled={exportingKind !== null}
                        onClick={() => void handleExport("notes_txt")}
                        className="rounded-md bg-white/[0.08] px-2 py-0.5 text-[10.5px] text-zinc-200 hover:bg-white/[0.14]"
                      >
                        .TXT
                      </button>
                    </div>
                  </div>
                  <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
                    {tabLoading ? (
                      <div className="py-8 text-center text-[11.5px] text-zinc-400">Wczytywanie...</div>
                    ) : notes.length === 0 ? (
                      <div className="py-8 text-center text-[11.5px] text-zinc-500">Brak notatek</div>
                    ) : (
                      notes.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => setSelectedNoteId(n.id)}
                          className={`w-full rounded-lg px-2.5 py-2 text-left transition ${
                            n.id === selectedNoteId
                              ? "bg-[#0a84ff]/20 text-white"
                              : "text-zinc-300 hover:bg-white/[0.05]"
                          }`}
                        >
                          <div className="truncate text-[12px] font-medium">{n.title}</div>
                          <div className="mt-0.5 truncate text-[10px] text-zinc-500">
                            {n.folder} · {n.modified_at || "—"}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
                <div className="min-w-0 flex-1 overflow-y-auto p-5">
                  {selectedNote ? (
                    <div>
                      <h3 className="text-[16px] font-semibold text-white">{selectedNote.title}</h3>
                      <div className="mt-1 text-[11px] text-zinc-500">
                        Folder: {selectedNote.folder} · Zmodyfikowano: {selectedNote.modified_at || "—"}
                      </div>
                      <pre className="mt-4 whitespace-pre-wrap font-sans text-[13px] leading-relaxed text-zinc-200">
                        {selectedNote.body}
                      </pre>
                    </div>
                  ) : (
                    <div className="py-12 text-center text-[12px] text-zinc-500">
                      Wybierz notatkę z listy po lewej stronie.
                    </div>
                  )}
                </div>
              </div>
            ) : summary && tab === "calls" ? (
              <div className="flex h-full flex-col p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[12px] text-zinc-400">
                    Ostatnie {calls.length} połączeń z historii telefonu
                  </span>
                  <button
                    type="button"
                    disabled={exportingKind !== null}
                    onClick={() => void handleExport("calls_csv")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a84ff] px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-[#1b8fff] disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Eksportuj .CSV
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-white/[0.07] bg-black/20">
                  {tabLoading ? (
                    <div className="py-12 text-center text-[12px] text-zinc-400">Wczytywanie...</div>
                  ) : calls.length === 0 ? (
                    <div className="py-12 text-center text-[12px] text-zinc-500">
                      Brak zapisanych połączeń.
                    </div>
                  ) : (
                    <table className="w-full text-left text-[12px]">
                      <thead className="sticky top-0 bg-[#222225] text-[11px] text-zinc-400">
                        <tr>
                          <th className="px-3.5 py-2 font-medium">Numer / Kontakt</th>
                          <th className="px-3.5 py-2 font-medium">Kierunek</th>
                          <th className="px-3.5 py-2 font-medium">Usługa</th>
                          <th className="px-3.5 py-2 font-medium">Czas</th>
                          <th className="px-3.5 py-2 font-medium text-right">Data</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {calls.map((c) => (
                          <tr key={c.id} className="hover:bg-white/[0.03]">
                            <td className="px-3.5 py-2 font-mono text-zinc-100">{c.address}</td>
                            <td
                              className={`px-3.5 py-2 ${
                                c.direction === "Nieodebrane"
                                  ? "text-red-400"
                                  : c.outgoing
                                    ? "text-[#66b3ff]"
                                    : "text-emerald-300"
                              }`}
                            >
                              {c.direction}
                            </td>
                            <td className="px-3.5 py-2 text-zinc-400">{c.service}</td>
                            <td className="px-3.5 py-2 tabular-nums text-zinc-300">
                              {formatDuration(c.duration_s)}
                            </td>
                            <td className="px-3.5 py-2 text-right tabular-nums text-zinc-400">
                              {c.date || "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            ) : summary && tab === "restore" ? (
              <div className="h-full overflow-y-auto p-5 space-y-4">
                <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                    <div className="text-[12px] leading-relaxed text-amber-100/90">
                      <strong className="text-white">Uwaga przed przywróceniem kopii:</strong>{" "}
                      przywracanie nadpisze dane na docelowym iPhone’ie, wymaga wyłączenia funkcji{" "}
                      <strong className="text-white">Znajdź mój iPhone (Find My)</strong> oraz wersji iOS równej lub nowszej niż wersja kopii ({summary.product_version || "?"}). Nie odłączaj kabla USB w trakcie procesu.
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-[#222225]/80 p-4 space-y-2.5 text-[12px]">
                  <div className="text-[13px] font-medium text-zinc-100">
                    Docelowe urządzenie USB:{" "}
                    <span className="text-[#66b3ff]">
                      {selectedDevice
                        ? `${selectedDevice.name} (${selectedDevice.os_version})`
                        : "Brak podpiętego iPhone’a"}
                    </span>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between py-1 text-zinc-300">
                    <span>Uruchom iPhone ponownie po zakończeniu</span>
                    <input
                      type="checkbox"
                      checked={restoreReboot}
                      onChange={(e) => setRestoreReboot(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#0a84ff]"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between py-1 text-zinc-300">
                    <span>Przywróć ustawienia urządzenia</span>
                    <input
                      type="checkbox"
                      checked={restoreSettings}
                      onChange={(e) => setRestoreSettings(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#0a84ff]"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between py-1 text-zinc-300">
                    <span>Przywróć pliki systemowe</span>
                    <input
                      type="checkbox"
                      checked={restoreSystem}
                      onChange={(e) => setRestoreSystem(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#0a84ff]"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between py-1 text-zinc-300">
                    <span>Pomiń przywracanie aplikacji ze sklepu (szybciej)</span>
                    <input
                      type="checkbox"
                      checked={restoreSkipApps}
                      onChange={(e) => setRestoreSkipApps(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#0a84ff]"
                    />
                  </label>
                </div>

                {restoreState && (restoreRunning || restoreState.message) && (
                  <div className="rounded-xl border border-white/[0.08] bg-black/35 p-3.5 space-y-2">
                    {restoreRunning && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                        <div
                          style={{
                            width:
                              restoreState.progress && restoreState.progress > 0
                                ? `${Math.min(100, restoreState.progress)}%`
                                : "35%",
                          }}
                          className="h-full rounded-full bg-[#0a84ff] transition-all"
                        />
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[12px]">
                      <span
                        className={
                          restoreState.status === "error"
                            ? "text-red-400"
                            : restoreState.status === "completed"
                              ? "text-emerald-400"
                              : "text-zinc-200"
                        }
                      >
                        {restoreState.message}
                      </span>
                      {restoreRunning && restoreState.progress !== null && (
                        <span className="tabular-nums text-zinc-300">
                          {restoreState.progress.toFixed(0)}%
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {!restoreRunning && (
                  <label className="flex cursor-pointer items-center gap-2 text-[12px] text-zinc-300">
                    <input
                      type="checkbox"
                      checked={restoreConfirm}
                      onChange={(e) => setRestoreConfirm(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#0a84ff]"
                    />
                    <span>
                      Rozumiem, że przywrócenie nadpisze bieżące dane na podłączonym iPhone’ie.
                    </span>
                  </label>
                )}

                <div className="flex items-center gap-2">
                  {restoreRunning ? (
                    <button
                      type="button"
                      onClick={() => void handleCancelRestore()}
                      className="inline-flex items-center gap-2 rounded-lg bg-red-500/20 px-4 py-2 text-[12px] font-medium text-red-300 hover:bg-red-500/30"
                    >
                      <Square className="h-3 w-3 fill-current" />
                      Przerwij przywracanie
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!deviceTrusted || !restoreConfirm || restoreBusy}
                      onClick={() => void handleStartRestore()}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#0a84ff] px-4 py-2 text-[12.5px] font-medium text-white transition hover:bg-[#1b8fff] disabled:opacity-45"
                    >
                      {restoreBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <RotateCcw className="h-4 w-4" />
                      )}
                      Przywróć wybraną kopię na iPhone
                    </button>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
