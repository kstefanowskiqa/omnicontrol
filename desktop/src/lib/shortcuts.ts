export type ShortcutAction =
  | "back"
  | "app_switcher"
  | "lock"
  | "unlock"
  | "volume_up"
  | "volume_down"
  | "screenshot"
  | "toggle_typing"
  | "paste";

export type ShortcutMap = Record<ShortcutAction, string>;

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  back: "Alt+ArrowLeft",
  app_switcher: "Alt+ArrowUp",
  lock: "Ctrl+L",
  unlock: "Ctrl+U",
  volume_up: "Ctrl+ArrowUp",
  volume_down: "Ctrl+ArrowDown",
  screenshot: "Ctrl+S",
  toggle_typing: "Ctrl+K",
  paste: "Ctrl+V",
};

export const SHORTCUT_META: { action: ShortcutAction; label: string; desc: string }[] = [
  { action: "paste", label: "Wklej ze schowka", desc: "Wysyła tekst ze schowka Windows na iPhone" },
  { action: "back", label: "Gest Wstecz", desc: "Przesunięcie od lewej krawędzi ekranu" },
  { action: "app_switcher", label: "Przełącznik aplikacji", desc: "Otwiera listę i zamykanie aplikacji" },
  { action: "lock", label: "Zablokuj ekran", desc: "Wyłącza ekran telefonu" },
  { action: "unlock", label: "Odblokuj", desc: "Wybudza ekran telefonu" },
  { action: "volume_up", label: "Głośniej", desc: "Zwiększa głośność" },
  { action: "volume_down", label: "Ciszej", desc: "Zmniejsza głośność" },
  { action: "screenshot", label: "Zrzut ekranu", desc: "Zapisuje PNG i/lub kopiuje do schowka" },
  { action: "toggle_typing", label: "Przełącz klawiaturę", desc: "Włącza lub wyłącza bezpośrednie pisanie" },
];

const IGNORED_KEYS = new Set([
  "Control",
  "Alt",
  "Shift",
  "Meta",
  "AltGraph",
  "Dead",
  "Process",
  "Unidentified",
  "Escape",
]);

function normalizeMainKey(key: string, code?: string): string | null {
  if (code) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^F([1-9]|1[0-2])$/.test(code)) return code;
    if (
      code === "ArrowUp" ||
      code === "ArrowDown" ||
      code === "ArrowLeft" ||
      code === "ArrowRight" ||
      code === "Home" ||
      code === "End" ||
      code === "PageUp" ||
      code === "PageDown" ||
      code === "Insert" ||
      code === "Delete" ||
      code === "Space"
    ) {
      return code;
    }
  }
  if (!key || IGNORED_KEYS.has(key)) return null;
  if (key === " ") return "Space";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

export function normalizeShortcut(combo: string): string {
  const parts = combo
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  let ctrl = false;
  let alt = false;
  let shift = false;
  let main = "";

  for (const part of parts) {
    const low = part.toLowerCase();
    if (low === "ctrl" || low === "control") ctrl = true;
    else if (low === "alt") alt = true;
    else if (low === "shift") shift = true;
    else main = part.length === 1 ? part.toUpperCase() : part;
  }

  const out: string[] = [];
  if (ctrl) out.push("Ctrl");
  if (alt) out.push("Alt");
  if (shift) out.push("Shift");
  if (main) out.push(main);
  return out.join("+");
}

export function eventToShortcutCombo(e: KeyboardEvent, forRecording = false): string | null {
  if (IGNORED_KEYS.has(e.key)) return null;

  const isAltGr = e.getModifierState("AltGraph") || (e.ctrlKey && e.altKey);
  if (isAltGr && !forRecording) return null;

  const mainKey = normalizeMainKey(e.key, e.code);
  if (!mainKey) return null;

  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(mainKey);
  const hasModifier = e.ctrlKey || e.altKey || e.shiftKey;

  if (forRecording) {
    if (isAltGr) return null;
    if (!e.ctrlKey && !e.altKey && !isFunctionKey) return null;
  } else if (!hasModifier && !isFunctionKey) {
    return null;
  }

  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  parts.push(mainKey);
  return parts.join("+");
}

export function matchesShortcut(e: KeyboardEvent, combo: string | undefined): boolean {
  if (!combo) return false;
  const pressed = eventToShortcutCombo(e, false);
  if (!pressed) return false;
  return pressed === normalizeShortcut(combo);
}

export function formatShortcutLabel(combo: string): string {
  const tokenMap: Record<string, string> = {
    ArrowLeft: "←",
    ArrowRight: "→",
    ArrowUp: "↑",
    ArrowDown: "↓",
    PageUp: "PgUp",
    PageDown: "PgDn",
    Space: "Spacja",
  };
  return normalizeShortcut(combo)
    .split("+")
    .map((t) => tokenMap[t] ?? t)
    .join(" + ");
}
