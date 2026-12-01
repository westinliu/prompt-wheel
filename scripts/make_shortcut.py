# -*- coding: utf-8 -*-
"""用 ctypes 调 IShellLink 在桌面创建快捷方式（避开 PowerShell 的 COM 限制）。"""
import ctypes
import ctypes.wintypes as wt
import os
import sys

ole32 = ctypes.oledll.ole32
ole32.CoInitialize(None)


class GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", wt.DWORD),
        ("Data2", wt.WORD),
        ("Data3", wt.WORD),
        ("Data4", ctypes.c_ubyte * 8),
    ]


def guid(s):
    g = GUID()
    ole32.CLSIDFromString(ctypes.c_wchar_p(s), ctypes.byref(g))
    return g


CLSID_ShellLink = guid("{00021401-0000-0000-C000-000000000046}")
IID_IShellLinkW = guid("{000214F9-0000-0000-C000-000000000046}")
IID_IPersistFile = guid("{0000010B-0000-0000-C000-000000000046}")

pShellLink = ctypes.c_void_p()
hr = ole32.CoCreateInstance(
    ctypes.byref(CLSID_ShellLink),
    None,
    1,  # CLSCTX_INPROC_SERVER
    ctypes.byref(IID_IShellLinkW),
    ctypes.byref(pShellLink),
)
if hr != 0:
    sys.exit("CoCreateInstance 失败 hr=0x%08X" % (hr & 0xFFFFFFFF))


def vt(ptr, idx, restype, *argtypes):
    """取 vtable 第 idx 个方法，并声明参数类型"""
    vtable = ctypes.cast(ptr, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0]
    proto = ctypes.WINFUNCTYPE(restype, ctypes.c_void_p, *argtypes)
    return proto(vtable[idx])


target = r"G:\alllist\2026-11-23右键prompt提示词\dist\提示词轮盘.exe"
workdir = os.path.dirname(target)
lnk = os.path.join(os.path.expanduser("~"), "Desktop", "提示词轮盘.lnk")

# SetPath(3 号索引是 GetPath，20 是 SetPath)
vt(pShellLink, 20, ctypes.HRESULT, ctypes.c_wchar_p, wt.DWORD)(pShellLink, target, 0)
vt(pShellLink, 9, ctypes.HRESULT, ctypes.c_wchar_p)(pShellLink, workdir)
vt(pShellLink, 7, ctypes.HRESULT, ctypes.c_wchar_p)(pShellLink, "轮盘式提示词管理器")
vt(pShellLink, 17, ctypes.HRESULT, ctypes.c_wchar_p, ctypes.c_int)(pShellLink, target, 0)

# QueryInterface -> IPersistFile
pPersist = ctypes.c_void_p()
vt(pShellLink, 0, ctypes.HRESULT, ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p))(
    pShellLink, ctypes.byref(IID_IPersistFile), ctypes.byref(pPersist)
)
# IPersistFile::Save(6)
vt(pPersist, 6, ctypes.HRESULT, ctypes.c_wchar_p, wt.BOOL)(pPersist, lnk, True)
vt(pPersist, 2, ctypes.c_ulong)(pPersist)
vt(pShellLink, 2, ctypes.c_ulong)(pShellLink)

print("OK" if os.path.exists(lnk) else "FAILED", lnk)
if os.path.exists(lnk):
    print("size", os.path.getsize(lnk))
