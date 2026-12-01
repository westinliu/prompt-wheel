#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod paste;
mod store;

use serde::Serialize;
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, WindowEvent};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const DEFAULT_HOTKEY: &str = "Control+Shift+Space";

/// 只在设了环境变量 PW_DEBUG 时写日志，平时零开销（发布版也能用来定位问题）
pub(crate) fn dbg(msg: &str) {
    if std::env::var_os("PW_DEBUG").is_none() {
        return;
    }
    use std::io::Write;
    let path = std::env::temp_dir().join("pw.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "[{}] {}", std::process::id(), msg);
    }
}


struct AppState {
    data: Mutex<Value>,
    shown_at: Mutex<Instant>,
    last_key: Mutex<Instant>,
}

impl AppState {
    fn setting_bool(&self, key: &str, default: bool) -> bool {
        let guard = match self.data.lock() {
            Ok(g) => g,
            Err(_) => return default,
        };
        guard
            .get("settings")
            .and_then(|s| s.get(key))
            .and_then(|b| b.as_bool())
            .unwrap_or(default)
    }

    fn setting_u32(&self, key: &str, default: u32) -> u32 {
        let guard = match self.data.lock() {
            Ok(g) => g,
            Err(_) => return default,
        };
        guard
            .get("settings")
            .and_then(|s| s.get(key))
            .and_then(|v| v.as_f64())
            .map(|v| v.round() as u32)
            .unwrap_or(default)
    }

    fn setting_pos(&self) -> Option<(i32, i32)> {
        let guard = self.data.lock().ok()?;
        let p = guard.get("settings")?.get("pos")?;
        if p.is_null() {
            return None;
        }
        Some((p.get("x")?.as_i64()? as i32, p.get("y")?.as_i64()? as i32))
    }

    fn mark_shown(&self) {
        if let Ok(mut t) = self.shown_at.lock() {
            *t = Instant::now();
        }
    }

    fn shown_within(&self, ms: u64) -> bool {
        self.shown_at
            .lock()
            .map(|t| t.elapsed() < Duration::from_millis(ms))
            .unwrap_or(false)
    }
}

/* ---------------- 窗口 ---------------- */

pub(crate) fn show_wheel(app: &AppHandle) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    // 已经在显示、而且刚刚才弹过：不再重复 show / set_focus，
    // 免得连续触发时把焦点抢来抢去
    if win.is_visible().unwrap_or(false) {
        if let Some(st) = app.try_state::<AppState>() {
            if st.shown_within(200) {
                return;
            }
        }
    }
    let at_cursor = app
        .try_state::<AppState>()
        .map(|s| s.setting_bool("showAtCursor", true))
        .unwrap_or(true);
    let top = app
        .try_state::<AppState>()
        .map(|s| s.setting_bool("alwaysTop", true))
        .unwrap_or(true);
    let saved = app.try_state::<AppState>().and_then(|s| s.setting_pos());
    // 设置面板会把窗口撑大，关掉后要缩回轮盘尺寸；这里兜一次底
    let size = app
        .try_state::<AppState>()
        .map(|s| s.setting_u32("size", 560))
        .unwrap_or(560);
    if at_cursor {
        resize_keep_center(&win, size);
        position_at_cursor(&win);
    } else if let Some((x, y)) = saved {
        let (cx, cy) = clamp_virtual(x, y);
        let _ = win.set_position(tauri::PhysicalPosition::new(cx, cy));
    } else {
        let _ = win.center();
    }
    if let Some(st) = app.try_state::<AppState>() {
        st.mark_shown();
    }
    // 记下当前前台窗口：点完条目要把焦点还给它，Ctrl+V 才能贴到对的地方
    paste::remember_foreground();
    let _ = win.set_always_on_top(top);
    let vis_before = win.is_visible().ok();
    let shown = win.show();
    let focused = win.set_focus();
    dbg(&format!(
        "show: vis_before={:?} at_cursor={} pos={:?} size={} show={:?} focus={:?} vis_now={:?} focus_now={:?}",
        vis_before,
        at_cursor,
        saved,
        size,
        shown.err().map(|e| e.to_string()),
        focused.err().map(|e| e.to_string()),
        win.is_visible().ok(),
        win.is_focused().ok()
    ));
    // 有的场景（比如刚在桌面上点过右键）焦点会立刻被抢走，
    // 这里补一次抢焦点，避免窗口闪一下就被「失焦自动收起」收掉
    {
        let handle = app.clone();
        std::thread::spawn(move || {
            for delay in [130u64, 260] {
                std::thread::sleep(Duration::from_millis(delay));
                let h = handle.clone();
                let _ = handle.run_on_main_thread(move || {
                    if let Some(w) = h.get_webview_window("main") {
                        if w.is_visible().unwrap_or(false) && !w.is_focused().unwrap_or(false) {
                            let _ = w.set_focus();
                        }
                    }
                });
            }
        });
    }
    let _ = win.emit("wheel:show", ());
}

