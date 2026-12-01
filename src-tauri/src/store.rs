use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

/// 数据文件位置：固定在 %APPDATA%\com.shuozi.promptwheel\prompts.json
/// （内置默认数据在首次运行时写入这里，exe 放哪都不会丢配置）
pub fn data_file(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let _ = fs::create_dir_all(&dir);
    dir.join("prompts.json")
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

pub fn read(app: &AppHandle) -> Value {
    let file = data_file(app);
    // 老版本把数据放在 exe 同目录，第一次运行时搬过来，别把用户改过的设置弄丢
    if !file.exists() {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                let old = dir.join("prompts.json");
                if old.exists() && old != file {
                    let _ = fs::copy(&old, &file);
                }
            }
        }
    }
    if let Ok(raw) = fs::read_to_string(&file) {
        match serde_json::from_str::<Value>(&raw) {
            Ok(v) if v.get("groups").map(|g| g.is_array()).unwrap_or(false) => {
                let mut v = v;
                normalize(&mut v);
                return v;
            }
            _ => {
                // 坏文件先备份，避免用户数据被默默覆盖
                let bak = file.with_extension(format!("json.broken-{}", now_ms()));
                let _ = fs::copy(&file, bak);
            }
        }
    }
    let fresh = default_data();
    let _ = write(app, &fresh);
    fresh
}

pub fn write(app: &AppHandle, data: &Value) -> Result<(), String> {
    let file = data_file(app);
    if let Some(parent) = file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let text = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    fs::write(&file, text).map_err(|e| e.to_string())
}

fn normalize(v: &mut Value) {
    if !v.get("settings").map(|s| s.is_object()).unwrap_or(false) {
        v["settings"] = json!({});
    }
    let defaults = default_settings();
    for (k, val) in defaults.as_object().unwrap() {
        if v["settings"].get(k).is_none() {
            v["settings"][k] = val.clone();
        }
    }
    if let Some(groups) = v.get_mut("groups").and_then(|g| g.as_array_mut()) {
        for g in groups.iter_mut() {
            if g.get("items").is_none() {
                g["items"] = json!([]);
            }
            if g.get("color").is_none() {
                g["color"] = json!("#7c9cff");
            }
        }
    }
}

pub fn default_settings() -> Value {
    json!({
        "opacity": 0.72,
        "size": 560,
        "autopaste": true,
        "showAtCursor": true,
        "hideOnBlur": true,
        "hotkey": "Control+Shift+Space",
        "alwaysTop": true,
        "autostart": false,
        "longPressRight": true,
        "pos": null
    })
}

pub fn default_data() -> Value {
    json!({
        "version": 1,
        "settings": default_settings(),
        "groups": [
            {
                "id": "g_write",
                "name": "写作",
                "color": "#7c9cff",
                "items": [
                    { "id": "i1", "title": "润色", "body": "请帮我润色下面这段文字，保持原意，让表达更简洁、书面、有力，并指出你改动的地方：\n\n" },
                    { "id": "i2", "title": "扩写", "body": "请把下面这段话扩写成 3 段，保留原有信息量，补充具体的例子与细节，不要加入我没有提供的事实：\n\n" },
                    { "id": "i3", "title": "缩写", "body": "请把下面这段内容压缩到原来的三分之一，保留关键结论与数字，删掉铺垫和重复：\n\n" },
                    { "id": "i4", "title": "译英", "body": "Translate the following Chinese into natural, idiomatic English. Keep technical terms accurate. Only output the translation:\n\n" },
                    { "id": "i5", "title": "起标题", "body": "为下面这篇内容起 8 个标题，要求：一个克制理性、一个带冲突感、一个具体数字式、一个提问式，其余自由发挥。不要标题党：\n\n" }
                ]
            },
            {
                "id": "g_code",
                "name": "代码",
                "color": "#59d3b0",
                "items": [
                    { "id": "i6", "title": "读代码", "body": "请逐段解释这段代码在做什么，指出它的输入、输出、副作用和潜在的坑。用中文，不要复述语法：\n\n" },
                    { "id": "i7", "title": "找 Bug", "body": "请找出这段代码里的 bug 和边界条件问题，按严重程度排序，每条给出触发条件和修复写法：\n\n" },
                    { "id": "i8", "title": "重构", "body": "请重构这段代码，目标是可读性和可测试性。保持对外行为完全一致，说明你做了什么改动、为什么：\n\n" },
                    { "id": "i9", "title": "写正则", "body": "帮我写一个正则表达式，需求是：{需求}\n\n请同时给出：正则本身、逐部分解释、3 个匹配样例、3 个不该匹配的样例。" }
                ]
            },
            {
                "id": "g_daily",
                "name": "日常",
                "color": "#f2a65a",
                "items": [
                    { "id": "i10", "title": "写邮件", "body": "帮我写一封邮件。收件人：{收件人}\n目的：{目的}\n语气要求：简洁、专业、不客套。控制在 120 字以内。" },
                    { "id": "i11", "title": "会议纪要", "body": "把下面的会议记录整理成纪要，结构为：结论 / 待办（含负责人和截止时间）/ 待定问题。没有提到的不要编：\n\n" },
                    { "id": "i12", "title": "拆任务", "body": "把下面这件事拆成可执行的步骤清单，每步控制在 30 分钟内能完成，标出依赖关系和最容易卡住的一步：\n\n" }
                ]
            }
        ]
    })
}
