#!/usr/bin/env python3
"""fake_kami_server.py — 本地伪造联网卡密验证服务器

用法:
  # HTTPS（端口和协议按抓包里的真实验证地址来）
  python3 fake_kami_server.py --config responses.json --port 443 --cert cert.pem --key key.pem

  # 纯 HTTP
  python3 fake_kami_server.py --config responses.json --port 80

  # 自测/调试
  python3 fake_kami_server.py --config responses.example.json --port 8080

配置格式 (JSON):
{
  "default": {"status": 200, "json": {"code": 0, ...}},        # 没命中规则时返回
  "rules": [
    {"name": "login", "method": "POST", "path_regex": "/login",
     "status": 200, "headers": {...}, "json": {...}},
    {"name": "hb", "path_regex": "heart", "body": "raw text"}
  ]
}
响应里可用模板变量: {{now}} {{today}} {{ts}} {{card}} {{machine}} {{body}}
（card/machine 从请求 JSON 或表单里的同名字段自动提取）
"""
import argparse
import json
import re
import ssl
import threading
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

TEMPLATE_RE = re.compile(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}")
CARD_KEYS = ["card", "kami", "key", "card_key", "cardkey", "card_no", "cardno", "cdk",
             "卡密", "卡号", "卡券"]
MACHINE_KEYS = ["machine", "machine_code", "machinecode", "machine_id", "mac", "device",
                "device_id", "deviceid", "机器码", "hardware", "uuid", "mb"]


def _now_ctx() -> dict:
    now = datetime.now()
    ts = str(int(now.timestamp()))
    return {"now": now.strftime("%Y-%m-%d %H:%M:%S"), "today": now.strftime("%Y-%m-%d"),
            "date": now.strftime("%Y-%m-%d"), "timestamp": ts, "ts": ts}


def parse_params(body: bytes) -> dict:
    txt = body.decode("utf-8", "replace")
    try:
        obj = json.loads(txt)
        if isinstance(obj, dict):
            return {str(k): v for k, v in obj.items()}
    except Exception:
        pass
    try:
        from urllib.parse import parse_qs
        return {k: v[0] for k, v in parse_qs(txt, keep_blank_values=True).items()}
    except Exception:
        return {}


def _get_ci(d: dict, names: list[str]):
    lower = {str(k).lower(): v for k, v in d.items()}
    for n in names:
        if n in d and d[n] not in ("", None):
            return d[n]
        if n.lower() in lower and lower[n.lower()] not in ("", None):
            return lower[n.lower()]
    return ""


def render(obj, ctx: dict):
    if isinstance(obj, str):
        return TEMPLATE_RE.sub(lambda m: str(ctx.get(m.group(1), m.group(0))), obj)
    if isinstance(obj, list):
        return [render(v, ctx) for v in obj]
    if isinstance(obj, dict):
        return {str(k): render(v, ctx) for k, v in obj.items()}
    return obj


def _set_header(headers: dict, key: str, value: str) -> None:
    for k in list(headers):
        if k.lower() == key.lower():
            del headers[k]
    headers[key] = value


def load_config(path) -> dict:
    cfg = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(cfg, dict):
        raise SystemExit("配置文件顶层必须是 JSON 对象")
    cfg.setdefault("default", {"status": 200, "json": {"code": 0, "msg": "ok"}})
    cfg.setdefault("rules", [])
    for r in cfg["rules"]:
        re.compile(r.get("path_regex", ".*"))
    return cfg


def pick_rule(cfg: dict, method: str, path: str, body_text: str = "") -> dict:
    for r in cfg["rules"]:
        if r.get("method") and r["method"].upper() != method.upper():
            continue
        if not re.search(r.get("path_regex", ".*"), path):
            continue
        br = r.get("body_regex")
        if br and not re.search(br, body_text):
            continue
        return r
    return cfg["default"]