fn dismiss(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let r = win.hide();
        dbg(&format!("dismiss: {:?} vis_after={:?}", r.err().map(|e| e.to_string()), win.is_visible().ok()));
    }
}

fn toggle_wheel(app: &AppHandle) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    if win.is_visible().unwrap_or(false) {
        // 刚弹出来就收到第二次触发（连击 / 长按重复），按“同一次”处理，别闪
        if let Some(st) = app.try_state::<AppState>() {
            if let Ok(t) = st.shown_at.lock() {
                if t.elapsed() < Duration::from_millis(260) {
                    return;
                }
            }
        }
        let _ = win.hide();
    } else {
        show_wheel(app);
    }
}

/// 记住的位置可能落在已拔掉的显示器上，这里拉回可见区域
#[cfg(windows)]
fn clamp_virtual(x: i32, y: i32) -> (i32, i32) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN,
    };
    unsafe {
        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if vw <= 0 || vh <= 0 {
            return (x, y);
        }
        (
            x.clamp(vx, vx + vw - 80),
            y.clamp(vy, vy + vh - 80),
        )
    }
}

#[cfg(not(windows))]
fn clamp_virtual(x: i32, y: i32) -> (i32, i32) {
    (x, y)
}

fn position_at_cursor(win: &WebviewWindow) {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;

        let mut pt = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut pt) == 0 {
            return;
        }
        let mon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        let mut work = (0i32, 0i32, 0i32, 0i32);
        if !mon.is_null() && GetMonitorInfoW(mon, &mut mi) != 0 {
            work = (
                mi.rcWork.left,
                mi.rcWork.top,
                mi.rcWork.right,
                mi.rcWork.bottom,
            );
        }

        let size = win.outer_size().unwrap_or_default();
        let (w, h) = (size.width as i32, size.height as i32);
        if w == 0 || h == 0 {
            return;
        }
        let (mut x, mut y) = (pt.x - w / 2, pt.y - h / 2);
        let (l, t, r, b) = work;
        if r > l && b > t {
            x = x.clamp(l, (r - w).max(l));
            y = y.clamp(t, (b - h).max(t));
        }
        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
    }
    #[cfg(not(windows))]
    {
        let _ = win.center();
    }
}

