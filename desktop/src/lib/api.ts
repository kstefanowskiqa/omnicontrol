import { DEFAULT_SHORTCUTS, type ShortcutMap } from "./shortcuts";

export type DeviceState = "untrusted" | "locked" | "needs_agent" | "ready";
export type TunnelBackend = "iproxy" | "python";
export type PreferredTunnel = "auto" | "iproxy" | "python";
export type DisplayMode = "real_1_1" | "fit_window";
export type AppLanguage = "pl" | "en";
export type EscBehavior = "home" | "back" | "close_only";
export type PhotosMediaFilter = "all" | "photos" | "videos";
export type HardwareButton =
  | "home"
  | "lock"
  | "unlock"
  | "volumeUp"
  | "volumeDown"
  | "back"
  | "appSwitcher";

export interface StreamSettings {
  fps: number;
  scale: number;
  quality: number;
}

export interface DeviceInfo {
  id: string;
  name: string;
  platform: "ios" | "android";
  model: string;
  os_version: string;
  battery: number | null;
  state: DeviceState;
  connection: "usb" | "wifi";
  screen_width: number;
  screen_height: number;
  stream_url?: string | null;
  tunnel_backend?: TunnelBackend;
  stream_fps?: number;
  stream_scale?: number;
  stream_quality?: number;
}

export interface WdaServiceState {
  status: "idle" | "mounting" | "starting" | "running" | "error";
  running: boolean;
  bundle_id: string | null;
  message: string;
  logs: string[];
}

export interface BackupServiceState {
  status: "idle" | "running" | "completed" | "error" | "cancelled";
  progress: number | null;
  folder: string;
  size_mb: number;
  message: string;
  logs?: string[];
  started_at: number | null;
  finished_at: number | null;
  exists: boolean;
}

export interface PhotosExportServiceState {
  status: "idle" | "scanning" | "running" | "completed" | "error" | "cancelled";
  progress: number | null;
  total_files: number;
  copied_files: number;
  converted_files: number;
  skipped_files: number;
  failed_files: number;
  total_mb: number;
  copied_mb: number;
  current_file: string;
  media_filter: PhotosMediaFilter;
  organize_by_date: boolean;
  convert_heic: boolean;
  heic_converter_available: boolean;
  folder: string;
  size_mb: number;
  message: string;
  logs?: string[];
  started_at: number | null;
  finished_at: number | null;
  exists: boolean;
}

export interface RestoreServiceState {
  status: "idle" | "running" | "completed" | "error" | "cancelled";
  progress: number | null;
  backup_id: string;
  source_udid: string;
  message: string;
  logs?: string[];
  started_at: number | null;
  finished_at: number | null;
}

export interface RecordingServiceState {
  status: "idle" | "recording" | "finalizing" | "completed" | "error";
  recording: boolean;
  ffmpeg_available: boolean;
  file_path: string | null;
  filename: string | null;
  folder: string;
  duration_s: number;
  frames: number;
  size_mb: number;
  message: string;
  logs?: string[];
}

export type AndroidExportScope =
  | "dcim"
  | "downloads"
  | "pictures"
  | "messengers"
  | "all_media";

export interface ScrcpyServiceState {
  status: "idle" | "running" | "error";
  running: boolean;
  scrcpy_available: boolean;
  adb_available: boolean;
  message: string;
  logs?: string[];
  started_at: number | null;
}

export interface AndroidExportServiceState {
  status: "idle" | "scanning" | "running" | "completed" | "error" | "cancelled";
  progress: number | null;
  scope: AndroidExportScope;
  organize_by_date: boolean;
  total_files: number;
  copied_files: number;
  skipped_files: number;
  failed_files: number;
  total_mb: number;
  copied_mb: number;
  current_file: string;
  folder: string;
  size_mb: number;
  message: string;
  logs?: string[];
  started_at: number | null;
  finished_at: number | null;
  exists: boolean;
}

export interface DeviceServicesState {
  tunneld_running: boolean;
  wda: WdaServiceState;
  backup: BackupServiceState;
  photos: PhotosExportServiceState;
  restore?: RestoreServiceState;
  recording?: RecordingServiceState;
  scrcpy?: ScrcpyServiceState;
  android_export?: AndroidExportServiceState;
}

export interface AppItem {
  bundle_id: string;
  name: string;
  active: boolean;
  running: boolean;
  recent?: boolean;
  system: boolean;
}

