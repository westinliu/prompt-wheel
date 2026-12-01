"""生成 README 用的演示截图。

不修改用户真实数据：启动应用后，通过调试口把演示提示词注入页面内存再截图。
用法：python scripts/make-readme-shot.py
输出：docs/screenshot.png
"""
import base64
import json
import os
import subprocess
import sys
import time
import urllib.request

import websocket
from PIL import Image

APP = os.path.join("dist", "提示词轮盘.exe")
PORT = 9260
RAW = "_shot_raw.png"
OUT = os.path.join("docs", "screenshot.png")
SIZE = 560

DEMO_GROUPS = [
    {"id": "g1", "name": "写作", "color": "#7c9cff", "items": [
        {"id": "g1-1", "title": "润色文字", "body": "帮我润色下面这段文字，保持原意，让表达更自然：\n"},
        {"id": "g1-2", "title": "压缩一半", "body": "把下面这段内容压缩到原来的一半长度，去掉重复和铺垫：\n"},
        {"id": "g1-3", "title": "改正式些", "body": "把下面这段话改成适合工作邮件使用的正式表达：\n"},
    ]},
    {"id": "g2", "name": "代码", "color": "#5ad1a5", "items": [
        {"id": "g2-1", "title": "解释代码", "body": "逐行解释下面这段代码在做什么，指出关键设计：\n"},
        {"id": "g2-2", "title": "找 bug", "body": "检查下面这段代码的边界条件和异常路径，指出可能出错的地方：\n"},
        {"id": "g2-3", "title": "补个测试", "body": "为下面这个函数写单元测试，覆盖正常分支和边界情况：\n"},
    ]},
    {"id": "g3", "name": "学习", "color": "#c58bff", "items": [
        {"id": "g3-1", "title": "通俗解释", "body": "用大白话解释这个概念，尽量举生活中的例子：\n"},
        {"id": "g3-2", "title": "出五道题", "body": "根据下面的内容出 5 道由浅入深的练习题，先不要给答案：\n"},
        {"id": "g3-3", "title": "总结要点", "body": "把下面的内容总结成不超过 8 条要点，每条一行：\n"},
    ]},
    {"id": "g4", "name": "日常", "color": "#ffab5e", "items": [
        {"id": "g4-1", "title": "整理清单", "body": "把下面这段杂乱的内容整理成待办清单，按优先级排序：\n"},
        {"id": "g4-2", "title": "列个计划", "body": "根据下面的目标列一个可执行的计划，拆到每周：\n"},
        {"id": "g4-3", "title": "译成英文", "body": "把下面这段翻译成地道的英文，保留专业术语：\n"},
    ]},
]


def targets():
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=2) as r:
            return [t for t in json.load(r) if t.get("type") == "page"]
    except Exception:
        return []


def capture():
    subprocess.run(["taskkill", "/F", "/IM", "提示词轮盘.exe"], capture_output=True)
    time.sleep(1.2)
    env = dict(os.environ)
    env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = f"--remote-debugging-port={PORT}"
    subprocess.Popen([APP], creationflags=0x00000008 | 0x00000200, close_fds=True, env=env)

    ts = []
    for _ in range(200):
        time.sleep(0.15)
        ts = targets()
        if ts:
            break
    if not ts:
        raise RuntimeError("没拿到调试口")

    ws = websocket.create_connection(ts[0]["webSocketDebuggerUrl"], timeout=10)
    i = [0]

    def cmd(method, params=None):
        i[0] += 1
        ws.send(json.dumps({"id": i[0], "method": method, "params": params or {}}))
        while True:
            m = json.loads(ws.recv())
            if m.get("id") == i[0]:
                return m.get("result", {})

    def ev(expr):
        r = cmd("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True})
        if "exceptionDetails" in r:
            print("JS 错误:", r["exceptionDetails"].get("text"))
        return r.get("result", {}).get("value")

    # 等前端把数据加载完
    for _ in range(80):
        if ev("!!(window.S && S.data && S.data.settings)"):
            break
        time.sleep(0.2)

    payload = json.dumps(DEMO_GROUPS, ensure_ascii=False)
    ev(f"S.data.groups = {payload}; S.data.settings.size = {SIZE};"
       f" applyGeometry({SIZE}, {SIZE}); render(); 1")
    ev(f"window.__TAURI__.core.invoke('set_wheel_size', {{ size: {SIZE} }}).catch(()=>0)")
    time.sleep(0.8)

    n = 0
    for _ in range(40):
        n = ev("document.querySelectorAll('#sectors .node').length") or 0
        if n >= len(DEMO_GROUPS):
            break
        time.sleep(0.2)
    print("渲染节点数:", n)
    if not n:
        raise RuntimeError("轮盘没有渲染出节点")

    time.sleep(0.8)
    cmd("Page.enable")
    r = cmd("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": False, "omitBackground": True})
    open(RAW, "wb").write(base64.b64decode(r["data"]))
    ws.close()
    subprocess.run(["taskkill", "/F", "/IM", "提示词轮盘.exe"], capture_output=True)
    print("原始截图:", RAW)


def compose():
    im = Image.open(RAW).convert("RGBA")
    w, h = im.size
    pad = int(w * 0.09)
    W = w + pad * 2
    bg = Image.new("RGB", (W, W))
    px = bg.load()
    cx = cy = W / 2
    maxd = (W / 2) * 1.42
    for y in range(W):
        for x in range(W):
            d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
            t = min(1.0, d / maxd)
            px[x, y] = (int(28 - 14 * t), int(30 - 15 * t), int(42 - 21 * t))
    bg = bg.convert("RGBA")
    bg.alpha_composite(im, (pad, pad))
    os.makedirs("docs", exist_ok=True)
    bg.convert("RGB").save(OUT, "PNG", optimize=True)
    print("输出:", OUT, bg.size)


if __name__ == "__main__":
    capture()
    if os.path.exists(RAW):
        compose()
