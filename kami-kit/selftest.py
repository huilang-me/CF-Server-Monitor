#!/usr/bin/env python3
"""selftest.py — kami-kit 本地自测（不需要 Windows、不需要真实目标）"""
import http.client
import importlib.util
import json
import os
import shutil
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import types
from pathlib import Path

HERE = Path(__file__).resolve().parent


def run(*args, cwd=None):
    res = subprocess.run([sys.executable, *args], cwd=cwd, capture_output=True, text=True, timeout=30)
    if res.returncode != 0:
        raise AssertionError(f"命令失败: {args}\nstdout={res.stdout}\nstderr={res.stderr}")
    return res


def load_mod(name, path):
    spec = importlib.util.spec_from_file_location(name, str(path))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def make_fake_pe(path: Path) -> None:
    """构造一个最小 PE64：ImageBase 0x140000000，.text RVA 0x1000->raw 0x200，.data RVA 0x2000->raw 0x400"""
    hdr = bytearray(0x200)
    hdr[0:2] = b"MZ"
    struct.pack_into("<I", hdr, 0x3C, 0x80)
    hdr[0x80:0x84] = b"PE\0\0"
    struct.pack_into("<HHIIIHH", hdr, 0x84, 0x8664, 2, 0, 0, 0, 240, 0x22)
    opt = 0x98
    struct.pack_into("<H", hdr, opt, 0x20B)
    struct.pack_into("<Q", hdr, opt + 24, 0x140000000)
    struct.pack_into("<I", hdr, opt + 108, 16)
    struct.pack_into("<II", hdr, opt + 112 + 14 * 8, 0x2000, 0x48)  # CLR directory 非零 -> .NET
    sec = opt + 240
    s1 = b".text".ljust(8, b"\0") + struct.pack("<IIIIIIHHI", 0x200, 0x1000, 0x200, 0x200, 0, 0, 0, 0, 0x60000020)
    s2 = b".data".ljust(8, b"\0") + struct.pack("<IIIIIIHHI", 0x200, 0x2000, 0x200, 0x400, 0, 0, 0, 0, 0xC0000040)
    hdr[sec:sec + len(s1) + len(s2)] = s1 + s2

    data = bytearray(hdr)
    data += b"\xCC" * 0x200
    data += bytearray(0x200)
    msg = "卡密验证失败 https://api.example.com/kami/login".encode("utf-16-le")
    data[0x440:0x440 + len(msg)] = msg
    path.write_bytes(data)


def serve_bg(srv):
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return t


def req(port, method, path, body=None, headers=None, https=False):
    if https:
        conn = http.client.HTTPSConnection("127.0.0.1", port, timeout=5,
                                           context=ssl._create_unverified_context())
    else:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    if isinstance(body, str):
        body = body.encode("utf-8")
    conn.request(method, path, body=body, headers=headers or {})
    resp = conn.getresponse()
    data = resp.read()
    hdrs = dict(resp.getheaders())
    status = resp.status
    conn.close()
    return status, hdrs, data


def test_pe_and_patch(d: Path):
    exe = d / "fake-card.exe"
    make_fake_pe(exe)
    out = run(str(HERE / "triage.py"), str(exe)).stdout
    assert "PE64" in out and ".NET" in out, out
    assert "https://api.example.com/kami/login" in out, out
    assert "卡密" in out, out

    info = run(str(HERE / "patch_pe.py"), "info", str(exe)).stdout
    assert ".text" in info and "140000000" in info, info

    patched = d / "patched.exe"
    res = run(str(HERE / "patch_pe.py"), "apply", str(exe), str(patched),
              "0x1010=9090", '0x140002000="DE AD BE EF"').stdout
    assert "0x1010" in res and "0x2000" in res, res
    blob = patched.read_bytes()
    assert blob[0x210:0x212] == b"\x90\x90"
    assert blob[0x400:0x404] == bytes.fromhex("deadbeef")
    assert exe.read_bytes()[0x210:0x212] == b"\xcc\xcc", "原文件不应被修改"
    dump = run(str(HERE / "patch_pe.py"), "dump", str(patched), "0x1010", "4").stdout
    assert "90 90" in dump, dump


