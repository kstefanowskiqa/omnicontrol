import { useState } from "react";
import {
  AlertTriangle,
  Archive,
  Cable,
  CheckCircle2,
  ChevronRight,
  Files,
  HardDriveDownload,
  HelpCircle,
  Image as ImageIcon,
  Keyboard,
  LifeBuoy,
  Loader2,
  Lock,
  MonitorSmartphone,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Usb,
} from "lucide-react";
import type {
  DeviceHealthInfo,
  DeviceInfo,
  DeviceServicesState,
  PreflightStatus,
} from "../lib/api";
import { DeviceHealthCard, type HealthLiveState } from "./DeviceHealthCard";

interface RescueStateProps {
  device: DeviceInfo | null;
  services: DeviceServicesState | null;
  preflight: PreflightStatus | null;
  health: DeviceHealthInfo | null;
  healthLive: HealthLiveState | null;
  healthLoading: boolean;
  exitingRecovery: boolean;
  engineOnline: boolean;
  connecting: boolean;
  startingWda: boolean;
  onStartTunneld: () => void;
  onStartWda: () => void;
  onRetry: () => void;
  onRefreshDevices: () => void;
  onRefreshPreflight: () => void;
  onRefreshHealth: () => void;
  onExitRecovery: () => void;
  onOpenPhotos: () => void;
  onOpenBackup: () => void;
  onOpenExplorer: () => void;
  onOpenAppFiles: () => void;
}

type ScreenCondition = "working" | "no_touch" | "black";

function parseIosMajor(osVersion: string): number {
  const m = osVersion.match(/(\d+)/);
  return m ? Number(m[1]) : 17;
}

