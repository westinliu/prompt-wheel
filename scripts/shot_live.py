"""连上正在运行的轮盘，截一张图（轮盘 / 设置面板各有），并打印面板尺寸"""
import base64
import ctypes
import json
import os
import subprocess
import sys
import time
import urllib.request

import websocket

u = ctypes.windll.user32
DET = 0x00000008 | 0x00000200
APP = r"dist\提示词轮盘.exe"
PORT = 9224
OUT = sys.argv[1] if len(sys.argv) > 1 else "_live.png"


def targets():
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=2) as r:
            return [t for t in json.load(r) if t.get("type") == "page"]
    except Exception:
        return []


env = dict(os.environ)
env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = f"--remote-debugging-port={PORT}"
if not u.FindWindowW(None, "提示词轮盘"):
    subprocess.Popen([APP], creationflags=DET, close_fds=True, env=env)
for _ in range(200):
    time.sleep(0.05)
    if targets():
        break
    if u.FindWindowW(None, "提示词轮盘") and _ > 40:
        pass

ts = []
for _ in range(60):
    ts = targets()
    if ts:
        break
    time.sleep(0.1)
if not ts:
    print("没拿到调试口")
    sys.exit(1)

ws = websocket.create_connection(ts[0]["webSocketDebuggerUrl"], timeout=8)
_id = [0]


def cmd(method, params=None):
    _id[0] += 1
    ws.send(json.dumps({"id": _id[0], "method": method, "params": params or {}}))
    while True:
        m = json.loads(ws.recv())
        if m.get("id") == _id[0]:
            return m.get("result", {})


def ev(expr):
    r = cmd("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True})
    if "exceptionDetails" in r:
        return {"__err": r["exceptionDetails"].get("text")}
    return r.get("result", {}).get("value")


def shot(path):
    r = cmd("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": False})
    open(path, "wb").write(base64.b64decode(r["data"]))
    print("saved", path)


time.sleep(1.5)
cmd("Page.enable")
print("视口:", ev("({w:innerWidth,h:innerHeight})"))
shot(OUT)

ev("openSettings()")
time.sleep(0.9)
print("面板尺寸:", ev("""(() => {
  const c = document.querySelector('.card.wide');
  if (!c) return 'no card';
  const r = c.getBoundingClientRect();
  const sl = document.getElementById('st-size');
  const pv = document.querySelector('.size-prev');
  return {card:[Math.round(r.width),Math.round(r.height)], win:[innerWidth,innerHeight],
          slider: sl ? sl.value : null, prev: pv ? getComputedStyle(pv).width : null};
})()"""))
shot(OUT.replace(".png", "-settings.png"))
ws.close()
