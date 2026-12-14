use std::fs::{self, OpenOptions};
use std::io::Write;
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use tauri::Manager;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const DEFAULT_ENGINE_PORT: u16 = 17420;

#[derive(Default)]
struct BackendState(Mutex<Option<(Child, u16)>>);

struct EnginePortState(u16);

#[tauri::command]
fn get_engine_port(state: tauri::State<'_, EnginePortState>) -> u16 {
    state.0
}

fn is_port_open(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(120)).is_ok()
}

fn read_configured_port(config_dir: &PathBuf) -> u16 {
    let cfg_path = config_dir.join("config.json");
    let Ok(raw) = fs::read_to_string(cfg_path) else {
        return DEFAULT_ENGINE_PORT;
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return DEFAULT_ENGINE_PORT;
    };
    val.get("ios_engine")
        .and_then(|v| v.get("engine_port"))
        .and_then(|v| v.as_u64())
        .and_then(|p| u16::try_from(p).ok())
        .filter(|&p| p >= 1024)
        .unwrap_or(DEFAULT_ENGINE_PORT)
}

fn find_bundled_engine(app: &tauri::App) -> Option<(PathBuf, PathBuf)> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("resources").join("engine").join("omnicontrol-backend.exe"));
        candidates.push(res_dir.join("engine").join("omnicontrol-backend.exe"));
    }

    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            candidates.push(exe_dir.join("resources").join("engine").join("omnicontrol-backend.exe"));
            candidates.push(exe_dir.join("engine").join("omnicontrol-backend.exe"));
            // Fallback przy uruchomieniu bezposrednio z target/release/
            candidates.push(
                exe_dir
                    .join("..")
                    .join("..")
                    .join("resources")
                    .join("engine")
                    .join("omnicontrol-backend.exe"),
            );
        }
    }

    for exe in candidates {
        if exe.is_file() {
            let resources_root = exe
                .parent()
                .and_then(|p| p.parent())
                .map(PathBuf::from)
                .unwrap_or_else(|| exe.parent().unwrap().to_path_buf());
            return Some((exe, resources_root));
        }
    }
    None
}

#[cfg(not(debug_assertions))]
fn start_bundled_backend(app: &tauri::App, config_dir: &PathBuf, port: u16) {
    if is_port_open(port) {
        return;
    }

    let Some((engine_exe, resources_root)) = find_bundled_engine(app) else {
        return;
    };

    let _ = fs::create_dir_all(config_dir);
    let logs_dir = config_dir.join("logs");
    let _ = fs::create_dir_all(&logs_dir);

    let stdout_cfg = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(logs_dir.join("backend_out.log"))
        .map(Stdio::from)
        .unwrap_or_else(|_| Stdio::null());

    let stderr_cfg = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(logs_dir.join("backend_err.log"))
        .map(Stdio::from)
        .unwrap_or_else(|_| Stdio::null());

    let engine_dir = engine_exe
        .parent()
        .map(PathBuf::from)
        .unwrap_or_else(|| resources_root.clone());

    let mut cmd = Command::new(&engine_exe);
    cmd.current_dir(&engine_dir)
        .env("OMNICONTROL_ENGINE_PORT", port.to_string())
        .env("OMNICONTROL_RESOURCES_DIR", &resources_root)
        .env("OMNICONTROL_CONFIG_DIR", config_dir)
        .stdout(stdout_cfg)
        .stderr(stderr_cfg);

    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let Ok(mut child) = cmd.spawn() else {
        return;
    };

    // Krotkie oczekiwanie na uruchomienie FastAPI, aby uniknac migniecia "Silnik nie odpowiada"
    for _ in 0..35 {
        if is_port_open(port) {
            break;
        }
        if let Ok(Some(_)) = child.try_wait() {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }

    if let Ok(mut guard) = app.state::<BackendState>().0.lock() {
        *guard = Some((child, port));
    }
}

fn stop_bundled_backend(app_handle: &tauri::AppHandle) {
    let entry = app_handle
        .state::<BackendState>()
        .0
        .lock()
        .ok()
        .and_then(|mut guard| guard.take());

    let Some((mut child, port)) = entry else {
        return;
    };

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    if let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(400)) {
        let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
        let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
        let req = format!(
            "POST /api/system/shutdown HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        );
        let _ = stream.write_all(req.as_bytes());
        let _ = stream.flush();
    }

    for _ in 0..10 {
        if let Ok(Some(_)) = child.try_wait() {
            return;
        }
        std::thread::sleep(Duration::from_millis(80));
    }

    #[cfg(target_os = "windows")]
    {
        let pid = child.id().to_string();
        let mut kill_cmd = Command::new("taskkill");
        kill_cmd
            .args(["/PID", &pid, "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW);
        let _ = kill_cmd.status();
    }

    let _ = child.kill();
    let _ = child.wait();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(BackendState::default())
        .setup(|app| {
            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let port = read_configured_port(&config_dir);
            app.manage(EnginePortState(port));

            #[cfg(not(debug_assertions))]
            {
                start_bundled_backend(app, &config_dir, port);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![get_engine_port])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            stop_bundled_backend(app_handle);
        }
    });
}
