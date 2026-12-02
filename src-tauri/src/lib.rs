use std::fs;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::io::{BufRead, BufReader};
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use tauri::{AppHandle, Emitter, State};

struct BridgeState(Mutex<Option<Child>>);

fn find_project_root() -> PathBuf {
    let candidates: Vec<PathBuf> = {
        let mut v = Vec::new();
        if let Ok(cwd) = std::env::current_dir() {
            v.push(cwd.clone());
            if let Some(p) = cwd.parent() { v.push(p.to_path_buf()); }
        }
        if let Ok(exe) = std::env::current_exe() {
            let mut d = exe.parent().map(|p| p.to_path_buf());
            for _ in 0..6 {
                if let Some(dir) = d {
                    v.push(dir.clone());
                    d = dir.parent().map(|p| p.to_path_buf());
                } else { break; }
            }
        }
        v
    };
    for dir in &candidates {
        if dir.join("tiktok-bridge").join("bridge.js").exists() {
            return dir.clone();
        }
    }
    candidates.into_iter().next().unwrap_or_else(|| PathBuf::from("."))
}

fn ensure_bridge_extracted(app: &AppHandle) {
    let exe_dir = match std::env::current_exe() {
        Ok(exe) => exe.parent().unwrap_or(&PathBuf::from(".")).to_path_buf(),
        Err(_) => return,
    };

    let bridge_dir = exe_dir.join("tiktok-bridge");
    if bridge_dir.join("node_modules").exists() {
        return;
    }

    let archive = exe_dir.join("bridge-pkg.tar.gz");
    if !archive.exists() {
        let _ = app.emit("bridge-log", "[EXTRACT] No bridge-pkg.tar.gz found, skipping extraction");
        return;
    }

    let _ = app.emit("bridge-log", "[EXTRACT] First launch — extracting bridge package...");

    let result = Command::new("tar")
        .args(["-xzf", "bridge-pkg.tar.gz"])
        .current_dir(&exe_dir)
        .output();

    match result {
        Ok(output) if output.status.success() => {
            let _ = app.emit("bridge-log", "[EXTRACT] Bridge package extracted successfully");
        }
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let _ = app.emit("bridge-log", format!("[EXTRACT] tar failed: {}", stderr));
        }
        Err(e) => {
            let _ = app.emit("bridge-log", format!("[EXTRACT] Failed to run tar: {}", e));
        }
    }
}

fn config_path(_app: &AppHandle) -> PathBuf {
    find_project_root().join("config.js")
}

fn parse_config_js(content: &str) -> serde_json::Value {
    if let Some(start) = content.find('{') {
        let trimmed = content.trim();
        let json_str = if let Some(end) = trimmed.rfind("};") {
            &trimmed[start..=end - 1]
        } else if let Some(end) = trimmed.rfind('}') {
            &trimmed[start..=end]
        } else {
            return serde_json::json!({});
        };
        serde_json::from_str(json_str).unwrap_or_else(|_| serde_json::json!({}))
    } else {
        serde_json::json!({})
    }
}

fn write_config_js(path: &PathBuf, config: &serde_json::Value) -> Result<(), String> {
    let json_pretty = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    let content = format!("window.OVERLAY_CONFIG = {};\n", json_pretty);
    fs::write(path, content).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_config(app: AppHandle) -> Result<serde_json::Value, String> {
    let path = config_path(&app);
    if path.exists() {
        let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        Ok(parse_config_js(&content))
    } else {
        Ok(serde_json::json!({
            "tiktokUsername": "",
            "theme": {
                "fontHeading": "Orbitron",
                "fontBody": "Rajdhani",
                "fontMono": "Share Tech Mono",
                "colorPrimary": "#b44dff",
                "colorPrimaryBright": "#d580ff",
                "colorPrimaryDim": "#7b2fba",
                "colorAccent": "#ff44cc",
                "colorGold": "#ffd700",
                "colorGreen": "#44ffaa",
                "colorText": "#e0d0f0",
                "colorBg": "#0a0514"
            },
            "widgets": {
                "momentNotify": { "thresholds": [500, 1000, 5000, 10000] },
                "topGift": { "mode": "single" },
                "subGoal": { "goal": 100, "type": "follow", "label": "FOLLOWER GOAL" }
            },
            "bridgePort": 8765,
            "httpPort": 8766
        }))
    }
}

#[tauri::command]
fn save_config(app: AppHandle, config: String) -> Result<(), String> {
    let path = config_path(&app);
    let parsed: serde_json::Value = serde_json::from_str(&config).map_err(|e| e.to_string())?;
    write_config_js(&path, &parsed)
}

#[tauri::command]
fn start_bridge(
    app: AppHandle,
    state: State<'_, BridgeState>,
    username: String,
) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if guard.is_some() {
        return Err("Bridge already running".into());
    }

    // Extract bridge archive on first launch (production installs)
    ensure_bridge_extracted(&app);

    let root = find_project_root();
    let bridge_dir = root.join("tiktok-bridge");
    let bridge_js = bridge_dir.join("bridge.js");

    let _ = app.emit("bridge-log", format!("[PATH] Project root: {}", root.display()));
    let _ = app.emit("bridge-log", format!("[PATH] Bridge dir: {}", bridge_dir.display()));
    let _ = app.emit("bridge-log", format!("[PATH] bridge.js exists: {}", bridge_js.exists()));

    if !bridge_js.exists() {
        let msg = format!("bridge.js not found at: {}", bridge_js.display());
        let _ = app.emit("bridge-log", &msg);
        return Err(msg);
    }

    let node_bin = {
        let sidecar = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(|d| d.join("node.exe")))
            .filter(|p| p.exists());
        match &sidecar {
            Some(p) => {
                let _ = app.emit("bridge-log", format!("[NODE] Using bundled: {}", p.display()));
                p.clone()
            }
            None => {
                let _ = app.emit("bridge-log", "[NODE] Bundled node not found, using system node");
                PathBuf::from("node")
            }
        }
    };

    let _ = app.emit("bridge-log", format!("[BRIDGE] Starting from: {}", bridge_dir.display()));

    let mut cmd = Command::new(&node_bin);
    cmd.arg("bridge.js")
        .arg(&username)
        .current_dir(&bridge_dir)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    let mut child = cmd.spawn()
        .map_err(|e| format!("Failed to start bridge: {}", e))?;

    let app_clone = app.clone();

    if let Some(stdout) = child.stdout.take() {
        let app_out = app_clone.clone();
        std::thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines() {
                if let Ok(line) = line {
                    let _ = app_out.emit("bridge-log", &line);
                }
            }
        });
    }
    if let Some(stderr) = child.stderr.take() {
        let app_err = app_clone;
        std::thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines() {
                if let Ok(line) = line {
                    let _ = app_err.emit("bridge-log", format!("[ERR] {}", line));
                }
            }
        });
    }

    *guard = Some(child);
    Ok(())
}

#[tauri::command]
fn stop_bridge(state: State<'_, BridgeState>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(mut child) = guard.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(BridgeState(Mutex::new(None)))
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            start_bridge,
            stop_bridge
        ])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