export interface AppSettings {
  general: {
    always_on_top: boolean;
    auto_connect_usb: boolean;
    display_mode: DisplayMode;
    monitor_scale: number;
    show_touch_ripple: boolean;
    show_hud: boolean;
    show_device_frame: boolean;
    sidebar_default_open: boolean;
    ui_scale: number;
    language: AppLanguage;
  };
  stream: {
    remember_last_stream: boolean;
    default_fps: number;
    default_scale: number;
    default_quality: number;
    preferred_tunnel: PreferredTunnel;
  };
  controls: {
    direct_typing_on_start: boolean;
    invert_scroll: boolean;
    scroll_distance_pct: number;
    scroll_duration_ms: number;
    esc_behavior: EscBehavior;
    shortcuts: ShortcutMap;
  };
  files: {
    backups_dir: string;
    screenshots_dir: string;
    photos_dir: string;
    recordings_dir: string;
    screenshot_save_to_disk: boolean;
    screenshot_copy_clipboard: boolean;
  };
  ios_engine: {
    wda_bundle_id: string;
    engine_port: number;
    wda_base_port: number;
    mjpeg_base_port: number;
  };
}

export type SettingsPatch = {
  general?: Partial<AppSettings["general"]>;
  stream?: Partial<AppSettings["stream"]>;
  controls?: Omit<Partial<AppSettings["controls"]>, "shortcuts"> & {
    shortcuts?: Partial<ShortcutMap>;
  };
  files?: Partial<AppSettings["files"]>;
  ios_engine?: Partial<AppSettings["ios_engine"]>;
};

export interface SettingsResponse {
  settings: AppSettings;
  active_ports: {
    engine_port: number;
    wda_base_port: number;
    mjpeg_base_port: number;
  };
  restart_required: boolean;
  tunnels_restarted?: boolean;
}

export interface ActiveDeviceDiagnostic {
  id: string;
  name: string;
  state: DeviceState;
  tunnel_backend: TunnelBackend;
  wda_port: number;
  mjpeg_port: number;
  wda_running: boolean;
  wda_status: string;
}

export interface DiagnosticsInfo {
  engine_online: boolean;
  engine_port: number;
  configured_engine_port: number;
  wda_base_port: number;
  mjpeg_base_port: number;
  restart_required: boolean;
  tunneld_running: boolean;
  iproxy_available: boolean;
  heic_converter_available?: boolean;
  iproxy_path: string | null;
  backups_dir: string;
  backups_size_mb: number;
  photos_dir: string;
  photos_size_mb: number;
  recordings_dir?: string;
  recordings_size_mb?: number;
  ffmpeg_available?: boolean;
  screenshots_dir: string;
  wda_bundle_id_cached: string;
  active_devices: ActiveDeviceDiagnostic[];
  logs_out: string[];
  logs_err: string[];
}

export interface ScreenshotCaptureResult {
  ok: boolean;
  saved: boolean;
  copied: boolean;
  path: string | null;
  filename: string;
}

export interface DiskSpaceInfo {
  path: string;
  drive: string;
  total_gb: number | null;
  free_gb: number | null;
  used_gb: number | null;
  used_pct: number | null;
  ok: boolean;
  error?: string;
}

export interface AmdsStatus {
  installed: boolean;
  running: boolean;
  state: string;
}

export interface RecoveryStatus {
  supported: boolean;
  in_recovery: boolean;
  mode?: string;
  ecid?: string | null;
  product?: string | null;
  error?: string;
}

export interface PreflightStatus {
  apple_drivers_ready: boolean;
  amds: AmdsStatus;
  usbmux_ok: boolean;
  usbmux_error: string | null;
  iproxy_available: boolean;
  heic_converter_available: boolean;
  adb_available?: boolean;
  adb_path?: string | null;
  scrcpy_available?: boolean;
  scrcpy_path?: string | null;
  recovery: RecoveryStatus;
  disks: {
    backups: DiskSpaceInfo;
    photos: DiskSpaceInfo;
  };
  warnings: string[];
}

export interface TopAppSize {
  name: string;
  total_gb: number;
  static_gb: number;
  dynamic_gb: number;
}

