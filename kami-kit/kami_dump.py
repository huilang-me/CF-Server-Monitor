#!/usr/bin/env python3
"""kami_dump.py — mitmproxy 抓包插件：记录流量 + 自动生成假服务器响应配置

用法（在保存结果的目录里执行）:
  mitmdump -p 8080 -s /path/to/kami_dump.py
  mitmdump -p 8080 -s /path/to/kami_dump.py -w kami.flows

生成文件（默认当前目录，可用环境变量 KAMI_OUT_DIR 改）:
  kami_capture.jsonl   所有接口请求/响应原文
  kami_replay.sh       每条 POST/PUT 对应的 curl 重放命令
  responses.auto.json  可直接给 fake_kami_server.py --config 使用的响应模板

用一张有效卡密（试用卡/月卡）登录一次，插件就会把所有验证接口
（登录、心跳、卡密信息等）的成功响应镜像成假服务器配置。
"""
from __future__ import annotations

import json
import os
import re
import shlex
import threading
from datetime import datetime
from pathlib import Path

from mitmproxy import http

OUT_DIR = Path(os.environ.get("KAMI_OUT_DIR", "."))
JSONL = OUT_DIR / "kami_capture.jsonl"
REPLAY = OUT_DIR / "kami_replay.sh"
CONFIG = OUT_DIR / "responses.auto.json"

API_KEYS = ("login", "card", "kami", "auth", "verify", "active", "heart", "check",
            "token", "vip", "user", "member", "pay", "order", "license", "cdkey")
SKIP_EXT = (".js", ".css", ".png", ".jpg", ".jpeg", ".gif", ".ico", ".svg", ".woff",
            ".woff2", ".ttf", ".map", ".webp", ".mp4", ".mp3")
SKIP_REQ_HEADERS = {"host", "content-length", "connection", "accept-encoding", "proxy-connection"}

_lock = threading.Lock()
_rules: dict[tuple[str, str], dict] = {}
_best_login: dict | None = None


def _clip(s: str, n: int) -> str:
    return s if len(s) <= n else s[:n] + f"...(截断, 共 {len(s)} 字符)"


def _is_api(flow) -> bool:
    req, resp = flow.request, flow.response
    if resp is None:
        return False
    path = req.path.split("?", 1)[0].lower()
    if path.endswith(SKIP_EXT):
        return False
    rtype = (req.headers.get("content-type") or "").lower()
    stype = (resp.headers.get("content-type") or "").lower()
    if req.method in ("POST", "PUT", "PATCH"):
        return True
    if "json" in rtype or "json" in stype:
        return True
    body = (resp.get_text(strict=False) or "").strip()
    if body[:1] in ("{", "[") and len(body) > 2:
        return True
    return any(k in req.pretty_url.lower() for k in API_KEYS)


def _make_rule(flow) -> dict:
    req, resp = flow.request, flow.response
    path = req.path.split("?", 1)[0] or "/"
    body = resp.get_text(strict=False) or ""
    rule: dict = {
        "name": f"{req.method} {path}",
        "method": req.method,
        "path_regex": "^" + re.escape(path) + r"(\?.*)?$",
        "status": resp.status_code,
    }
    ctype = resp.headers.get("content-type")
    if ctype:
        rule["headers"] = {"Content-Type": ctype}
    parsed = None
    try:
        parsed = json.loads(body)
    except Exception:
        pass
    if parsed is not None:
        rule["json"] = parsed
    else:
        rule["body"] = body[:200000]
    return rule


def _is_login_success(flow, rule: dict) -> bool:
    if flow.response.status_code >= 400:
        return False
    if flow.request.method not in ("POST", "PUT"):
        return False
    url = flow.request.path.lower()
    if not any(k in url for k in ("login", "auth", "card", "kami", "verify", "active")):
        return False
    payload = rule.get("json")
    if isinstance(payload, dict):
        for k in ("code", "status", "ret", "errno", "err"):
            if k in payload and str(payload[k]).lower() not in ("0", "200", "true", "1", "success", "ok"):
                return False
    return True


def _write_config() -> None:
    rules = list(_rules.values())
    if not rules:
        return
    default = _best_login or rules[0]
    default_resp = {k: v for k, v in default.items() if k in ("status", "headers", "json", "body")}
    cfg = {"default": default_resp, "rules": rules}
    tmp = CONFIG.with_suffix(".tmp")
    tmp.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(CONFIG)


def response(flow: http.HTTPFlow) -> None:
    global _best_login
    req, resp = flow.request, flow.response
    if resp is None:
        return
    req_body = req.get_text(strict=False) or ""
    resp_body = resp.get_text(strict=False) or ""
    now = datetime.now().isoformat(timespec="seconds")

    with _lock:
        OUT_DIR.mkdir(parents=True, exist_ok=True)
        rec = {
            "time": now,
            "method": req.method,
            "url": req.pretty_url,
            "request_headers": dict(req.headers),
            "request_body": req_body[:500000],
            "status": resp.status_code,
            "response_headers": dict(resp.headers),
            "response_body": resp_body[:500000],
        }
        with JSONL.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")

        print("=" * 72)
        print(f"[{now}] {req.method} {req.pretty_url} -> {resp.status_code}")
        if req_body:
            print("  REQ :", _clip(req_body, 1500))
        if resp_body:
            print("  RESP:", _clip(resp_body, 1500))

        if req.method in ("POST", "PUT", "PATCH"):
            hdrs: list[str] = []
            for k, v in req.headers.items():
                if k.lower() in SKIP_REQ_HEADERS or k.lower().startswith(":"):
                    continue
                hdrs += ["-H", f"{k}: {v}"]
            parts = ["curl", "-sS", "-X", req.method, shlex.quote(req.pretty_url), *hdrs]
            if req_body:
                parts += ["--data-raw", shlex.quote(req_body)]
            with REPLAY.open("a", encoding="utf-8") as f:
                f.write(f"# {now} {req.method} {req.pretty_url}\n{' '.join(parts)}\n\n")

        if _is_api(flow):
            rule = _make_rule(flow)
            path = req.path.split("?", 1)[0] or "/"
            _rules[(req.method, path)] = rule
            if _is_login_success(flow, rule):
                _best_login = rule
            _write_config()
            print(f"  [配置] 已记录规则 {rule['name']} -> {CONFIG}")
