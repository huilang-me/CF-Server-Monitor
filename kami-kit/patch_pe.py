#!/usr/bin/env python3
"""patch_pe.py — PE 的 RVA/VA 与文件偏移换算 + 静态字节补丁

用法:
  python3 patch_pe.py info  target.exe
  python3 patch_pe.py dump  target.exe 0x1234 [长度]
  python3 patch_pe.py apply target.exe target.patched.exe 0x1234=9090 0x1250="E9 0B 00 00 00"

地址默认按 RVA；数值 >= ImageBase 时自动按 VA（x64dbg 里的地址）处理。
HEX 支持空格、连续写法。输出文件必须和输入不同名，原文件保留作备份。
"""
import re
import struct
import sys
from pathlib import Path


def parse_pe(data: bytes) -> dict:
    if len(data) < 0x40 or data[:2] != b"MZ":
        raise ValueError("不是 MZ/PE 文件")
    e = struct.unpack_from("<I", data, 0x3C)[0]
    if data[e:e + 4] != b"PE\0\0":
        raise ValueError("不是 PE 文件")
    _, nsec = struct.unpack_from("<HH", data, e + 4)
    opt_size = struct.unpack_from("<H", data, e + 20)[0]
    opt = e + 24
    magic = struct.unpack_from("<H", data, opt)[0]
    if magic not in (0x10B, 0x20B):
        raise ValueError(f"未知 optional header magic: 0x{magic:x}")
    is64 = magic == 0x20B
    image_base = struct.unpack_from("<Q" if is64 else "<I", data, opt + 24)[0]
    sections, sec = [], opt + opt_size
    for i in range(nsec):
        off = sec + i * 40
        name = data[off:off + 8].rstrip(b"\0").decode("latin-1", "replace")
        vsize, vaddr, rsize, rptr = struct.unpack_from("<IIII", data, off + 8)
        sections.append({"name": name, "vsize": vsize, "vaddr": vaddr, "rsize": rsize, "rptr": rptr})
    return {"is64": is64, "image_base": image_base, "sections": sections}


def to_rva(pe: dict, addr: int) -> int:
    return addr - pe["image_base"] if addr >= pe["image_base"] else addr


def rva_to_off(pe: dict, rva: int) -> int:
    for s in pe["sections"]:
        size = max(s["vsize"], s["rsize"])
        if s["vaddr"] <= rva < s["vaddr"] + size:
            delta = rva - s["vaddr"]
            if delta >= s["rsize"]:
                raise ValueError(f"RVA 0x{rva:x} 在节 {s['name']} 的未初始化区域，没有对应的文件数据")
            return s["rptr"] + delta
    raise ValueError(f"RVA 0x{rva:x} 不在任何节内")


def parse_addr(pe: dict, s: str) -> int:
    return to_rva(pe, int(s, 0))


def parse_hex(s: str) -> bytes:
    cleaned = re.sub(r"[^0-9a-fA-F]", "", s)
    if not cleaned or len(cleaned) % 2:
        raise ValueError(f"无效 HEX 字节串: {s!r}")
    return bytes.fromhex(cleaned)


def cmd_info(path: str) -> None:
    data = Path(path).read_bytes()
    pe = parse_pe(data)
    print(f"[*] PE{'64' if pe['is64'] else '32'}  ImageBase=0x{pe['image_base']:x}")
    print(f"{'节名':<10} {'RVA':>12} {'VSize':>12} {'RawPtr':>12} {'RawSize':>12}")
    for s in pe["sections"]:
        print(f"{s['name']:<10} 0x{s['vaddr']:08x}   0x{s['vsize']:08x}   0x{s['rptr']:08x}   0x{s['rsize']:08x}")


def cmd_dump(path: str, addr: str, length: int) -> None:
    data = Path(path).read_bytes()
    pe = parse_pe(data)
    rva = parse_addr(pe, addr)
    off = rva_to_off(pe, rva)
    chunk = data[off:off + length]
    print(f"[*] RVA 0x{rva:x} -> 文件偏移 0x{off:x} ({len(chunk)} 字节)")
    for i in range(0, len(chunk), 16):
        row = chunk[i:i + 16]
        txt = "".join(chr(b) if 32 <= b < 127 else "." for b in row)
        print(f"0x{off + i:08x}  {row.hex(' '):<47}  {txt}")


def cmd_apply(src: str, dst: str, patches: list[str]) -> None:
    if Path(src).resolve() == Path(dst).resolve():
        raise SystemExit("[-] 输出文件不能和输入同名（保留原文件备份）")
    data = bytearray(Path(src).read_bytes())
    pe = parse_pe(data)
    for item in patches:
        if "=" not in item:
            raise SystemExit(f"[-] 补丁格式应为 RVA=HEX: {item}")
        addr, hexs = item.split("=", 1)
        rva = parse_addr(pe, addr)
        off = rva_to_off(pe, rva)
        patch = parse_hex(hexs)
        if off + len(patch) > len(data):
            raise SystemExit("[-] 补丁超出文件范围")
        before = bytes(data[off:off + len(patch)])
        data[off:off + len(patch)] = patch
        print(f"[+] RVA 0x{rva:x} (文件偏移 0x{off:x}): {before.hex(' ')} -> {patch.hex(' ')}")
    Path(dst).write_bytes(data)
    print(f"[+] 已写出: {dst}")


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    cmd = sys.argv[1]
    if cmd == "info" and len(sys.argv) == 3:
        cmd_info(sys.argv[2])
    elif cmd == "dump" and len(sys.argv) in (4, 5):
        length = int(sys.argv[4], 0) if len(sys.argv) == 5 else 32
        cmd_dump(sys.argv[2], sys.argv[3], length)
    elif cmd == "apply" and len(sys.argv) >= 5:
        cmd_apply(sys.argv[2], sys.argv[3], sys.argv[4:])
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
