#!/usr/bin/env python3
"""hosts_helper.py — 把验证域名指到 127.0.0.1

用法:
  python3 hosts_helper.py print  verify.example.com    # 只打印要加的行
  python3 hosts_helper.py apply  verify.example.com    # 写入 hosts（需要管理员权限）
  python3 hosts_helper.py remove                       # 移除本工具写入的映射
"""
import argparse
import os
import sys
from pathlib import Path

BEGIN = "# kami-kit begin"
END = "# kami-kit end"


def hosts_path() -> Path:
    if os.name == "nt":
        return Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "drivers" / "etc" / "hosts"
    return Path("/etc/hosts")


def is_admin() -> bool:
    if os.name == "nt":
        import ctypes
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    return hasattr(os, "geteuid") and os.geteuid() == 0


def existing_lines(text: str) -> list[str]:
    out, inside = [], False
    for ln in text.splitlines():
        s = ln.strip()
        if s == BEGIN:
            inside = True
            continue
        if s == END:
            inside = False
            continue
        if inside and s:
            out.append(s)
    return out


def write_block(text: str, lines: list[str]) -> str:
    out, skipping = [], False
    for ln in text.splitlines():
        s = ln.strip()
        if s == BEGIN:
            skipping = True
            continue
        if s == END:
            skipping = False
            continue
        if not skipping:
            out.append(ln)
    if lines:
        out += [BEGIN, *lines, END]
    return "\n".join(out) + "\n"


def main():
    ap = argparse.ArgumentParser(description="hosts 映射助手")
    ap.add_argument("cmd", choices=["print", "apply", "remove"])
    ap.add_argument("domain", nargs="?")
    ap.add_argument("--ip", default="127.0.0.1")
    args = ap.parse_args()
    p = hosts_path()

    if args.cmd == "print":
        if not args.domain:
            sys.exit("用法: hosts_helper.py print <domain>")
        print(f"[*] hosts 文件: {p}")
        print(f"[*] 追加这一行（需要管理员权限）:\n{args.ip} {args.domain}")
        print(f"[*] 或者直接运行: python3 hosts_helper.py apply {args.domain}")
        return

    if not is_admin():
        sys.exit("[-] 需要管理员权限：Windows 用管理员 PowerShell/CMD 运行；macOS/Linux 加 sudo")

    text = p.read_text(encoding="utf-8", errors="replace") if p.exists() else ""
    lines = existing_lines(text)
    if args.cmd == "apply":
        if not args.domain:
            sys.exit("用法: hosts_helper.py apply <domain>")
        # 同一个域名覆盖旧映射，不同域名保留（登录和心跳可能在不同域名）
        lines = [ln for ln in lines if ln.split()[-1] != args.domain]
        lines.append(f"{args.ip} {args.domain}")
    else:
        lines = []
    new = write_block(text, lines)
    p.write_text(new, encoding="utf-8", errors="replace")
    print(f"[+] 已更新 {p}: " + (f"{args.ip} {args.domain}" if args.cmd == "apply" else "已移除 kami-kit 映射"))
    if os.name == "nt":
        print("[*] 刷新 DNS: ipconfig /flushdns")
    else:
        print("[*] 刷新 DNS: sudo dscacheutil -flushcache（可选）")


if __name__ == "__main__":
    main()