/* ---------------- 托盘 ---------------- */

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "显示轮盘", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "hide", "隐藏", true, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "打开数据文件", true, None::<&str>)?;
    let folder = MenuItem::with_id(app, "folder", "打开所在文件夹", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&show, &hide, &sep1, &open, &folder, &sep2, &quit])?;

    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?;

    TrayIconBuilder::with_id("tray")
        .icon(icon)
        .tooltip("提示词轮盘 · Ctrl+Shift+Space")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_wheel(app),
            "hide" => dismiss(app),
            "open" => {
                let f = store::data_file(app);
                let _ = std::process::Command::new("notepad").arg(f).spawn();
            }
            "folder" => {
                let f = store::data_file(app);
                if let Some(dir) = f.parent() {
                    let _ = std::process::Command::new("explorer").arg(dir).spawn();
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_wheel(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}

/* ---------------- 命令 ---------------- */

#[derive(Serialize)]
struct LoadResult {
    data: Value,
    file: String,
}

#[tauri::command]
fn load_data(app: AppHandle, state: State<'_, AppState>) -> LoadResult {
    let v = store::read(&app);
    if let Ok(mut guard) = state.data.lock() {
        *guard = v.clone();
    }
    LoadResult {
        data: v,
        file: store::data_file(&app).to_string_lossy().to_string(),
    }
}

#[tauri::command]
fn save_data(app: AppHandle, state: State<'_, AppState>, data: Value) -> Result<Value, String> {
    if let Ok(mut guard) = state.data.lock() {
        *guard = data.clone();
    }
    store::write(&app, &data)?;
    Ok(json!({ "ok": true, "file": store::data_file(&app).to_string_lossy() }))
}

/// 写剪贴板 → 收起窗口 → 发 Ctrl+V
#[tauri::command]
fn paste_text(app: AppHandle, text: String, autopaste: bool) -> Result<(), String> {
    app.clipboard()
        .write_text(text)
        .map_err(|e| e.to_string())?;
    dismiss(&app);
    if autopaste {
        std::thread::spawn(|| {
            // 先把焦点还给原来的窗口，再等它真的拿到前台，最后才按 Ctrl+V
            let prev = paste::prev_fg_debug();
            paste::restore_foreground();
            let mut ok = false;
            for _ in 0..15 {
                std::thread::sleep(Duration::from_millis(20));
                if paste::is_foreground() {
                    ok = true;
                    break;
                }
            }
            dbg(&format!(
                "paste: prev={:#x} restored={} fg_now={:#x}",
                prev,
                ok,
                paste::foreground_debug()
            ));
            if prev != 0 && !ok {
                // 没夺回前台就别乱按 Ctrl+V，免得把内容贴进不相干的窗口
                return;
            }
            std::thread::sleep(Duration::from_millis(60));
            paste::send_paste();
        });
    }
    Ok(())
}

#[tauri::command]
fn hide_wheel(app: AppHandle) {
    dismiss(&app);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn open_data_file(app: AppHandle) {
    let f = store::data_file(&app);
    let _ = std::process::Command::new("notepad").arg(f).spawn();
}

/// 改尺寸时以当前中心为基准缩放窗口。
/// 尺寸是连续值（滑条 360~860），所以会频繁调用，先比一下当前值，差得不多就不动，
/// 免得每动一下滑条都触发一次 WebView 重排。
fn resize_keep_center(win: &WebviewWindow, size: u32) {
    let size = size.clamp(360, 860);
    let scale = win.scale_factor().unwrap_or(1.0);
    let old = win.outer_size().unwrap_or_default();
    if old.width > 0 && (old.width as f64 / scale - size as f64).abs() < 2.0 {
        return;
    }
    let pos = win.outer_position().unwrap_or_default();
    let cx = pos.x + old.width as i32 / 2;
    let cy = pos.y + old.height as i32 / 2;
    let _ = win.set_size(tauri::LogicalSize::new(size, size));
    let half = (size as f64 * scale / 2.0).round() as i32;
    let _ = win.set_position(tauri::PhysicalPosition::new(cx - half, cy - half));
}

#[tauri::command]
fn set_wheel_size(app: AppHandle, size: u32) {
    if let Some(win) = app.get_webview_window("main") {
        resize_keep_center(&win, size);
    }
}

#[tauri::command]
fn set_always_top(app: AppHandle, on: bool) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_always_on_top(on);
    }
}

/// 同一时间只允许一路拖动，重复触发直接忽略
static DRAGGING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// 拖动窗口。
/// 原来用 window.start_dragging()（内部发 WM_NCLBUTTONDOWN），在透明无边框的
/// WebView2 窗口里点了没反应，所以改成自己跟着光标挪窗口，稳得多。
#[tauri::command]
fn start_drag(window: WebviewWindow) {
    use std::sync::atomic::Ordering;
    if DRAGGING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        drag_follow(&window);
        DRAGGING.store(false, Ordering::SeqCst);
        // 拖完把落点告诉前端，顺便记住位置
        let p = window.outer_position().unwrap_or_default();
        let _ = window
            .app_handle()
            .emit("drag:end", json!({ "x": p.x, "y": p.y }));
    });
}