export interface DeviceHealthInfo {
  udid: string;
  available: boolean;
  error: string | null;
  storage: {
    total_gb: number | null;
    data_capacity_gb: number | null;
    system_gb?: number | null;
    used_gb: number | null;
    free_gb: number | null;
    used_pct: number | null;
    used_physical_gb?: number | null;
    free_physical_gb?: number | null;
    used_physical_pct?: number | null;
    used_estimated_gb?: number | null;
    free_estimated_gb?: number | null;
    used_estimated_pct?: number | null;
    non_app_data_gb?: number | null;
    available_with_purge_gb?: number | null;
    apps_total_gb?: number | null;
    apps_count?: number | null;
    photos_gb?: number | null;
    purgeable_cache_gb?: number | null;
    deep_scanned?: boolean;
    top_apps?: TopAppSize[];
    low_storage_warning: boolean;
  };
  battery: {
    level_pct: number | null;
    is_charging: boolean | null;
    external_connected?: boolean | null;
    fully_charged?: boolean | null;
    adapter_watts?: number | null;
    cycle_count: number | null;
    design_capacity_mah: number | null;
    nominal_capacity_mah: number | null;
    health_pct: number | null;
    temperature_c: number | null;
  };
  pc_disks: {
    backups: DiskSpaceInfo;
    photos: DiskSpaceInfo;
  };
  backup_space_warning: boolean;
}

export interface HealthCompletedStep {
  id: string;
  label: string;
  duration_s: number;
}

export interface HealthStreamEvent {
  type: "step" | "progress" | "update" | "done" | "error";
  step: string;
  label: string;
  deep: boolean;
  elapsed_s: number;
  step_elapsed_s?: number;
  completed_steps: HealthCompletedStep[];
  health: DeviceHealthInfo;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  general: {
    always_on_top: false,
    auto_connect_usb: true,
    display_mode: "real_1_1",
    monitor_scale: 1,
    show_touch_ripple: true,
    show_hud: true,
    show_device_frame: true,
    sidebar_default_open: true,
    ui_scale: 1.1,
    language: "pl",
  },
  stream: {
    remember_last_stream: true,
    default_fps: 45,
    default_scale: 50,
    default_quality: 30,
    preferred_tunnel: "auto",
  },
  controls: {
    direct_typing_on_start: true,
    invert_scroll: false,
    scroll_distance_pct: 34,
    scroll_duration_ms: 210,
    esc_behavior: "home",
    shortcuts: { ...DEFAULT_SHORTCUTS },
  },
  files: {
    backups_dir: "F:\\omnicontrol\\backups",
    screenshots_dir: "F:\\omnicontrol\\screenshots",
    photos_dir: "F:\\omnicontrol\\photos",
    recordings_dir: "F:\\omnicontrol\\recordings",
    screenshot_save_to_disk: true,
    screenshot_copy_clipboard: true,
  },
  ios_engine: {
    wda_bundle_id: "",
    engine_port: 17420,
    wda_base_port: 8100,
    mjpeg_base_port: 9100,
  },
};

export const API_BASE: string =
  (import.meta.env.VITE_API_BASE as string | undefined) || "http://127.0.0.1:17420";

export async function fetchSettings(): Promise<SettingsResponse> {
  const res = await fetch(`${API_BASE}/api/settings`);
  if (!res.ok) throw new Error("Nie udało się pobrać ustawień");
  return (await res.json()) as SettingsResponse;
}

export async function updateSettings(patch: SettingsPatch): Promise<SettingsResponse> {
  const res = await fetch(`${API_BASE}/api/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error("Nie udało się zapisać ustawień");
  return (await res.json()) as SettingsResponse;
}

export async function resetSettings(): Promise<SettingsResponse> {
  const res = await fetch(`${API_BASE}/api/settings/reset`, { method: "POST" });
  if (!res.ok) throw new Error("Nie udało się przywrócić ustawień domyślnych");
  return (await res.json()) as SettingsResponse;
}

export async function fetchDiagnostics(): Promise<DiagnosticsInfo> {
  const res = await fetch(`${API_BASE}/api/system/diagnostics`);
  if (!res.ok) throw new Error("Nie udało się pobrać diagnostyki");
  return (await res.json()) as DiagnosticsInfo;
}

export async function browseFolder(initialDir = ""): Promise<string | null> {
  const res = await fetch(`${API_BASE}/api/system/browse-folder`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ initial_dir: initialDir }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { path: string | null };
  return data.path;
}

export async function openSystemFolder(
  target?: "backups" | "screenshots" | "photos" | "recordings" | "app_files" | "root",
  path?: string
): Promise<void> {
  await fetch(`${API_BASE}/api/system/open-folder`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target, path }),
  });
}

export async function clearAppsCache(): Promise<void> {
  await fetch(`${API_BASE}/api/system/clear-apps-cache`, { method: "POST" });
}

export async function fetchDevices(): Promise<DeviceInfo[]> {
  const res = await fetch(`${API_BASE}/api/devices`);
  if (!res.ok) throw new Error("Backend offline");
  const data = await res.json();
  return data.devices as DeviceInfo[];
}

export async function fetchDeviceServices(id: string): Promise<DeviceServicesState> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/services`);
  if (!res.ok) throw new Error("Nie udało się pobrać statusu usług");
  return (await res.json()) as DeviceServicesState;
}

