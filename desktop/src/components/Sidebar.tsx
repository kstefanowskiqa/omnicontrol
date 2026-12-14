import { Battery, Cable, Smartphone } from "lucide-react";
import type { DeviceInfo } from "../lib/api";

interface SidebarProps {
  devices: DeviceInfo[];
  selectedId: string | null;
  engineOnline: boolean;
  onSelect: (id: string) => void;
}

const STATE_LABEL: Record<DeviceInfo["state"], string> = {
  ready: "Połączono",
  needs_agent: "Oczekuje na WDA",
  locked: "Zablokowany",
  untrusted: "Wymaga zaufania",
};

export function Sidebar({ devices, selectedId, engineOnline, onSelect }: SidebarProps) {
  const selected = devices.find((d) => d.id === selectedId);
  const tunnelLabel =
    selected?.state === "ready"
      ? selected.tunnel_backend === "iproxy"
        ? "USB · iproxy"
        : "USB · Python"
      : "USB Direct";

  return (
    <aside className="ui-scaled flex h-full w-60 shrink-0 flex-col border-r border-white/[0.08] bg-[#1c1c1e]">
      <div className="px-4 pb-2 pt-4">
        <p className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
          Urządzenia
        </p>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto px-2">
        {devices.length === 0 ? (
          <div className="px-2.5 py-3 text-xs leading-relaxed text-zinc-500">
            Brak podpiętych telefonów. Podłącz kabel USB.
          </div>
        ) : (
          devices.map((dev) => {
            const active = dev.id === selectedId;
            return (
              <button
                key={dev.id}
                onClick={() => onSelect(dev.id)}
                className={`group flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
                  active
                    ? "bg-[#0a84ff]/20 text-white"
                    : "text-zinc-300 hover:bg-white/[0.05]"
                }`}
              >
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${
                    active ? "bg-[#0a84ff] text-white" : "bg-white/[0.06] text-zinc-400"
                  }`}
                >
                  <Smartphone className="h-4 w-4" strokeWidth={1.6} />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium leading-tight">
                    {dev.name}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-400">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        dev.state === "ready" ? "bg-emerald-400" : "bg-amber-400"
                      }`}
                    />
                    <span className="truncate">{STATE_LABEL[dev.state]}</span>
                  </div>
                </div>

                {dev.battery !== null && (
                  <div className="flex items-center gap-1 text-[11px] tabular-nums text-zinc-400">
                    <Battery className="h-3.5 w-3.5" strokeWidth={1.6} />
                    {dev.battery}%
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between border-t border-white/[0.08] px-4 py-3 text-[11px] text-zinc-500">
        <span className="flex items-center gap-1.5">
          <Cable className="h-3.5 w-3.5" strokeWidth={1.6} />
          {tunnelLabel}
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              engineOnline ? "bg-emerald-400" : "bg-zinc-600"
            }`}
          />
          {engineOnline ? "Silnik aktywny" : "Brak silnika"}
        </span>
      </div>
    </aside>
  );
}