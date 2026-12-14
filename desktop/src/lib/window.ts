import { getCurrentWindow } from "@tauri-apps/api/window";

export async function setWindowAlwaysOnTop(enabled: boolean): Promise<void> {
  try {
    await getCurrentWindow().setAlwaysOnTop(enabled);
  } catch {
    // Ignoruj poza środowiskiem Tauri
  }
}