export async function startTunneld(): Promise<void> {
  await fetch(`${API_BASE}/api/system/start-tunneld`, { method: "POST" });
}

export async function detectDeviceWda(
  id: string
): Promise<{ found: boolean; bundle_id: string; settings: AppSettings }> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/wda/detect`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Nie udało się wykryć WebDriverAgent");
  return (await res.json()) as { found: boolean; bundle_id: string; settings: AppSettings };
}

export async function startWda(
  id: string,
  forceRedetect = false
): Promise<{ wda: WdaServiceState; device: DeviceInfo }> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/wda/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ force_redetect: forceRedetect }),
  });
  if (!res.ok) throw new Error("Nie udało się uruchomić WebDriverAgent");
  return (await res.json()) as { wda: WdaServiceState; device: DeviceInfo };
}

export async function stopWda(id: string): Promise<void> {
  await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/wda/stop`, { method: "POST" });
}

export async function restartDeviceTunnel(id: string): Promise<DeviceInfo> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/tunnel/restart`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Nie udało się zrestartować tunelu USB");
  const data = await res.json();
  return data.device as DeviceInfo;
}

export async function startBackup(id: string, full = false): Promise<BackupServiceState> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/backup/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ full }),
  });
  if (!res.ok) throw new Error("Nie udało się rozpocząć kopii zapasowej");
  const data = await res.json();
  return data.backup as BackupServiceState;
}

export async function cancelBackup(id: string): Promise<BackupServiceState> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/backup/cancel`, {
    method: "POST",
  });
  const data = await res.json();
  return data.backup as BackupServiceState;
}

export async function openBackupFolder(id: string): Promise<void> {
  await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/backup/open`, {
    method: "POST",
  });
}

export async function startPhotosExport(
  id: string,
  mediaFilter: PhotosMediaFilter = "all",
  skipExisting = true,
  organizeByDate = false,
  convertHeic = false
): Promise<PhotosExportServiceState> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/photos/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      media_filter: mediaFilter,
      skip_existing: skipExisting,
      organize_by_date: organizeByDate,
      convert_heic: convertHeic,
    }),
  });
  if (!res.ok) throw new Error("Nie udało się rozpocząć eksportu zdjęć i filmów");
  const data = await res.json();
  return data.photos as PhotosExportServiceState;
}

export async function cancelPhotosExport(id: string): Promise<PhotosExportServiceState> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/photos/cancel`, {
    method: "POST",
  });
  const data = await res.json();
  return data.photos as PhotosExportServiceState;
}

export async function openPhotosFolder(id: string): Promise<void> {
  await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/photos/open`, {
    method: "POST",
  });
}

export async function connectDevice(id: string): Promise<DeviceInfo> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/connect`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Nie udało się połączyć z urządzeniem");
  const data = await res.json();
  return data.device as DeviceInfo;
}

export async function updateStreamSettings(id: string, settings: StreamSettings): Promise<DeviceInfo> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/stream-settings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  if (!res.ok) throw new Error("Nie udało się zaktualizować ustawień strumienia");
  const data = await res.json();
  return data.device as DeviceInfo;
}