function PreflightBanner({
  preflight,
  onRecheck,
}: {
  preflight: PreflightStatus;
  onRecheck: () => void;
}) {
  if (preflight.apple_drivers_ready) return null;

  return (
    <div className="w-full rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-left">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300">
          <AlertTriangle className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold text-amber-200">
            Brak działających sterowników USB Apple (Apple Mobile Device Service)
          </div>
          <p className="mt-1 text-[12px] leading-relaxed text-amber-100/80">
            System Windows nie może wykrywać iPhone’ów po USB bez usługi Apple. Otwórz{" "}
            <strong className="text-white">Microsoft Store</strong>, zainstaluj bezpłatną aplikację{" "}
            <strong className="text-white">Urządzenia Apple</strong> (lub iTunes dla Windows), a następnie kliknij sprawdzenie poniżej.
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRecheck}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400/20 px-3 py-1.5 text-[11.5px] font-medium text-amber-100 transition hover:bg-amber-400/30"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sprawdź sterowniki ponownie
            </button>
            <span className="text-[11px] text-amber-200/70">
              Stan usługi: {preflight.amds.state}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function RecoveryModeCard({
  preflight,
  exiting,
  onExit,
  onRecheck,
}: {
  preflight: PreflightStatus;
  exiting: boolean;
  onExit: () => void;
  onRecheck: () => void;
}) {
  const rec = preflight.recovery;
  if (!rec?.in_recovery) return null;

  return (
    <div className="w-full rounded-2xl border border-[#0a84ff]/35 bg-[#0a84ff]/10 p-4 text-left shadow-xl">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0a84ff]/20 text-[#66b3ff]">
          <RotateCcw className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-semibold text-white">
              Wykryto iPhone w trybie awaryjnym (Recovery Mode)
            </h3>
            {rec.mode && (
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] font-medium text-zinc-200">
                {rec.mode}
              </span>
            )}
          </div>
          <p className="mt-1 text-[12px] leading-relaxed text-zinc-300">
            Telefon utknął na ekranie z symbolem kabla (często po przerwanej aktualizacji iOS). Możesz wysłać polecenie bezpiecznego wyjścia z trybu Recovery bez kasowania danych.
          </p>
          {(rec.product || rec.ecid) && (
            <div className="mt-2 font-mono text-[11px] text-zinc-400">
              {rec.product ? `Model: ${rec.product}` : ""}
              {rec.product && rec.ecid ? " · " : ""}
              {rec.ecid ? `ECID: ${rec.ecid}` : ""}
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={exiting}
              onClick={onExit}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0a84ff] px-3.5 py-2 text-[12px] font-medium text-white transition hover:bg-[#1b8fff] disabled:opacity-50"
            >
              {exiting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              {exiting ? "Wysyłanie restartu..." : "Wyjdź z trybu Recovery (Restart)"}
            </button>
            <button
              type="button"
              onClick={onRecheck}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.06] px-3 py-2 text-[12px] text-zinc-200 transition hover:bg-white/[0.12]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Odśwież status
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function RecoveryWizard({
  device,
  onRefresh,
  onRetry,
  connecting,
  compactHeader = false,
}: {
  device: DeviceInfo;
  onRefresh: () => void;
  onRetry: () => void;
  connecting: boolean;
  compactHeader?: boolean;
}) {
  const [previouslyTrusted, setPreviouslyTrusted] = useState<boolean | null>(null);
  const [screenState, setScreenState] = useState<ScreenCondition>("no_touch");

  const isLocked = device.state === "locked";
  const isUntrusted = device.state === "untrusted";

  return (
    <div className="w-full space-y-4 text-left">
      {!compactHeader && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/25 bg-amber-500/[0.08] p-4">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
            {isLocked ? (
              <Lock className="h-4 w-4" />
            ) : (
              <ShieldAlert className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold text-zinc-100">
                {isLocked
                  ? "iPhone jest zablokowany — odblokuj, aby odzyskać dane"
                  : isUntrusted
                    ? "Wymagane zatwierdzenie tego komputera na iPhone’ie"
                    : "Asystent ratowania danych przy uszkodzonym ekranie"}
              </h2>
              <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[11px] text-zinc-300">
                {device.name} · {device.os_version}
              </span>
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-zinc-300/90">
              Do zgrania zdjęć i kopii zapasowej <strong className="text-zinc-100">nie potrzebujesz WebDriverAgent ani Sideloadly</strong>. System iOS wymaga jednak odblokowania telefonu i zatwierdzenia połączenia USB. Wybierz poniżej stan ekranu, a pokażemy domową procedurę krok po kroku.
            </p>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-white/[0.08] bg-[#222225]/80 p-4">
        <div className="text-[12px] font-medium text-zinc-200">
          1. Czy ten iPhone był już wcześniej podłączany i zatwierdzany na tym komputerze?
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setPreviouslyTrusted(true)}
            className={`rounded-xl border px-3 py-2 text-left text-[12px] transition ${
              previouslyTrusted === true
                ? "border-emerald-500/60 bg-emerald-500/15 text-white"
                : "border-white/[0.08] bg-black/25 text-zinc-300 hover:bg-white/[0.05]"
            }`}
          >
            <div className="font-medium">Tak, był już parowany</div>
            <div className="mt-0.5 text-[11px] text-zinc-400">
              Najłatwiejszy scenariusz — często wystarczy Face ID
            </div>
          </button>
          <button
            type="button"
            onClick={() => setPreviouslyTrusted(false)}
            className={`rounded-xl border px-3 py-2 text-left text-[12px] transition ${
              previouslyTrusted === false
                ? "border-[#0a84ff] bg-[#0a84ff]/15 text-white"
                : "border-white/[0.08] bg-black/25 text-zinc-300 hover:bg-white/[0.05]"
            }`}
          >
            <div className="font-medium">Nie / nie pamiętam</div>
            <div className="mt-0.5 text-[11px] text-zinc-400">
              Trzeba będzie zatwierdzić przycisk „Zaufaj”
            </div>
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-white/[0.08] bg-[#222225]/80 p-4">
        <div className="text-[12px] font-medium text-zinc-200">
          2. W jakim stanie jest ekran iPhone’a?
        </div>
        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(
            [
              {
                id: "working",
                title: "Obraz i dotyk działają",
                desc: "Mogę wpisać kod palcem",
              },
              {
                id: "no_touch",
                title: "Widać obraz, dotyk martwy",
                desc: "Najczęstszy przypadek po upadku",
              },
              {
                id: "black",
                title: "Czarny ekran, telefon żyje",
                desc: "Wibruje, ładuje się, brak obrazu",
              },
            ] as { id: ScreenCondition; title: string; desc: string }[]
          ).map((opt) => {
            const active = screenState === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScreenState(opt.id)}
                className={`rounded-xl border px-3 py-2.5 text-left transition ${
                  active
                    ? "border-[#0a84ff] bg-[#0a84ff]/15 text-white"
                    : "border-white/[0.08] bg-black/25 text-zinc-300 hover:bg-white/[0.05]"
                }`}
              >
                <div className="text-[12px] font-medium">{opt.title}</div>
                <div className="mt-0.5 text-[10.5px] text-zinc-400">{opt.desc}</div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-2xl border border-white/[0.1] bg-[#1e1e21] p-4">
        <div className="mb-2.5 flex items-center gap-2 text-[13px] font-semibold text-zinc-100">
          <Keyboard className="h-4 w-4 text-[#0a84ff]" />
          Instrukcja krok po kroku
        </div>

        {previouslyTrusted === true && screenState !== "working" ? (
          <ol className="list-decimal space-y-2 pl-5 text-[12px] leading-relaxed text-zinc-300">
            <li>
              <strong className="text-zinc-100">Spróbuj odblokować przez Face ID:</strong> naciśnij boczny przycisk zasilania (ekran może pozostać czarny) i spójrz na górną część telefonu — jeśli Face ID zadziała, blokada USB zostanie zdjęta bez dotykania ekranu.
            </li>
            <li>
              Jeśli telefon był niedawno restartowany i wymaga kodu PIN, użyj <strong className="text-zinc-100">klawiatury USB</strong> przez przejściówkę Lightning/USB-C → USB: naciśnij dwukrotnie Spację, wpisz kod PIN i naciśnij Enter.
            </li>
            <li>
              Przepnij kabel z powrotem do komputera i kliknij poniżej <strong className="text-zinc-100">Sprawdź ponownie</strong> — OmniControl od razu odblokuje zgranie zdjęć i kopii zapasowej.
            </li>
          </ol>
        ) : screenState === "working" ? (
          <ol className="list-decimal space-y-2 pl-5 text-[12px] leading-relaxed text-zinc-300">
            <li>Odblokuj iPhone kodem PIN lub Face ID, pozostawiając telefon podłączony kablem USB.</li>
            <li>
              Gdy pojawi się komunikat <strong className="text-zinc-100">„Czy ufać temu komputerowi?”</strong>, wybierz <strong className="text-zinc-100">Zaufaj</strong> i potwierdź kodem PIN.
            </li>
            <li>Kliknij poniżej <strong className="text-zinc-100">Sprawdź ponownie</strong> — pojawią się przyciski eksportu zdjęć i kopii zapasowej.</li>
          </ol>
        ) : screenState === "no_touch" ? (
          <div className="space-y-3 text-[12px] leading-relaxed text-zinc-300">
            <p className="text-zinc-400">
              Potrzebujesz zwykłej <strong className="text-zinc-200">klawiatury USB</strong> oraz prostej przejściówki (Lightning → USB-A / OTG lub USB-C → USB-A dla iPhone 15+).
            </p>
            <ol className="list-decimal space-y-2 pl-5">
              <li>
                <strong className="text-zinc-100">Odblokuj telefon klawiaturą:</strong> podepnij klawiaturę do iPhone’a, naciśnij 2× <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10.5px]">Spację</kbd>, wpisz swój kod PIN i zatwierdź <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10.5px]">Enter</kbd>.
              </li>
              <li>
                <strong className="text-zinc-100">Włącz VoiceOver (sterowanie klawiaturą po interfejsie):</strong> przytrzymaj boczny przycisk i powiedz do Siri <em className="text-zinc-100">„Włącz VoiceOver”</em> (albo naciśnij 3× boczny przycisk, jeśli masz skrót dostępności).
              </li>
              <li>
                <strong className="text-zinc-100">Zatwierdź ten komputer:</strong> użyj taniego huba USB (lub rozdzielacza), albo po włączeniu VoiceOver przepnij kabel do PC — na oknie „Zaufaj” poruszaj ramką VoiceOver strzałkami <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10.5px]">← / →</kbd> i zatwierdź przycisk skrótem <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10.5px]">Ctrl + Alt (Option) + Spacja</kbd>, a potem wpisz kod PIN.
              </li>
              <li>
                Po zatwierdzeniu podepnij iPhone bezpośrednio do PC i kliknij <strong className="text-zinc-100">Sprawdź ponownie</strong>.
              </li>
            </ol>
          </div>
        ) : (
          <div className="space-y-3 text-[12px] leading-relaxed text-zinc-300">
            <ol className="list-decimal space-y-2 pl-5">
              <li>
                <strong className="text-zinc-100">Włącz odczyt głosowy VoiceOver:</strong> przytrzymaj boczny przycisk zasilania i powiedz głośno <em className="text-zinc-100">„Hej Siri, włącz VoiceOver”</em> — telefon zacznie czytać na głos wszystko, co wyświetla się na niewidocznym ekranie.
              </li>
              <li>
                <strong className="text-zinc-100">iPhone 15 / 16 / 17 (USB-C):</strong> możesz podpiąć prosty hub USB-C z wyjściem <strong className="text-zinc-100">HDMI + USB</strong> do telewizora lub monitora, aby jednocześnie zobaczyć obraz i sterować klawiaturą.
              </li>
              <li>
                <strong className="text-zinc-100">Starsze iPhone’y (Lightning):</strong> podepnij klawiaturę USB przez przejściówkę Lightning → USB, odblokuj kodem PIN (słuchając komunikatów VoiceOver), a następnie zatwierdź komputer skrótem <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10.5px]">Ctrl + Alt + Spacja</kbd>.
              </li>
              <li>
                <strong className="text-zinc-100">Gdy VoiceOver i Siri nie reagują:</strong> system iOS blokuje dostęp do danych ze względów bezpieczeństwa (Secure Enclave) do czasu podania kodu. Jedyną bezpieczną opcją jest wtedy tymczasowe podpięcie sprawnego ekranu w serwisie (bez czyszczenia pamięci).
              </li>
            </ol>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.07] pt-3">
          <button
            type="button"
            disabled={connecting}
            onClick={() => {
              onRefresh();
              onRetry();
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0a84ff] px-3.5 py-2 text-[12px] font-medium text-white transition hover:bg-[#1b8fff] disabled:opacity-50"
          >
            {connecting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Sprawdź ponownie (USB)
          </button>
          <span className="text-[11px] text-zinc-500">
            OmniControl odświeża też stan połączenia automatycznie co 3 sekundy.
          </span>
        </div>
      </div>
    </div>
  );
}

export function RescueState({
  device,
  services,
  preflight,
  health,
  healthLive,
  healthLoading,
  exitingRecovery,
  engineOnline,
  connecting,
  startingWda,
  onStartTunneld,
  onStartWda,
  onRetry,
  onRefreshDevices,
  onRefreshPreflight,
  onRefreshHealth,
  onExitRecovery,
  onOpenPhotos,
  onOpenBackup,
  onOpenExplorer,
  onOpenAppFiles,
}: RescueStateProps) {
  const [showWizardDrawer, setShowWizardDrawer] = useState(false);

  if (!engineOnline) {
    return (
      <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#1e1e21] p-6 text-center shadow-2xl">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-red-500/15 text-red-400">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h2 className="text-[15px] font-semibold text-zinc-100">Silnik OmniControl nie odpowiada</h2>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-zinc-400">
          Upewnij się, że aplikacja została uruchomiona przez <code className="font-mono text-zinc-300">start.ps1</code>, albo sprawdź zakładkę <strong className="text-zinc-200">Silnik iOS i logi</strong> w Ustawieniach.
        </p>
        <button
          type="button"
          onClick={onRefreshDevices}
          className="mt-4 inline-flex items-center gap-2 rounded-lg bg-white/[0.08] px-4 py-2 text-[12px] font-medium text-zinc-100 transition hover:bg-white/[0.14]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Spróbuj ponownie
        </button>
      </div>
    );
  }

  if (!device) {
    return (
      <div className="w-full max-w-xl space-y-4">
        {preflight && (
          <PreflightBanner
            preflight={preflight}
            onRecheck={() => {
              onRefreshPreflight();
              onRefreshDevices();
            }}
          />
        )}

        {preflight && (
          <RecoveryModeCard
            preflight={preflight}
            exiting={exitingRecovery}
            onExit={onExitRecovery}
            onRecheck={() => {
              onRefreshPreflight();
              onRefreshDevices();
            }}
          />
        )}

        <div className="w-full rounded-2xl border border-white/[0.08] bg-[#1e1e21] p-7 text-center shadow-2xl">
          <div className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0a84ff]/15 text-[#0a84ff]">
            <Cable className="h-6 w-6" strokeWidth={1.7} />
          </div>
          <h2 className="text-[16px] font-semibold text-zinc-100">Podłącz iPhone lub Android kablem USB</h2>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-zinc-400">
            Wykrywanie działa automatycznie. Po podpięciu telefonu od razu zgrasz zdjęcia, utworzysz kopię zapasową, wyciągniesz pliki z aplikacji lub przejmiesz kontrolę nad ekranem.
          </p>

          <div className="mt-5 grid grid-cols-1 gap-2.5 text-left sm:grid-cols-2">
            <div className="rounded-xl border border-white/[0.07] bg-black/25 p-3">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-emerald-300">
                <ImageIcon className="h-3.5 w-3.5" />
                Ratowanie danych (bez WDA)
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                Eksport zdjęć (HEIC→JPG), pełna kopia zapasowa, Backup Explorer (Kontakty, SMS, Notatki) oraz pliki aplikacji.
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-black/25 p-3">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#54a8ff]">
                <MonitorSmartphone className="h-3.5 w-3.5" />
                Pełne sterowanie (WDA)
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                Podgląd ekranu iPhone’a na żywo, obsługa myszką, klawiaturą PC oraz przełącznik aplikacji.
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                onRefreshDevices();
                onRefreshPreflight();
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.06] px-4 py-2 text-[12px] font-medium text-zinc-200 transition hover:bg-white/[0.12]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Skanuj porty USB
            </button>

            <button
              type="button"
              onClick={onOpenExplorer}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/12 px-3.5 py-2 text-[12px] font-medium text-emerald-200 transition hover:bg-emerald-500/20"
            >
              <Archive className="h-3.5 w-3.5" />
              Otwórz Backup Explorer (offline)
            </button>

            <button
              type="button"
              onClick={onRefreshPreflight}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-black/25 px-3.5 py-2 text-[12px] text-zinc-400 transition hover:bg-white/[0.07] hover:text-zinc-200"
              title="Sprawdź czy telefon jest w trybie Recovery (ekran z kablem)"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Tryb Recovery
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (device.state === "locked" || device.state === "untrusted") {
    return (
      <div className="w-full max-w-2xl space-y-4">
        {preflight && (
          <PreflightBanner
            preflight={preflight}
            onRecheck={() => {
              onRefreshPreflight();
              onRefreshDevices();
            }}
          />
        )}
        <RecoveryWizard
          device={device}
          onRefresh={onRefreshDevices}
          onRetry={onRetry}
          connecting={connecting}
        />
      </div>
    );
  }

  const iosMajor = parseIosMajor(device.os_version);
  const needsTunneld = iosMajor >= 17;
  const tunneldRunning = Boolean(services?.tunneld_running);
  const wda = services?.wda;
  const photos = services?.photos;
  const backup = services?.backup;
  const photosActive = photos?.status === "scanning" || photos?.status === "running";
  const backupActive = backup?.status === "running";
  const wdaBusy = startingWda || wda?.status === "mounting" || wda?.status === "starting";

  return (
    <div className="w-full max-w-3xl space-y-4">
      {preflight && (
        <PreflightBanner
          preflight={preflight}
          onRecheck={() => {
            onRefreshPreflight();
            onRefreshDevices();
          }}
        />
      )}

      {/* Pasek statusu podłączonego telefonu */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#1e1e21] px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[14px] font-semibold text-zinc-100">{device.name}</span>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-300">
                Połączenie USB zaufane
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
          onClick={() => setShowWizardDrawer((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-[11.5px] text-zinc-300 transition hover:bg-white/[0.09] hover:text-white"
        >
          <HelpCircle className="h-3.5 w-3.5 text-amber-300" />
          {showWizardDrawer ? "Ukryj poradnik ekranu" : "Uszkodzony ekran? Poradnik"}
        </button>
      </div>

      {showWizardDrawer && (
        <RecoveryWizard
          device={device}
          onRefresh={onRefreshDevices}
          onRetry={onRetry}
          connecting={connecting}
          compactHeader
        />
      )}

      {/* Diagnostyka pamięci, baterii i dysku PC */}
      <DeviceHealthCard
        health={health}
        live={healthLive}
        loading={healthLoading}
        onRefresh={onRefreshHealth}
      />

      {/* Dwa główne tryby: 1. Ratowanie Danych (bez WDA) | 2. Pełne Sterowanie (WDA) */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="flex flex-col justify-between rounded-2xl border border-emerald-500/25 bg-[#1f2422]/85 p-5 shadow-xl">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <LifeBuoy className="h-4 w-4 text-emerald-400" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                  Tryb 1 · Gotowy od razu
                </span>
              </div>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                Bez WDA
              </span>
            </div>

            <h3 className="mt-2 text-[16px] font-semibold text-white">Ratowanie danych</h3>
            <p className="mt-1 text-[12px] leading-relaxed text-zinc-300/90">
              Odzyskaj zdjęcia, filmy, pliki aplikacji oraz pełną kopię z kontaktami i SMS-ami — bez Sideloadly i bez Trybu Dewelopera.
            </p>

            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                onClick={onOpenPhotos}
                className="group flex w-full items-center justify-between gap-3 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3.5 py-2.5 text-left transition hover:bg-emerald-500/25"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300">
                    {photosActive ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ImageIcon className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-white">
                      {photosActive
                        ? `Trwa eksport zdjęć (${(photos?.progress ?? 0).toFixed(0)}%)`
                        : "Zgraj zdjęcia i filmy (DCIM)"}
                    </div>
                    <div className="truncate text-[11px] text-emerald-200/80">
                      {photosActive
                        ? photos?.message
                        : "Sortowanie Rok/Miesiąc · opcja HEIC → JPG"}
                    </div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-emerald-300 transition group-hover:translate-x-0.5" />
              </button>

              <button
                type="button"
                onClick={onOpenBackup}
                className="group flex w-full items-center justify-between gap-3 rounded-xl border border-white/[0.1] bg-black/30 px-3.5 py-2.5 text-left transition hover:bg-white/[0.08]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.08] text-zinc-200">
                    {backupActive ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[#0a84ff]" />
                    ) : (
                      <HardDriveDownload className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-zinc-100">
                      {backupActive
                        ? `Trwa kopia zapasowa (${backup?.size_mb.toFixed(1)} MB)`
                        : "Pełna kopia zapasowa iPhone’a"}
                    </div>
                    <div className="truncate text-[11px] text-zinc-400">
                      {backupActive
                        ? backup?.message
                        : "Lokalna kopia z szyfrowaniem i przywracaniem"}
                    </div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400 transition group-hover:translate-x-0.5" />
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onOpenExplorer}
                  className="flex flex-col rounded-xl border border-white/[0.09] bg-black/25 p-2.5 text-left transition hover:border-emerald-400/35 hover:bg-white/[0.06]"
                >
                  <div className="flex items-center gap-1.5 text-[12px] font-medium text-zinc-100">
                    <Archive className="h-3.5 w-3.5 text-emerald-300" />
                    Backup Explorer
                  </div>
                  <div className="mt-0.5 text-[10.5px] leading-snug text-zinc-400">
                    Kontakty, SMS, Notatki i przywracanie
                  </div>
                </button>

                <button
                  type="button"
                  onClick={onOpenAppFiles}
                  className="flex flex-col rounded-xl border border-white/[0.09] bg-black/25 p-2.5 text-left transition hover:border-[#0a84ff]/40 hover:bg-white/[0.06]"
                >
                  <div className="flex items-center gap-1.5 text-[12px] font-medium text-zinc-100">
                    <Files className="h-3.5 w-3.5 text-[#66b3ff]" />
                    Pliki aplikacji
                  </div>
                  <div className="mt-0.5 text-[10.5px] leading-snug text-zinc-400">
                    Dokumenty i media (HouseArrest)
                  </div>
                </button>
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center gap-1.5 border-t border-white/[0.07] pt-3 text-[11px] text-zinc-400">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>Kopie można otwierać i eksportować w Backup Explorer także offline.</span>
          </div>
        </section>

        <section className="flex flex-col justify-between rounded-2xl border border-white/[0.1] bg-[#1e1e21] p-5 shadow-xl">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MonitorSmartphone className="h-4 w-4 text-[#0a84ff]" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#54a8ff]">
                  Tryb 2 · Podgląd na żywo
                </span>
              </div>
              <span className="rounded-full bg-white/[0.07] px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                Wymaga WDA
              </span>
            </div>

            <h3 className="mt-2 text-[16px] font-semibold text-white">Pełne sterowanie ekranem</h3>
            <p className="mt-1 text-[12px] leading-relaxed text-zinc-400">
              Wyświetl ekran iPhone’a na komputerze i steruj nim myszką oraz klawiaturą. Wymaga wcześniej wgranego WebDriverAgent (Sideloadly).
            </p>

            <div className="mt-4 space-y-2.5">
              {needsTunneld && (
                <button
                  type="button"
                  onClick={onStartTunneld}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] font-medium transition ${
                    tunneldRunning
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-white/[0.12] bg-white/[0.06] text-zinc-100 hover:bg-white/[0.12]"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Usb className="h-3.5 w-3.5" />
                    {tunneldRunning
                      ? "1. Tunel USB (Admin) aktywny"
                      : "1. Uruchom tunel USB (Admin)"}
                  </span>
                  {tunneldRunning ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <span className="text-[10.5px] text-zinc-400">iOS 17+</span>
                  )}
                </button>
              )}

              <button
                type="button"
                disabled={wdaBusy || (needsTunneld && !tunneldRunning)}
                onClick={onStartWda}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0a84ff] px-3.5 py-2.5 text-[12.5px] font-medium text-white transition hover:bg-[#1b8fff] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {wdaBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                {wdaBusy
                  ? wda?.message || "Uruchamianie WebDriverAgent..."
                  : needsTunneld
                    ? "2. Uruchom WebDriverAgent"
                    : "Uruchom WebDriverAgent"}
              </button>

              <button
                type="button"
                disabled={connecting}
                onClick={onRetry}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-black/25 px-3 py-2 text-[11.5px] text-zinc-300 transition hover:bg-white/[0.07] disabled:opacity-50"
              >
                {connecting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Połącz z już działającym WDA
              </button>
            </div>

            {wda?.message &&
              (wda.status === "error" || wda.status === "starting" || wda.status === "mounting") && (
                <div
                  className={`mt-3 rounded-xl border px-3 py-2 text-[11px] ${
                    wda.status === "error"
                      ? "border-red-500/25 bg-red-500/10 text-red-300"
                      : "border-white/[0.08] bg-black/30 text-zinc-300"
                  }`}
                >
                  <div className="flex items-start gap-1.5">
                    <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span className="break-words">{wda.message}</span>
                  </div>
                </div>
              )}
          </div>

          <div className="mt-4 border-t border-white/[0.07] pt-3 text-[11px] text-zinc-500">
            {wda?.bundle_id ? (
              <span className="block truncate font-mono text-[10.5px] text-zinc-400">
                WDA: {wda.bundle_id}
              </span>
            ) : (
              <span>Bundle ID zostanie wykryte automatycznie przy pierwszym starcie.</span>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