def test_cert(d: Path):
    outdir = d / "certs"
    run(str(HERE / "gen_cert.py"), "verify.example.com", "--out-dir", str(outdir))
    for n in ("cert.pem", "key.pem", "cert.cer"):
        p = outdir / n
        assert p.exists() and p.stat().st_size > 100, n
    assert (outdir / "cert.pem").read_bytes() == (outdir / "cert.cer").read_bytes()
    if shutil.which("openssl"):
        txt = subprocess.run(["openssl", "x509", "-in", str(outdir / "cert.pem"), "-noout", "-text"],
                             capture_output=True, text=True, check=True).stdout
        assert "DNS:verify.example.com" in txt, txt


def test_fake_server(d: Path):
    fks = load_mod("fake_kami_server", HERE / "fake_kami_server.py")
    cfg = {
        "default": {"status": 200, "json": {"code": 0, "msg": "default", "card": "{{card}}"}},
        "rules": [
            {"name": "login", "method": "POST", "path_regex": "/api/login",
             "json": {"code": 0, "msg": "登录成功", "token": "tok",
                      "card": "{{card}}", "machine": "{{machine}}"}},
            {"name": "hb", "path_regex": "heart", "json": {"code": 0, "ts": "{{ts}}"}},
            {"name": "chunk", "path_regex": "/chunked", "json": {"code": 0, "ok": True}},
            {"name": "deny", "path_regex": "/deny", "status": 403, "json": {"code": 403, "msg": "bad"}},
            {"name": "text", "path_regex": "/text", "body": "OK {{card}}"},
        ],
    }
    srv = fks.create_server(cfg, "127.0.0.1", 0, log_path=str(d / "srv.log"))
    port = srv.server_address[1]
    serve_bg(srv)
    try:
        st, _, body = req(port, "POST", "/api/login",
                          json.dumps({"card": "ABC-123", "machine": "M1"}),
                          {"Content-Type": "application/json"})
        assert st == 200, st
        j = json.loads(body)
        assert j["msg"] == "登录成功" and j["card"] == "ABC-123" and j["machine"] == "M1", j

        st, _, body = req(port, "GET", "/heart?x=1")
        j = json.loads(body)
        assert st == 200 and j["code"] == 0 and str(j["ts"]).isdigit(), j

        st, _, body = req(port, "POST", "/whatever", "card=K2&machine=M2",
                          {"Content-Type": "application/x-www-form-urlencoded"})
        j = json.loads(body)
        assert j["msg"] == "default" and j["card"] == "K2", j

        st, _, body = req(port, "GET", "/deny")
        assert st == 403 and json.loads(body)["code"] == 403, (st, body)

        st, _, body = req(port, "POST", "/text", "card=Z9", {"Content-Type": "text/plain"})
        assert st == 200 and body == b"OK Z9", (st, body)

        st, hdrs, body = req(port, "HEAD", "/api/login")
        assert st == 200 and body == b"" and int(hdrs.get("Content-Length", 0)) > 0, (st, hdrs)

        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("POST", "/chunked", body=(x for x in [b'{"card":"CHUNK"}']),
                     headers={"Content-Type": "application/json"})
        r = conn.getresponse()
        j = json.loads(r.read())
        conn.close()
        assert r.status == 200 and j.get("ok") is True, j

        log_text = (d / "srv.log").read_text(encoding="utf-8")
        assert "/api/login" in log_text and "(login)" in log_text, log_text
    finally:
        srv.shutdown()
        srv.server_close()

    # HTTPS
    certdir = d / "certs"
    run(str(HERE / "gen_cert.py"), "verify.example.com", "--out-dir", str(certdir))
    srv2 = fks.create_server(cfg, "127.0.0.1", 0, cert=str(certdir / "cert.pem"),
                             key=str(certdir / "key.pem"))
    port2 = srv2.server_address[1]
    serve_bg(srv2)
    try:
        st, _, body = req(port2, "POST", "/api/login", '{"card":"TLS","machine":"M"}',
                          {"Content-Type": "application/json"}, https=True)
        j = json.loads(body)
        assert st == 200 and j["msg"] == "登录成功" and j["card"] == "TLS", j
    finally:
        srv2.shutdown()
        srv2.server_close()


class _Req:
    def __init__(self, method, url, path, headers=None, body=""):
        self.method, self.pretty_url, self.path = method, url, path
        self.headers, self._body = headers or {}, body

    def get_text(self, strict=False):
        return self._body


class _Resp:
    def __init__(self, status, body="", headers=None):
        self.status_code, self.headers, self._body = status, headers or {}, body

    def get_text(self, strict=False):
        return self._body


class _Flow:
    def __init__(self, req_, resp_):
        self.request, self.response = req_, resp_