export async function sendTouch(
  id: string,
  payload: { kind: "tap" | "swipe"; x1: number; y1: number; x2?: number; y2?: number; duration_ms: number }
): Promise<void> {
  await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/touch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function sendButton(id: string, button: HardwareButton): Promise<void> {
  await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/button`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ button }),
  });
}

export async function sendText(id: string, text: string): Promise<void> {
  await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/type`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
}

export async function fetchDeviceApps(id: string, refresh = false): Promise<AppItem[]> {
  const qs = refresh ? "?refresh=true" : "";
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/apps${qs}`);
  if (!res.ok) throw new Error("Nie udało się pobrać listy aplikacji");
  const data = await res.json();
  return data.apps as AppItem[];
}

export async function activateDeviceApp(id: string, bundleId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/apps/activate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bundle_id: bundleId }),
  });
  if (!res.ok) throw new Error("Nie udało się uruchomić aplikacji");
}

export async function terminateDeviceApp(id: string, bundleId: string): Promise<void> {
  await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/apps/terminate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bundle_id: bundleId }),
  });
}

export async function captureDeviceScreenshot(id: string): Promise<ScreenshotCaptureResult> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/screenshot/capture`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Nie udało się wykonać zrzutu ekranu");
  return (await res.json()) as ScreenshotCaptureResult;
}

export function getStreamUrl(id: string): string {
  return `${API_BASE}/api/devices/${encodeURIComponent(id)}/stream`;
}

export function getScreenshotUrl(id: string): string {
  return `${API_BASE}/api/devices/${encodeURIComponent(id)}/screenshot`;
}

export async function fetchPreflight(): Promise<PreflightStatus> {
  const res = await fetch(`${API_BASE}/api/system/preflight`);
  if (!res.ok) throw new Error("Nie udało się sprawdzić środowiska Windows");
  return (await res.json()) as PreflightStatus;
}

export async function fetchDeviceHealth(id: string): Promise<DeviceHealthInfo> {
  const res = await fetch(`${API_BASE}/api/devices/${encodeURIComponent(id)}/health`);
  if (!res.ok) throw new Error("Nie udało się pobrać diagnostyki urządzenia");
  return (await res.json()) as DeviceHealthInfo;
}

export async function fetchRecoveryStatus(): Promise<RecoveryStatus> {
  const res = await fetch(`${API_BASE}/api/system/recovery/status`);
  if (!res.ok) throw new Error("Nie udało się sprawdzić trybu Recovery");
  return (await res.json()) as RecoveryStatus;
}

export async function exitRecoveryMode(): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${API_BASE}/api/system/recovery/exit`, { method: "POST" });
  if (!res.ok) throw new Error("Nie udało się wysłać polecenia wyjścia z Recovery");
  return (await res.json()) as { ok: boolean; message: string };
}

export async function streamDeviceHealth(
  id: string,
  deep: boolean,
  onEvent: (ev: HealthStreamEvent) => void,
  signal?: AbortSignal
): Promise<DeviceHealthInfo | null> {
  const qs = deep ? "?deep=true" : "";
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(id)}/health/stream${qs}`,
    { signal }
  );
  if (!res.ok || !res.body) {
    throw new Error("Nie udało się uruchomić strumienia diagnostyki");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let lastHealth: DeviceHealthInfo | null = null;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() ?? "";

      for (const block of blocks) {
        const dataLines = block
          .split("\n")
          .filter((ln) => ln.startsWith("data:"))
          .map((ln) => ln.slice(5).trim());
        if (dataLines.length === 0) continue;
        try {
          const parsed = JSON.parse(dataLines.join("\n")) as HealthStreamEvent;
          if (parsed.health) lastHealth = parsed.health;
          onEvent(parsed);
        } catch {
          // Ignoruj niepełny fragment
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  return lastHealth;
}

// ===========================================================================
// FAZA 2: Backup Explorer, Szyfrowanie / Przywracanie, Pliki aplikacji
// ===========================================================================

export interface LocalBackupItem {
  id: string;
  path: string;
  device_name: string;
  product_type: string;
  product_version: string;
  serial_number: string;
  udid: string;
  last_backup_date: string | null;
  is_encrypted: boolean;
  has_manifest_db: boolean;
  size_mb: number;
}

export interface BackupSummary {
  backup_id: string;
  device_name: string;
  product_version: string;
  is_encrypted: boolean;
  counts: {
    contacts: number;
    chats: number;
    messages: number;
    notes: number;
    calls: number;
  };
}

export interface BackupContact {
  id: number;
  first_name: string;
  middle_name: string;
  last_name: string;
  full_name: string;
  organization: string;
  note: string;
  phones: string[];
  emails: string[];
}

export interface BackupChat {
  id: number;
  identifier: string;
  display_name: string;
  service: string;
  message_count: number;
  last_date: string | null;
  preview: string;
}

export interface BackupMessage {
  id: number;
  text: string;
  is_from_me: boolean;
  date: string | null;
  service: string;
  sender: string;
}

export interface BackupNote {
  id: number;
  title: string;
  body: string;
  folder: string;
  created_at: string | null;
  modified_at: string | null;
}

export interface BackupCall {
  id: number;
  address: string;
  date: string | null;
  duration_s: number;
  direction: string;
  answered: boolean;
  outgoing: boolean;
  service: string;
}

export type BackupExportKind =
  | "all"
  | "contacts_vcf"
  | "contacts_csv"
  | "messages_html"
  | "messages_csv"
  | "notes_html"
  | "notes_txt"
  | "calls_csv";

export interface BackupExportResult {
  ok: boolean;
  folder: string;
  files: string[];
  counts: Record<string, number>;
}

export interface BackupEncryptionStatus {
  encrypted: boolean;
  ok: boolean;
  error?: string;
}

export interface FileSharingApp {
  bundle_id: string;
  name: string;
  version: string;
  file_sharing: boolean;
}

export interface AppFileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size_bytes: number;
  modified_at: string | null;
}

export interface AppFileListResult {
  bundle_id: string;
  path: string;
  entries: AppFileEntry[];
}

export interface AppFileDownloadResult {
  ok: boolean;
  saved_path: string;
  folder: string;
  files_count: number;
  total_bytes: number;
  size_mb: number;
}

export class BackupApiError extends Error {
  code?: "password_required" | "wrong_password";
  status: number;

  constructor(message: string, status: number, code?: "password_required" | "wrong_password") {
    super(message);
    this.name = "BackupApiError";
    this.status = status;
    this.code = code;
  }
}

async function parseBackupResponse<T>(res: Response, fallbackMsg: string): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  let msg = fallbackMsg;
  let code: "password_required" | "wrong_password" | undefined;
  try {
    const body = (await res.json()) as {
      detail?: string | { code?: string; message?: string };
    };
    if (typeof body.detail === "string") {
      msg = body.detail;
    } else if (body.detail && typeof body.detail === "object") {
      if (body.detail.message) msg = body.detail.message;
      if (body.detail.code === "password_required" || body.detail.code === "wrong_password") {
        code = body.detail.code;
      }
    }
  } catch {
    // Zostaw fallback
  }
  throw new BackupApiError(msg, res.status, code);
}