#[cfg(windows)]
fn cursor_pos() -> (i32, i32) {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut p = POINT { x: 0, y: 0 };
    unsafe {
        let _ = GetCursorPos(&mut p);
    }
    (p.x, p.y)
}

#[cfg(windows)]
fn left_button_down() -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    (unsafe { GetAsyncKeyState(VK_LBUTTON as i32) } as u16) & 0x8000 != 0
}

#[cfg(windows)]
fn drag_follow(win: &WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER,
    };

    let Ok(hwnd) = win.hwnd() else { return };
    let hwnd = hwnd.0;
    let base = win.outer_position().unwrap_or_default();
    let (sx, sy) = cursor_pos();
    let (mut last_x, mut last_y) = (base.x, base.y);
    let started = Instant::now();

    // 左键松开就结束；用位移量算位置，不会因为丢帧漂移。
    // 加个 30 秒上限，万一按键状态读错了也不会让这个线程一直转。
    while left_button_down() {
        if started.elapsed() > Duration::from_secs(30) {
            break;
        }
        let (cx, cy) = cursor_pos();
        let nx = base.x + (cx - sx);
        let ny = base.y + (cy - sy);
        if nx != last_x || ny != last_y {
            unsafe {
                SetWindowPos(
                    hwnd,
                    std::ptr::null_mut(),
                    nx,
                    ny,
                    0,
                    0,
                    SWP_ASYNCWINDOWPOS | SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOZORDER,
                );
            }
            last_x = nx;
            last_y = ny;
        }
        std::thread::sleep(Duration::from_millis(6));
    }
}

#[cfg(not(windows))]
fn drag_follow(win: &WebviewWindow) {
    let _ = win.start_dragging();
}

