use std::sync::atomic::{AtomicIsize, Ordering};
use std::time::Duration;

/// 呼出轮盘前的前台窗口。点完之后要把焦点还回去，
/// 否则 Ctrl+V 会落在轮盘自己的 WebView 里，什么都贴不出去。
static PREV_FG: AtomicIsize = AtomicIsize::new(0);

/// 记下当前前台窗口（在弹出轮盘之前调用）
pub fn remember_foreground() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Threading::GetCurrentProcessId;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, GetWindowThreadProcessId, IsWindowVisible,
        };
        let fg = GetForegroundWindow();
        if fg.is_null() {
            return;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(fg, &mut pid);
        if pid != 0 && pid != GetCurrentProcessId() && IsWindowVisible(fg) != 0 {
            PREV_FG.store(fg as isize, Ordering::SeqCst);
            crate::dbg(&format!("remember: stored {:#x}", fg as isize));
        } else {
            // 轮盘自己（或刚被隐藏的轮盘）还挂在「前台窗口」上，
            // 这时候不能覆盖，保留上一次记下的外部窗口
            crate::dbg(&format!(
                "remember: skip fg={:#x} (pid={}) keep={:#x}",
                fg as isize,
                pid,
                PREV_FG.load(Ordering::SeqCst)
            ));
        }
    }
}

/// 后台低频采样：持续记住「最后一个不属于本进程的前台窗口」。
/// 只读 GetForegroundWindow，不装钩子，250ms 一次，开销可以忽略。
pub fn track_foreground() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Threading::GetCurrentProcessId;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, GetWindowThreadProcessId, IsWindowVisible,
        };
        let fg = GetForegroundWindow();
        if fg.is_null() {
            return;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(fg, &mut pid);
        if pid != 0 && pid != GetCurrentProcessId() && IsWindowVisible(fg) != 0 {
            if PREV_FG.load(Ordering::SeqCst) != fg as isize {
                PREV_FG.store(fg as isize, Ordering::SeqCst);
            }
        }
    }
}

/// 把焦点还给记住的那个窗口。SetForegroundWindow 在跨进程时会因
/// 「前台锁定」失败，这里挂到它的输入队列上再试一次。
pub fn restore_foreground() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, GetWindowThreadProcessId, IsWindow, SetForegroundWindow,
        };
        let raw = PREV_FG.load(Ordering::SeqCst);
        if raw == 0 {
            return;
        }
        let hwnd = raw as HWND;
        if IsWindow(hwnd) == 0 {
            return;
        }
        if GetForegroundWindow() == hwnd {
            return;
        }
        let my_tid = GetCurrentThreadId();
        let fg_tid = GetWindowThreadProcessId(GetForegroundWindow(), std::ptr::null_mut());
        if fg_tid != 0 && fg_tid != my_tid {
            AttachThreadInput(my_tid, fg_tid, 1);
            SetForegroundWindow(hwnd);
            AttachThreadInput(my_tid, fg_tid, 0);
        } else {
            SetForegroundWindow(hwnd);
        }
    }
}

/// 记住的那个窗口现在是不是前台（粘贴前确认一下，别把 Ctrl+V 打给别的窗口）
pub fn is_foreground() -> bool {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        let raw = PREV_FG.load(Ordering::SeqCst);
        if raw == 0 {
            return true;
        }
        GetForegroundWindow() == raw as HWND
    }
    #[cfg(not(windows))]
    {
        true
    }
}

/// 调试用：记住的目标窗口 / 当前前台窗口
pub fn prev_fg_debug() -> isize {
    PREV_FG.load(Ordering::SeqCst)
}

pub fn foreground_debug() -> isize {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        GetForegroundWindow() as isize
    }
    #[cfg(not(windows))]
    {
        0
    }
}

/// 发送 Ctrl+V。调用前必须先隐藏自己的窗口，让焦点回到目标窗口。
pub fn send_paste() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            keybd_event, KEYEVENTF_KEYUP, VK_CONTROL, VK_V,
        };
        keybd_event(VK_CONTROL as u8, 0, 0, 0);
        std::thread::sleep(Duration::from_millis(20));
        keybd_event(VK_V as u8, 0, 0, 0);
        std::thread::sleep(Duration::from_millis(20));
        keybd_event(VK_V as u8, 0, KEYEVENTF_KEYUP, 0);
        keybd_event(VK_CONTROL as u8, 0, KEYEVENTF_KEYUP, 0);
    }
}