export async function fetchLocalBackups(): Promise<LocalBackupItem[]> {
  const res = await fetch(`${API_BASE}/api/backups`);
  if (!res.ok) throw new Error("Nie udało się pobrać listy lokalnych kopii");
  const data = (await res.json()) as { backups: LocalBackupItem[] };
  return data.backups;
}

export async function fetchBackupSummary(
  backupId: string,
  password?: string
): Promise<BackupSummary> {
  const res = await fetch(`${API_BASE}/api/backups/${encodeURIComponent(backupId)}/summary`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: password || null }),
  });
  return parseBackupResponse<BackupSummary>(res, "Nie udało się otworzyć kopii zapasowej");
}

export async function fetchBackupContacts(
  backupId: string,
  password?: string,
  query = ""
): Promise<BackupContact[]> {
  const res = await fetch(`${API_BASE}/api/backups/${encodeURIComponent(backupId)}/contacts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: password || null, query }),
  });
  const data = await parseBackupResponse<{ contacts: BackupContact[] }>(
    res,
    "Nie udało się wczytać kontaktów"
  );
  return data.contacts;
}

export async function fetchBackupChats(
  backupId: string,
  password?: string
): Promise<BackupChat[]> {
  const res = await fetch(`${API_BASE}/api/backups/${encodeURIComponent(backupId)}/chats`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: password || null }),
  });
  const data = await parseBackupResponse<{ chats: BackupChat[] }>(
    res,
    "Nie udało się wczytać listy czatów"
  );
  return data.chats;
}

export async function fetchBackupChatMessages(
  backupId: string,
  chatId: number,
  password?: string,
  limit = 400
): Promise<BackupMessage[]> {
  const res = await fetch(
    `${API_BASE}/api/backups/${encodeURIComponent(backupId)}/chats/${chatId}/messages`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: password || null, limit }),
    }
  );
  const data = await parseBackupResponse<{ messages: BackupMessage[] }>(
    res,
    "Nie udało się wczytać wiadomości"
  );
  return data.messages;
}

export async function fetchBackupNotes(
  backupId: string,
  password?: string
): Promise<BackupNote[]> {
  const res = await fetch(`${API_BASE}/api/backups/${encodeURIComponent(backupId)}/notes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: password || null }),
  });
  const data = await parseBackupResponse<{ notes: BackupNote[] }>(
    res,
    "Nie udało się wczytać notatek"
  );
  return data.notes;
}

