#!/usr/bin/env python3
"""triage.py — 卡密软件快速判型（只依赖标准库）
用法: python3 triage.py <目标.exe>
"""
import re, struct, sys
from pathlib import Path

ASCII_RE = re.compile(rb"[\x20-\x7e]{4,}")
URL_RE = re.compile(r"https?://[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]{4,160}")
U16_RE = re.compile(r"[ -~　-〿一-鿿＀-￯]{3,}")
KW = ["卡密", "授权", "到期", "过期", "试用", "验证", "注册", "机器码", "登录", "解绑", "续费",
      "充值", "激活", "license", "activation", "expired", "trial", "machine", "heart", "token"]

PACKERS = {
    "upx": "UPX 壳 → upx -d 解壳", ".vmp": "VMProtect", "vmp": "VMProtect",
    "themida": "Themida/WinLicense", ".enigma": "Enigma Protector", "enigma": "Enigma Protector",
    ".aspack": "ASPack", ".adata": "ASPack", "pec1": "PECompact", "pec2": "PECompact",
    ".petite": "Petite", ".mpress": "MPRESS", ".obsidium": "Obsidium",
}


def pe_info(data):
    if len(data) < 0x40 or data[:2] != b"MZ":
        return None
    e = struct.unpack_from("<I", data, 0x3C)[0]
    if data[e:e + 4] != b"PE\0\0":
        return None
    machine, nsec = struct.unpack_from("<HH", data, e + 4)
    opt_size = struct.unpack_from("<H", data, e + 20)[0]
    opt = e + 24
    is64 = struct.unpack_from("<H", data, opt)[0] == 0x20B
    dd = opt + (112 if is64 else 96)
    clr = False
    if opt_size >= (112 if is64 else 96) + 15 * 8:
        _, clr_size = struct.unpack_from("<II", data, dd + 14 * 8)
        clr = clr_size != 0
    secs, sec = [], opt + opt_size
    for i in range(nsec):
        off = sec + i * 40
        name = data[off:off + 8].rstrip(b"\0").decode("latin-1", "replace")
        _, _, rsize, _ = struct.unpack_from("<IIII", data, off + 8)
        secs.append((name, rsize))
    return {"machine": machine, "is64": is64, "clr": clr, "sections": secs}


def scan_strings(data):
    asc = [s.decode("latin-1") for s in ASCII_RE.findall(data)]
    u16 = []
    for raw in (data, data[1:]):
        txt = raw.decode("utf-16-le", errors="ignore")
        u16 += U16_RE.findall(txt)
    return asc, u16


def main(path):
    data = Path(path).read_bytes()
    print(f"[*] 文件: {path}  ({len(data):,} 字节)")
    pe = pe_info(data)
    asc, u16 = scan_strings(data)
    joined = "\n".join(asc + u16)
    if pe:
        print(f"[*] PE{'64' if pe['is64'] else '32'}  machine=0x{pe['machine']:04x}  "
              f"sections={[n for n, _ in pe['sections']]}")
        hints = []
        if pe["clr"] or "mscoree.dll" in joined:
            hints.append(".NET 程序 → dnSpyEx / ILSpy 反编译, dnlib 改 IL")
        low = {n.lower() for n, _ in pe["sections"]}
        for key, desc in PACKERS.items():
            if any(key in n for n in low):
                hints.append(f"壳/保护: {desc}")
        for tag, desc in [("krnln", "易语言"), ("Embarcadero", "Delphi"), ("Borland", "Delphi"),
                          ("MSVBVM60", "VB6"), ("pyi-windows-manifest", "PyInstaller"),
                          ("app.asar", "Electron"), ("Inno Setup", "Inno Setup 安装包"),
                          ("Nullsoft", "NSIS 安装包"), ("AU3!EA06", "AutoIt"),
                          ("Go build ID", "Go"), ("rust_eh_personality", "Rust")]:
            if tag in joined:
                hints.append(f"语言/打包: {desc}")
        print("[*] 判型:", " | ".join(dict.fromkeys(hints)) if hints else "普通原生程序 (C/C++ 等)")
    else:
        print("[*] 非 PE (ELF/Mach-O/脚本/压缩包)")
    urls = sorted(set(URL_RE.findall("\n".join(asc)) + URL_RE.findall("\n".join(u16))))
    print(f"[*] URL ({len(urls)}):")
    for u in urls[:40]:
        print("    ", u[:160])
    hits = [k for k in KW if re.search(re.escape(k), joined, re.I)]
    print("[*] 关键词命中:", ", ".join(hits) if hits else "无")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("用法: python3 triage.py <目标.exe>")
    main(sys.argv[1])
