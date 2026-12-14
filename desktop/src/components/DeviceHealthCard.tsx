import {
  AlertTriangle,
  Battery,
  BatteryCharging,
  CheckCircle2,
  HardDrive,
  HeartPulse,
  Loader2,
  Monitor,
  Plug,
  RefreshCw,
  Thermometer,
} from "lucide-react";
import type { DeviceHealthInfo, HealthCompletedStep } from "../lib/api";

export interface HealthLiveState {
  active: boolean;
  deep: boolean;
  label: string;
  elapsedS: number;
  completedSteps: HealthCompletedStep[];
}

interface DeviceHealthCardProps {
  health: DeviceHealthInfo | null;
  live: HealthLiveState | null;
  loading: boolean;
  platform?: "ios" | "android";
  onRefresh: () => void;
}

function fmtGb(val: number | null | undefined): string {
  if (val === null || val === undefined) return "—";
  return `${val.toFixed(1)} GB`;
}

export function DeviceHealthCard({
  health,
  live,
  loading,
  platform = "ios",
  onRefresh,
}: DeviceHealthCardProps) {
  const isAndroid = platform === "android";
  const storage = health?.storage;
  const battery = health?.battery;
  const pcBackups = health?.pc_disks.backups;
  const pcPhotos = health?.pc_disks.photos;
  const differentDrives =
    pcBackups?.drive && pcPhotos?.drive && pcBackups.drive !== pcPhotos.drive;

  const isScanning = Boolean(live?.active || loading);
  const freePhysGb = storage?.free_physical_gb ?? storage?.free_gb;
  const usedGb = storage?.used_gb ?? null;
  const totalGb = storage?.total_gb ?? null;
  const usedPct = storage?.used_pct ?? null;
  const freePhysPct =
    totalGb && freePhysGb !== null && freePhysGb !== undefined
      ? Math.max(0, Math.min(100, (freePhysGb / totalGb) * 100))
      : null;

  const healthColor =
    battery?.health_pct === null || battery?.health_pct === undefined
      ? "text-zinc-200"
      : battery.health_pct >= 85
        ? "text-emerald-300"
        : battery.health_pct >= 75
          ? "text-amber-300"
          : "text-red-300";

  const levelPct = battery?.level_pct ?? null;
  const levelBarColor =
    levelPct === null
      ? "bg-zinc-600"
      : levelPct >= 50
        ? "bg-emerald-400"
        : levelPct >= 20
          ? "bg-amber-400"
          : "bg-red-400";

  const storageBarColor = storage?.low_storage_warning
    ? "bg-amber-400"
    : isAndroid && (usedPct ?? 0) >= 85
      ? "bg-[#0a84ff]"
      : "bg-emerald-400";

  const powerStatus = battery?.is_charging
    ? `Ładowanie${battery.adapter_watts ? ` (${battery.adapter_watts} W)` : ""}`
    : battery?.fully_charged && battery?.external_connected
      ? `Naładowana · USB${battery.adapter_watts ? ` (${battery.adapter_watts} W)` : ""}`
      : battery?.external_connected
        ? "Podłączona do zasilania"
        : "Praca na baterii";

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#1e1e21] p-4 shadow-lg">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12.5px] font-semibold text-zinc-100">
            {isAndroid ? "Diagnostyka Androida i dysku PC" : "Diagnostyka iPhone’a i dysku PC"}
          </span>
          {isScanning && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0a84ff]/15 px-2 py-0.5 text-[10.5px] font-medium text-[#66b3ff]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#0a84ff]" />
              LIVE · {(live?.elapsedS ?? 0).toFixed(2)} s
            </span>
          )}
          {health?.storage.low_storage_warning && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-300">
              <AlertTriangle className="h-3 w-3" />
              {isAndroid ? "Mało pamięci w telefonie" : "Mało wolnych bloków NAND"}
            </span>
          )}
          {health?.backup_space_warning && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-300">
              <AlertTriangle className="h-3 w-3" />
              Mało miejsca na PC
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isScanning}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300 transition hover:bg-white/[0.09] disabled:opacity-45"
          title="Odśwież diagnostykę po USB"
        >
          <RefreshCw className={`h-3 w-3 ${isScanning ? "animate-spin" : ""}`} />
          Odśwież
        </button>
      </div>

      {/* Pasek LIVE pokazujący pobierane etapy i ich czasy */}
      {live && (live.active || live.completedSteps.length > 0) && (
        <div className="mb-3 rounded-xl border border-white/[0.06] bg-black/30 px-3 py-2 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {live.active ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#0a84ff]" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              )}
              <span className={live.active ? "text-zinc-200" : "text-zinc-400"}>
                {live.label}
              </span>
            </div>
            <span className="shrink-0 tabular-nums text-[10.5px] text-zinc-500">
              Czas: {live.elapsedS.toFixed(2)} s
            </span>
          </div>

          {live.completedSteps.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {live.completedSteps.map((st) => (
                <span
                  key={st.id}
                  className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-zinc-400"
                >
                  <span className="h-1 w-1 rounded-full bg-emerald-400" />
                  {st.label}
                  <span className="tabular-nums text-zinc-500">{st.duration_s}s</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {health && !health.available && health.error ? (
        <div className="rounded-xl border border-white/[0.07] bg-black/25 px-3 py-2.5 text-[11.5px] text-zinc-400">
          {health.error}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {/* 1. Pamięć telefonu */}
          {isAndroid ? (
            <div className="rounded-xl border border-white/[0.07] bg-black/25 p-3">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span className="flex items-center gap-1.5">
                  <HardDrive className="h-3.5 w-3.5 text-zinc-400" />
                  Pamięć wewnętrzna (/data)
                </span>
                <span className="tabular-nums font-medium text-zinc-200">
                  {totalGb ? `${totalGb.toFixed(1)} GB` : "—"}
                  {usedPct !== null ? ` · ${usedPct.toFixed(0)}%` : ""}
                </span>
              </div>

              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  style={{ width: `${Math.min(100, Math.max(0, usedPct ?? 0))}%` }}
                  className={`h-full rounded-full transition-all ${storageBarColor}`}
                />
              </div>

              <div className="mt-2 flex items-center justify-between text-[11px]">
                <span className="tabular-nums text-zinc-300">
                  Zajęte: <strong className="text-zinc-100">{fmtGb(usedGb)}</strong>
                </span>
                <span
                  className={`tabular-nums ${
                    storage?.low_storage_warning ? "font-medium text-amber-300" : "text-zinc-300"
                  }`}
                >
                  Wolne: <strong className="text-zinc-100">{fmtGb(freePhysGb)}</strong>
                </span>
              </div>
              <div className="mt-1 text-[10px] text-zinc-500">
                Bezpośredni odczyt partycji danych przez ADB (`df -k /data`).
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.07] bg-black/25 p-3">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span className="flex items-center gap-1.5">
                  <HardDrive className="h-3.5 w-3.5 text-zinc-400" />
                  Pamięć fizyczna (NAND)
                </span>
                <span className="tabular-nums font-medium text-zinc-200">
                  {totalGb ? `${totalGb.toFixed(0)} GB` : "—"}
                </span>
              </div>

              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <span
                  className={`text-[19px] font-semibold tabular-nums ${
                    storage?.low_storage_warning ? "text-amber-300" : "text-zinc-100"
                  }`}
                >
                  {fmtGb(freePhysGb)}
                </span>
                <span className="text-[10.5px] text-zinc-400">wolne bloki APFS</span>
              </div>

              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  style={{ width: `${freePhysPct !== null ? Math.max(3, freePhysPct) : 0}%` }}
                  className={`h-full rounded-full transition-all ${storageBarColor}`}
                />
              </div>

              <div className="mt-1.5 text-[10px] leading-snug text-zinc-500">
                Twardy odczyt USB (bez pamięci podręcznej). W Ustawieniach iOS widać więcej wolnego miejsca po doliczeniu cache do zwolnienia.
              </div>
            </div>
          )}

          {/* 2. Poziom naładowania baterii */}
          <div className="rounded-xl border border-white/[0.07] bg-black/25 p-3">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span className="flex items-center gap-1.5">
                {battery?.is_charging ? (
                  <BatteryCharging className="h-3.5 w-3.5 text-emerald-400" />
                ) : battery?.external_connected ? (
                  <Plug className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Battery className="h-3.5 w-3.5 text-zinc-400" />
                )}
                Poziom naładowania
              </span>
              {battery?.temperature_c !== null && battery?.temperature_c !== undefined && (
                <span className="inline-flex items-center gap-0.5 tabular-nums text-zinc-400">
                  <Thermometer className="h-3 w-3" />
                  {battery.temperature_c.toFixed(1)}°C
                </span>
              )}
            </div>

            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="text-[19px] font-semibold tabular-nums text-zinc-100">
                {levelPct !== null ? `${levelPct}%` : "—"}
              </span>
              <span className="truncate text-[11px] text-zinc-300">{powerStatus}</span>
            </div>

            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                style={{ width: `${Math.min(100, Math.max(0, levelPct ?? 0))}%` }}
                className={`h-full rounded-full transition-all ${levelBarColor}`}
              />
            </div>
          </div>

          {/* 3. Kondycja baterii */}
          <div className="rounded-xl border border-white/[0.07] bg-black/25 p-3">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span className="flex items-center gap-1.5">
                <HeartPulse className="h-3.5 w-3.5 text-zinc-400" />
                Kondycja baterii
              </span>
              <span className="tabular-nums text-zinc-300">
                Cykle:{" "}
                <strong className="text-zinc-100">
                  {battery?.cycle_count !== null && battery?.cycle_count !== undefined
                    ? battery.cycle_count
                    : "—"}
                </strong>
              </span>
            </div>

            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className={`text-[19px] font-semibold tabular-nums ${healthColor}`}>
                {battery?.health_pct !== null && battery?.health_pct !== undefined
                  ? `${Math.round(battery.health_pct)}%`
                  : "—"}
              </span>
              <span className="text-[10.5px] tabular-nums text-zinc-400">
                {battery?.health_pct !== null && battery?.health_pct !== undefined
                  ? `(dokł. ${battery.health_pct.toFixed(1)}%)`
                  : ""}
              </span>
            </div>

            <div className="mt-1 text-[10.5px] tabular-nums text-zinc-500">
              {battery?.nominal_capacity_mah && battery?.design_capacity_mah
                ? `Pojemność: ${battery.nominal_capacity_mah} / ${battery.design_capacity_mah} mAh`
                : isAndroid
                  ? "Standardowy ADB nie udostępnia cykli i mAh"
                  : "Pojemność ogniwa nieodczytana"}
            </div>
          </div>

          {/* 4. Dysk docelowy na PC */}
          <div className="rounded-xl border border-white/[0.07] bg-black/25 p-3">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span className="flex items-center gap-1.5">
                <Monitor className="h-3.5 w-3.5 text-zinc-400" />
                Dysk PC (kopie / zdjęcia)
              </span>
              <span className="font-mono text-[10.5px] text-zinc-300">
                {pcBackups?.drive || "—"}
              </span>
            </div>

            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span
                className={`text-[19px] font-semibold tabular-nums ${
                  health?.backup_space_warning ? "text-amber-300" : "text-zinc-100"
                }`}
              >
                {fmtGb(pcBackups?.free_gb)}
              </span>
              <span className="text-[10.5px] text-zinc-400">wolnego</span>
            </div>

            <div className="mt-1 text-[10.5px] text-zinc-500">
              {health?.backup_space_warning ? (
                <span className="text-amber-300/90">
                  Mało miejsca na pełny zrzut — rozważ inny folder w Ustawieniach
                </span>
              ) : differentDrives ? (
                <span>
                  Dysk zdjęć ({pcPhotos?.drive}): {fmtGb(pcPhotos?.free_gb)} wolne
                </span>
              ) : (
                <span>
                  Dysk gotowy na zdjęcia i kopię ({fmtGb(pcBackups?.total_gb)} łącznie)
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