export async function fetchBackupCalls(
  backupId: string,
  password?: string,
  limit = 500
): Promise<BackupCall[]> {
  const res = await fetch(`${API_BASE}/api/backups/${encodeURIComponent(backupId)}/calls`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: password || null, limit }),
  });
  const data = await parseBackupResponse<{ calls: BackupCall[] }>(
    res,
    "Nie udało się wczytać historii połączeń"
  );
  return data.calls;
}

export async function exportBackupData(
  backupId: string,
  kind: BackupExportKind,
  password?: string,
  chatId?: number | null
): Promise<BackupExportResult> {
  const res = await fetch(`${API_BASE}/api/backups/${encodeURIComponent(backupId)}/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      kind,
      password: password || null,
      chat_id: chatId ?? null,
    }),
  });
  return parseBackupResponse<BackupExportResult>(res, "Błąd podczas eksportu danych z kopii");
}

export async function fetchBackupEncryption(deviceId: string): Promise<BackupEncryptionStatus> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/backup/encryption`
  );
  if (!res.ok) throw new Error("Nie udało się sprawdzić statusu szyfrowania kopii");
  return (await res.json()) as BackupEncryptionStatus;
}

export async function configureBackupEncryption(
  deviceId: string,
  action: "on" | "off" | "change",
  password: string,
  newPassword?: string
): Promise<{ ok: boolean; message: string; encrypted: boolean }> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/backup/encryption`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        password,
        new_password: newPassword || null,
      }),
    }
  );
  if (!res.ok) {
    let msg = "Nie udało się zmienić ustawień szyfrowania";
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) msg = err.detail;
    } catch {}
    throw new Error(msg);
  }
  return (await res.json()) as { ok: boolean; message: string; encrypted: boolean };
}

export async function startBackupRestore(
  deviceId: string,
  payload: {
    backup_id: string;
    password?: string;
    reboot?: boolean;
    restore_settings?: boolean;
    restore_system?: boolean;
    skip_apps?: boolean;
  }
): Promise<RestoreServiceState> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/backup/restore/start`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    let msg = "Nie udało się rozpocząć przywracania kopii";
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) msg = err.detail;
    } catch {}
    throw new Error(msg);
  }
  const data = (await res.json()) as { restore: RestoreServiceState };
  return data.restore;
}

export async function cancelBackupRestore(deviceId: string): Promise<RestoreServiceState> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/backup/restore/cancel`,
    { method: "POST" }
  );
  const data = (await res.json()) as { restore: RestoreServiceState };
  return data.restore;
}

export async function fetchFileSharingApps(
  deviceId: string,
  includeAll = false
): Promise<FileSharingApp[]> {
  const qs = includeAll ? "?include_all=true" : "";
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/app-files/apps${qs}`
  );
  if (!res.ok) throw new Error("Nie udało się pobrać listy aplikacji");
  const data = (await res.json()) as { apps: FileSharingApp[] };
  return data.apps;
}

export async function fetchAppFilesDir(
  deviceId: string,
  bundleId: string,
  path = "/Documents"
): Promise<AppFileListResult> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/app-files/${encodeURIComponent(bundleId)}/list?path=${encodeURIComponent(path)}`
  );
  if (!res.ok) {
    let msg = "Nie można otworzyć katalogu aplikacji";
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) msg = err.detail;
    } catch {}
    throw new Error(msg);
  }
  return (await res.json()) as AppFileListResult;
}

export async function downloadAppFileItem(
  deviceId: string,
  bundleId: string,
  remotePath: string,
  appName?: string
): Promise<AppFileDownloadResult> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/app-files/${encodeURIComponent(bundleId)}/download`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ remote_path: remotePath, app_name: appName || null }),
    }
  );
  if (!res.ok) {
    let msg = "Nie udało się pobrać pliku z aplikacji";
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) msg = err.detail;
    } catch {}
    throw new Error(msg);
  }
  return (await res.json()) as AppFileDownloadResult;
}

export async function openAppFilesRoot(deviceId: string): Promise<void> {
  await fetch(`${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/app-files/open`, {
    method: "POST",
  });
}

// ===========================================================================
// FAZA 3A: Nagrywanie ekranu MP4, Szybkie akcje iOS, Wysyłanie plików na iPhone
// ===========================================================================

export interface QuickActionItem {
  id: string;
  label: string;
  category: "settings" | "app";
}

export interface AppFileUploadResult {
  ok: boolean;
  bundle_id: string;
  remote_path: string;
  filename: string;
  total_bytes: number;
  size_mb: number;
}