def build_response(rule: dict, ctx: dict):
    status = int(rule.get("status", 200))
    headers: dict[str, str] = {}
    if "json" in rule:
        payload = json.dumps(render(rule["json"], ctx), ensure_ascii=False).encode("utf-8")
        _set_header(headers, "Content-Type", "application/json; charset=utf-8")
    elif "body" in rule:
        b = render(rule["body"], ctx)
        payload = b.encode("utf-8") if isinstance(b, str) else bytes(b)
        _set_header(headers, "Content-Type", "text/plain; charset=utf-8")
    else:
        payload = b""
    for k, v in (rule.get("headers") or {}).items():
        _set_header(headers, str(k), render(str(v), ctx))
    return status, headers, payload


def _read_chunked(rfile) -> bytes:
    chunks = []
    while True:
        line = rfile.readline(65536).strip()
        if not line:
            break
        size = int(line.split(b";", 1)[0], 16)
        if size == 0:
            while True:
                t = rfile.readline(65536)
                if t in (b"\r\n", b"\n", b""):
                    break
            break
        chunks.append(rfile.read(size))
        rfile.read(2)
    return b"".join(chunks)


def make_handler(cfg: dict, log_path=None):
    lock = threading.Lock()

    def log(line: str) -> None:
        print(line, flush=True)
        if log_path:
            with lock:
                with open(log_path, "a", encoding="utf-8") as f:
                    f.write(line + "\n")

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def _serve(self):
            if "chunked" in (self.headers.get("Transfer-Encoding") or "").lower():
                body = _read_chunked(self.rfile)
            else:
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length) if length > 0 else b""
            body_text = body.decode("utf-8", "replace")
            params = parse_params(body)
            ctx = _now_ctx()
            ctx.update({k: v for k, v in params.items() if isinstance(v, (str, int, float))})
            ctx["card"] = _get_ci(params, CARD_KEYS)
            ctx["machine"] = _get_ci(params, MACHINE_KEYS)
            ctx["body"] = body_text[:4000]

            rule = pick_rule(cfg, self.command, self.path, body_text)
            status, headers, payload = build_response(rule, ctx)
            self.send_response(status)
            for k, v in headers.items():
                self.send_header(k, v)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(payload)

            name = rule.get("name", "default")
            log(f"[{datetime.now().strftime('%H:%M:%S')}] {self.client_address[0]} "
                f"{self.command} {self.path} -> {status} ({name}) body={body_text[:300]!r}")

        do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = _serve

        def log_message(self, *args):
            pass

    return Handler


def create_server(config, host="127.0.0.1", port=443, cert=None, key=None, log_path=None):
    cfg = load_config(config) if not isinstance(config, dict) else config
    httpd = ThreadingHTTPServer((host, port), make_handler(cfg, log_path))
    httpd.daemon_threads = True
    if cert:
        if not key:
            raise SystemExit("使用 HTTPS 时必须同时提供 --key")
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(certfile=cert, keyfile=key)
        httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)
    return httpd


def main():
    ap = argparse.ArgumentParser(description="本地伪造联网卡密验证服务器")
    ap.add_argument("--config", default="responses.example.json", help="响应配置文件 (JSON)")
    ap.add_argument("--host", default="127.0.0.1", help="监听地址，默认 127.0.0.1")
    ap.add_argument("--port", type=int, default=443, help="监听端口（跟抓到的验证服务一致）")
    ap.add_argument("--cert", help="HTTPS 证书 PEM；不传则是纯 HTTP")
    ap.add_argument("--key", help="HTTPS 私钥 PEM")
    ap.add_argument("--log", help="把请求日志追加到文件")
    args = ap.parse_args()

    httpd = create_server(args.config, args.host, args.port, args.cert, args.key, args.log)
    proto = "https" if args.cert else "http"
    print(f"[*] fake kami server: {proto}://{args.host}:{args.port}  config={args.config}  (Ctrl+C 退出)",
          flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[*] bye")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