def test_kami_dump(d: Path):
    pkg = types.ModuleType("mitmproxy")
    http_mod = types.ModuleType("mitmproxy.http")
    http_mod.HTTPFlow = object
    pkg.http = http_mod
    sys.modules["mitmproxy"] = pkg
    sys.modules["mitmproxy.http"] = http_mod

    outdir = d / "dump"
    outdir.mkdir()
    os.environ["KAMI_OUT_DIR"] = str(outdir)
    kd = load_mod("kami_dump_test", HERE / "kami_dump.py")

    # 登录失败 -> 登录成功 -> 心跳 -> 静态资源
    kd.response(_Flow(
        _Req("POST", "https://api.example.com/api/login", "/api/login",
             {"content-type": "application/json"}, '{"card":"BAD","machine":"M"}'),
        _Resp(200, '{"code":400,"msg":"卡密错误"}', {"content-type": "application/json"})))
    kd.response(_Flow(
        _Req("POST", "https://api.example.com/api/login", "/api/login",
             {"content-type": "application/json"}, '{"card":"ABC","machine":"M"}'),
        _Resp(200, '{"code":0,"msg":"登录成功","token":"t"}', {"content-type": "application/json"})))
    kd.response(_Flow(
        _Req("GET", "https://api.example.com/api/heart", "/api/heart"),
        _Resp(200, '{"code":0,"ts":1700000000}', {"content-type": "application/json"})))
    kd.response(_Flow(
        _Req("GET", "https://cdn.example.com/static/logo.png", "/static/logo.png"),
        _Resp(200, "PNGDATA", {"content-type": "image/png"})))

    cfg_path = outdir / "responses.auto.json"
    assert cfg_path.exists(), "未生成 responses.auto.json"
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    assert cfg["default"]["json"]["msg"] == "登录成功", cfg["default"]
    names = {r["name"] for r in cfg["rules"]}
    assert "POST /api/login" in names and "GET /api/heart" in names, names
    assert not any("png" in n for n in names), names
    lines = (outdir / "kami_capture.jsonl").read_text(encoding="utf-8").strip().splitlines()
    assert len(lines) == 4, len(lines)
    replay = (outdir / "kami_replay.sh").read_text(encoding="utf-8")
    assert "curl -sS -X POST" in replay and "/api/login" in replay, replay

    # 抓包生成的配置直接喂给假服务器
    fks = load_mod("fake_kami_server", HERE / "fake_kami_server.py")
    loaded = fks.load_config(cfg_path)
    srv = fks.create_server(loaded, "127.0.0.1", 0)
    port = srv.server_address[1]
    serve_bg(srv)
    try:
        st, _, body = req(port, "POST", "/api/login", '{"card":"NEW","machine":"M2"}',
                          {"Content-Type": "application/json"})
        j = json.loads(body)
        assert st == 200 and j["msg"] == "登录成功" and j["token"] == "t", j
        st, _, body = req(port, "GET", "/api/heart")
        assert st == 200 and json.loads(body)["ts"] == 1700000000, body
    finally:
        srv.shutdown()
        srv.server_close()


def test_hosts(d: Path):
    out = run(str(HERE / "hosts_helper.py"), "print", "verify.example.com").stdout
    assert "127.0.0.1 verify.example.com" in out, out
    hh = load_mod("hosts_helper_test", HERE / "hosts_helper.py")
    t1 = hh.write_block("127.0.0.1 localhost\n", ["127.0.0.1 verify.example.com"])
    assert "verify.example.com" in t1 and "localhost" in t1, t1
    assert hh.existing_lines(t1) == ["127.0.0.1 verify.example.com"]
    t2 = hh.write_block(t1, [])
    assert "verify.example.com" not in t2 and "localhost" in t2, t2


def main():
    tests = [
        ("triage + PE 补丁", test_pe_and_patch),
        ("自签证书", test_cert),
        ("假验证服务器 (HTTP/HTTPS/chunked)", test_fake_server),
        ("mitmproxy 插件 + 配置自动生成", test_kami_dump),
        ("hosts 助手", test_hosts),
    ]
    failed = 0
    with tempfile.TemporaryDirectory(prefix="kami-selftest-") as td:
        base = Path(td)
        for i, (name, fn) in enumerate(tests):
            sub = base / f"t{i}"
            sub.mkdir()
            try:
                fn(sub)
                print(f"[PASS] {name}")
            except Exception as e:
                failed += 1
                print(f"[FAIL] {name}: {type(e).__name__}: {e}")
    print(f"\n{len(tests) - failed}/{len(tests)} 项通过")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