export async function startScreenRecording(deviceId: string): Promise<RecordingServiceState> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/recording/start`,
    { method: "POST" }
  );
  if (!res.ok) {
    let msg = "Nie udało się rozpocząć nagrywania ekranu";
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) msg = err.detail;
    } catch {}
    throw new Error(msg);
  }
  const data = (await res.json()) as { recording: RecordingServiceState };
  return data.recording;
}

export async function stopScreenRecording(deviceId: string): Promise<RecordingServiceState> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/recording/stop`,
    { method: "POST" }
  );
  if (!res.ok) throw new Error("Nie udało się zatrzymać nagrywania ekranu");
  const data = (await res.json()) as { recording: RecordingServiceState };
  return data.recording;
}

export async function openRecordingsFolder(deviceId: string): Promise<void> {
  await fetch(`${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/recording/open`, {
    method: "POST",
  });
}

export async function fetchQuickActions(deviceId: string): Promise<QuickActionItem[]> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/quick-actions`
  );
  if (!res.ok) throw new Error("Nie udało się pobrać listy szybkich akcji");
  const data = (await res.json()) as { actions: QuickActionItem[] };
  return data.actions;
}

export async function runQuickAction(
  deviceId: string,
  actionId: string
): Promise<{ ok: boolean; action_id: string; label: string }> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/quick-actions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action_id: actionId }),
    }
  );
  if (!res.ok) {
    let msg = "Nie udało się wykonać szybkiej akcji";
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) msg = err.detail;
    } catch {}
    throw new Error(msg);
  }
  return (await res.json()) as { ok: boolean; action_id: string; label: string };
}

export async function uploadAppFileItem(
  deviceId: string,
  bundleId: string,
  file: File,
  remoteDir = "/Documents"
): Promise<AppFileUploadResult> {
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("remote_dir", remoteDir);

  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/app-files/${encodeURIComponent(bundleId)}/upload`,
    {
      method: "POST",
      body: form,
    }
  );
  if (!res.ok) {
    let msg = "Nie udało się wysłać pliku na iPhone";
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) msg = err.detail;
    } catch {}
    throw new Error(msg);
  }
  return (await res.json()) as AppFileUploadResult;
}

// ===========================================================================
// FAZA 3B: Obsługa Androida (scrcpy + szybki eksport /DCIM, /Download, komunikatory)
// ===========================================================================

export interface ScrcpyStartOptions {
  max_size?: number;
  max_fps?: number;
  bit_rate_mbps?: number;
  stay_awake?: boolean;
  turn_screen_off?: boolean;
  no_audio?: boolean;
}

export async function startScrcpy(
  deviceId: string,
  options?: ScrcpyStartOptions
): Promise<ScrcpyServiceState> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/android/scrcpy/start`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options ?? {}),
    }
  );
  if (!res.ok) {
    let msg = "Nie udało się uruchomić okna scrcpy";
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) msg = err.detail;
    } catch {}
    throw new Error(msg);
  }
  const data = (await res.json()) as { scrcpy: ScrcpyServiceState };
  return data.scrcpy;
}

export async function stopScrcpy(deviceId: string): Promise<ScrcpyServiceState> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/android/scrcpy/stop`,
    { method: "POST" }
  );
  if (!res.ok) throw new Error("Nie udało się zatrzymać okna scrcpy");
  const data = (await res.json()) as { scrcpy: ScrcpyServiceState };
  return data.scrcpy;
}

export async function startAndroidExport(
  deviceId: string,
  scope: AndroidExportScope = "dcim",
  skipExisting = true,
  organizeByDate = true
): Promise<AndroidExportServiceState> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/android/export/start`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scope,
        skip_existing: skipExisting,
        organize_by_date: organizeByDate,
      }),
    }
  );
  if (!res.ok) {
    let msg = "Nie udało się rozpocząć eksportu z Androida";
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) msg = err.detail;
    } catch {}
    throw new Error(msg);
  }
  const data = (await res.json()) as { android_export: AndroidExportServiceState };
  return data.android_export;
}

export async function cancelAndroidExport(
  deviceId: string
): Promise<AndroidExportServiceState> {
  const res = await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/android/export/cancel`,
    { method: "POST" }
  );
  const data = (await res.json()) as { android_export: AndroidExportServiceState };
  return data.android_export;
}

export async function openAndroidExportFolder(deviceId: string): Promise<void> {
  await fetch(
    `${API_BASE}/api/devices/${encodeURIComponent(deviceId)}/android/export/open`,
    { method: "POST" }
  );
}