/// 拖动结束后把窗口位置写回设置，并且不再跟着鼠标跑
#[tauri::command]
fn save_position(app: AppHandle) -> Value {
    let Some(win) = app.get_webview_window("main") else {
        return json!({ "ok": false });
    };
    let p = win.outer_position().unwrap_or_default();
    json!({ "ok": true, "x": p.x, "y": p.y })
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> Value {
    use tauri_plugin_autostart::ManagerExt;
    let m = app.autolaunch();
    let res = if on { m.enable() } else { m.disable() };
    match res {
        Ok(_) => json!({ "ok": true, "enabled": on }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

#[tauri::command]
fn set_hotkey(app: AppHandle, accelerator: String) -> Value {
    // 先记下当前生效的组合，注册失败时能原样恢复，不会退回到默认值
    let prev = app
        .try_state::<AppState>()
        .and_then(|st| {
            st.data.lock().ok().and_then(|d| {
                d.get("settings")
                    .and_then(|s| s.get("hotkey"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
            })
        })
        .unwrap_or_else(|| DEFAULT_HOTKEY.to_string());

    let gs = app.global_shortcut();

    // 至少得带一个修饰键，否则会把普通按键全抢走
    let has_mod = accelerator
        .split('+')
        .any(|p| matches!(p.trim().to_uppercase().as_str(), "CONTROL" | "CTRL" | "ALT" | "SHIFT" | "SUPER" | "COMMANDORCONTROL" | "COMMANDORCTRL" | "CMDORCTRL" | "CMDORCONTROL"));
    if !has_mod {
        return json!({ "ok": false, "error": "至少要带一个 Ctrl / Alt / Shift / Win" });
    }

    let _ = gs.unregister_all();
    match gs.register(accelerator.as_str()) {
        Ok(_) => {
            if let Some(tray) = app.tray_by_id("tray") {
                let _ = tray.set_tooltip(Some(format!("提示词轮盘 · {}", accelerator)));
            }
            json!({ "ok": true })
        }
        Err(e) => {
            let _ = gs.register(prev.as_str());
            json!({ "ok": false, "error": format!("{} 已注册失败（可能被别的软件占用）：{}", accelerator, e) })
        }
    }
}

/* ---------------- 入口 ---------------- */

fn main() {
    tauri::Builder::default()
        // 单实例必须最先注册：再双击 exe 只是把已有窗口叫出来，不会开第二个
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            show_wheel(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    // 同一个组合键在 300ms 内只认一次，防止连击把轮盘开了又关
                    if let Some(st) = app.try_state::<AppState>() {
                        if let Ok(mut t) = st.last_key.lock() {
                            if t.elapsed() < Duration::from_millis(300) {
                                return;
                            }
                            *t = Instant::now();
                        }
                    }
                    toggle_wheel(app);
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            load_data,
            save_data,
            paste_text,
            hide_wheel,
            quit_app,
            open_data_file,
            set_wheel_size,
            set_always_top,
            start_drag,
            save_position,
            set_autostart,
            set_hotkey
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let data = store::read(&handle);
            app.manage(AppState {
                data: Mutex::new(data.clone()),
                shown_at: Mutex::new(Instant::now() - Duration::from_secs(30)),
                last_key: Mutex::new(Instant::now() - Duration::from_secs(30)),
            });

            build_tray(&handle)?;

            // 后台持续记住「最后一个外部前台窗口」，点完条目要还焦点给它。
            // 只读 GetForegroundWindow，250ms 一次，不装钩子。
            std::thread::spawn(|| loop {
                std::thread::sleep(Duration::from_millis(250));
                paste::track_foreground();
            });

            // 按保存的尺寸创建窗口（数据里没写就用中号 560）
            let size = data
                .get("settings")
                .and_then(|s| s.get("size"))
                .and_then(|v| v.as_u64())
                .unwrap_or(560) as f64;
            if let Some(win) = handle.get_webview_window("main") {
                let _ = win.set_size(tauri::LogicalSize::new(size, size));
                let _ = win.center();
            }

            let hotkey = data
                .get("settings")
                .and_then(|s| s.get("hotkey"))
                .and_then(|v| v.as_str())
                .unwrap_or(DEFAULT_HOTKEY)
                .to_string();
            if handle.global_shortcut().register(hotkey.as_str()).is_err() {
                let _ = handle.global_shortcut().register(DEFAULT_HOTKEY);
            }

            // 注意：这里**不再**安装全局鼠标钩子（长按右键呼出）。
            // WH_MOUSE_LL 挂在系统输入链路上，一旦回调慢一点，整机的鼠标
            // 都会跟着顿，超过系统阈值还会被静默摘钩。这个功能已停用，
            // 呼出方式只保留全局快捷键与托盘。

            // 启动后先亮一次，方便确认装好了
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(420));
                show_wheel(&handle);
            });

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = window.hide();
            }
            WindowEvent::Focused(false) => {
                let win = window.clone();
                let app = win.app_handle().clone();
                let hide = app
                    .try_state::<AppState>()
                    .map(|s| s.setting_bool("hideOnBlur", true))
                    .unwrap_or(true);
                if !hide {
                    return;
                }
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(160));
                    let fresh = app
                        .try_state::<AppState>()
                        .map(|s| s.shown_within(1500))
                        .unwrap_or(false);
                    if win.is_focused().unwrap_or(false) || !win.is_visible().unwrap_or(false) {
                        return;
                    }
                    if fresh {
                        // 刚弹出来时焦点可能被别的窗口抢走一次，
                        // 这时候抢回来就行，别急着收窗口
                        let f = win.set_focus();
                        dbg(&format!("blur: fresh → refocus {:?} focus_now={:?}", f.err().map(|e| e.to_string()), win.is_focused().ok()));
                        return;
                    }
                    dbg("blur: hide");
                    let _ = win.hide();
                });
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("提示词轮盘启动失败");
}
