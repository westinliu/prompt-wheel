# 提示词轮盘 PromptWheel

[GitHub](https://github.com/westinliu/prompt-wheel) · [Gitee](https://gitee.com/lszwangchending/prompt-wheel) · [下载](https://github.com/westinliu/prompt-wheel/releases)

![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue)

![提示词轮盘](docs/screenshot.png)

一个常驻 Windows 的半透明提示词速填轮盘：按一次快捷键，鼠标位置弹出轮盘，点一下就把预设的提示词粘到刚才那个窗口里。

做这个是为了少来回切窗口、少重复粘贴常驻的那几句话。

## 功能

- **全局快捷键呼出**：默认 `Ctrl + Shift + Space`，可改成 `Ctrl / Alt / Shift / Win` 加任意主键
- **轮盘分组**：外圈是分组，内圈是条目，条目多了自动按角度分配，点哪个贴哪个
- **点完直接粘贴**：收起轮盘后把焦点还给原窗口，自动发出 `Ctrl + V`（可在设置里关掉，只复制不粘贴）
- **外观可调**：轮盘尺寸 360–860 连续可调，底板不透明度 15%–100%
- **拖动摆位**：拖中心圆挪窗口，松手记住位置
- **托盘常驻**：托盘菜单可显示/隐藏、打开数据文件、打开数据目录、退出
- **数据全在本地**：一个 JSON 文件，不联网、不上传

## 系统要求

- Windows 10 / 11（x64）
- 依赖 WebView2 运行时（Win11 自带；Win10 若缺失，装一下微软的 Evergreen Runtime）

## 下载与运行

到 Releases 里下 `提示词轮盘.exe`，双击即可，免安装。

第一次启动后：

1. 轮盘默认不显示，用快捷键呼出，或用托盘图标的「显示轮盘」
2. 点右上角齿轮进设置，改尺寸、透明度、快捷键
3. 里外两圈都可以编辑：右键分组/条目可以改名、改颜色、改内容、删除

数据文件位置：

```
%APPDATA%\com.shuozi.promptwheel\prompts.json
```

换机器时直接把这个文件拷过去就行。

## 从源码构建

需要 Node.js 18+、Rust stable、以及 Visual Studio 的 C++ 生成工具。

```bash
npm install
npm run tauri build
```

产物在 `src-tauri/target/release/PromptWheel.exe`。

## 许可证

本项目采用 **GNU General Public License v3.0**（GPL-3.0）。

Copyright (C) 2026 硕子

简单说：

- ✅ 可以自由使用、修改、分发，商用也可以
- ✅ 分发时必须附上完整源码，并且衍生作品同样以 GPL-3.0 授权
- ❌ 不能把改过的版本做成闭源产品发布（这正是选 GPL 的原因）
- ❌ 不能给下游附加额外限制，也不能转成更宽松的协议

如果你要把它集成进闭源产品，唯一的办法是联系作者单独取得授权。

完整条款见 [LICENSE](LICENSE)，以英文原文为准。

## 第三方组件

- [Tauri](https://tauri.app/)（MIT / Apache-2.0）
- WebView2（微软，随系统分发）

完整依赖与许可证清单见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。各自遵循其原有许可证，不受本项目许可证影响。
