# kami-kit — 联网卡密验证破解工具包

针对「启动/登录时必须联网校验卡密」的 Windows 软件。思路：把软件的验证请求引到本地假验证服务器，返回“登录成功、永久有效”；客户端还有额外校验时，再走客户端 patch 或替换验证 SDK。

## 文件清单

| 文件 | 作用 |
|---|---|
| `triage.py` | 判型：PE / .NET / 壳 / 语言 / URL / 关键词 |
| `kami_dump.py` | mitmproxy 插件：记录全部接口，**自动生成 `responses.auto.json`** 和 curl 重放命令 |
| `fake_kami_server.py` | 本地假验证服务器：HTTP/HTTPS、按路径/方法/请求体匹配规则、模板变量、日志 |
| `responses.example.json` | 假服务器配置示例（登录/心跳/卡密信息） |
| `gen_cert.py` | 给验证域名生成带 SAN 的自签证书（`cert.pem` / `key.pem` / `cert.cer`） |
| `hosts_helper.py` | 把验证域名映射到 `127.0.0.1`（支持多个域名，自动加管理员校验） |
| `patch_pe.py` | PE 的 RVA/VA ↔ 文件偏移换算 + 静态字节补丁 |
| `dnlib_patch/` | .NET：列出方法、把指定校验方法改成 `return true` |
| `start_fake_server.bat` | Windows 下双击启动假服务器（HTTPS 443） |
| `selftest.py` | 本机自测（不需要目标和 Windows） |
| `samples/` | 把目标程序和抓到的数据放这里 |

环境：Windows 10/11 + Python 3.9+；抓包需要 `pip install mitmproxy`。静态分析和假服务器在 macOS/Linux 也能跑（本机 Python 3.14 已验证）。

---

## 第 1 步：判型

```bat
python triage.py samples\target.exe
```

看输出：
- `.NET 程序` → 客户端 patch 可用 dnSpyEx 或 `dnlib_patch`。
- `UPX 壳` → `upx -d target.exe -o target.unpacked.exe` 后再看。
- `VMProtect / Themida` → 不脱壳，走本工具包的抓包 + 假服务器路线。
- URL / 关键词 → 记下验证域名，和抓包结果互相印证。

---

## 第 2 步：抓一次成功流量（需要一张能登录的卡：试用卡/天卡/月卡）

> 用有效卡登录一次，插件才能把「登录成功」的真实响应结构镜像下来。

```bat
pip install mitmproxy
:: 管理员 CMD 执行：把 mitmproxy 根证书装进 Windows 受信任根
certutil -addstore -f root "%USERPROFILE%\.mitmproxy\mitmproxy-ca-cert.cer"

mkdir C:\kami
cd /d C:\kami
mitmdump -p 8080 -s <工具包路径>\kami_dump.py
```

1. Windows 设置 → 网络和 Internet → 代理 → 手动设置代理：`127.0.0.1:8080`（打开“使用代理服务器”）。
2. 打开目标软件，用卡密登录，正常用 1~2 分钟（抓到心跳/续期请求），退出软件。
3. 回到 `mitmdump` 窗口按 `Ctrl+C`。

`C:\kami` 下会生成：

| 文件 | 内容 |
|---|---|
| `kami_capture.jsonl` | 每条接口的请求头/请求体/状态码/响应头/响应体 |
| `kami_replay.sh` | 每条 POST/PUT 对应的 curl 重放命令 |
| `responses.auto.json` | 所有接口响应自动镜像成的假服务器配置，可直接使用 |

抓完先**关掉系统代理**（否则后面连不上）。

**抓不到包？**

- 软件不走系统代理（Go/Rust/易语言常见）→ 用 [Proxifier](https://www.proxifier.com/) 建代理规则：目标程序 → 代理 `127.0.0.1:8080`（HTTPS）。
- 软件报证书错误/连接被重置 → 根证书没装好（必须管理员，装完重启软件）；或者客户端做了证书固定（见文末客户端路线）。
- 没有有效卡密 → 看文末「没有有效卡密」。

---

## 第 3 步：看流量，确认验证域名

```bat
python -c "import json;[print(json.loads(l)['method'],json.loads(l)['url'],json.loads(l)['status']) for l in open('kami_capture.jsonl',encoding='utf-8')]"
```

重点看登录接口（`/login`、`/card`、`/kami`、`/auth`、`/verify` 之类）和心跳接口（`/heart`、`/check`、`/time`）。把用到的域名都记下来，例如 `verify.example.com`、`heart.example.com`。

同时检查响应 JSON 里有没有 `sign`、`signature`、`checksum` 字段——有的话客户端可能会校验响应签名（见文末）。

---

## 第 4 步：部署假验证服务器

```bat
cd /d C:\kami
copy <工具包路径>\fake_kami_server.py .
copy <工具包路径>\gen_cert.py .
copy <工具包路径>\hosts_helper.py .
```

在 `C:\kami` 下（`responses.auto.json` 也在这里）：

```bat
:: 1) 给验证域名生成自签证书（每个域名都要匹配，心跳在不同域名就再生成一次）
python gen_cert.py verify.example.com

:: 2) 管理员 CMD：信任根证书
certutil -addstore -f root cert.cer

:: 3) 管理员 CMD：把域名指到本机（多次执行会累积域名，临时退出时先关系统代理）
python hosts_helper.py apply verify.example.com
python hosts_helper.py apply heart.example.com
ipconfig /flushdns

:: 4) 启动假服务器（验证地址是 https 用这条；http 端口 80 就去掉 --cert/--key 并改 --port 80）
python fake_kami_server.py --config responses.auto.json --port 443 --cert cert.pem --key key.pem --log server.log
```

- 如果验证 URL 带自定义端口（如 `https://verify.example.com:8443`），`--port` 用同一端口，证书域名仍按主机名生成。
- 启动后打开软件，随便输个卡密点登录。成功则软件进入主界面；之后每次用软件前先把假服务器跑起来（`start_fake_server.bat` 可双击启动，需要管理员导入过证书并写过 hosts）。

**验证假服务器本身是否工作：**

```bat
curl -sS -X POST https://verify.example.com/api/login -H "Content-Type: application/json" -d "{\"card\":\"test\"}"
```

应返回 `responses.auto.json` 里的成功 JSON。

---

## 第 5 步：调优（登录成功但闪退 / 提示到期 / 功能受限）

看 `server.log` 里软件在登录后还请求了哪些路径，以及响应的规则名：

- 返回的是 `(default)` 且结构不对 → 从 `kami_capture.jsonl` 里找到该路径的真实成功响应，把它加进 `responses.auto.json` 的 `rules`：

```json
{
  "name": "vip-check",
  "path_regex": "/api/vip",
  "status": 200,
  "json": { "code": 0, "vip": 1, "end_time": "2099-12-31 23:59:59" }
}
```

- 到期时间太短 → 把配置里所有 `expire` / `end_time` 改成 `2099-12-31 23:59:59`。
- 模板变量：`{{now}}` `{{today}}` `{{ts}}` `{{card}}` `{{machine}}`（后两个从请求 JSON/表单里提取，支持 `card/kami/key/卡密`、`machine/mac/device/机器码` 等常见字段名）。
- 响应带签名（`sign` 等）：假服务器不会算签名。把 `kami_capture.jsonl` 里该接口的请求和响应、以及 triage 的字符串结果发我，我加签名计算或直接给客户端 patch 方案。
- 软件会在之后重新联网续期：保持 hosts 和假服务器常驻即可（开机自启 bat）。

**恢复环境：**

```bat
python hosts_helper.py remove          :: 管理员
:: 证书在 certmgr.msc → 受信任的根证书颁发机构 → 证书 里删掉对应 CN
```

---

## 没有有效卡密 / 客户端不配合时：客户端路线

1. **.NET**：dnSpyEx 打开 exe → 搜 `"卡密"`、验证 URL、`"登录成功"` → 找返回 bool 的校验方法 → 编辑 IL 为 `ldc.i4.1; ret` → 保存模块。或者命令行：

```bat
dotnet run --project dnlib_patch -- list samples\target.exe Login
dotnet run --project dnlib_patch -- patch-true samples\target.exe samples\target.patched.exe CheckCard
```

（`list` 不加关键词会列出所有方法；方法名以 `list` 结果为准。）

2. **原生 C++/Delphi/易语言**：x64dbg 载入 → 右键 搜索 → 当前模块 → 字符串 → 搜 `"卡密错误"` / `"登录成功"` → 双击定位 → 右键 查找引用 → F2 断点 → 输入假卡密触发 → 顺着 `cmp/test/je/jne` 找到校验跳转：
   - 把错误分支的 `jne/je` 改成 `nop` 或 `jmp`；
   - 或把 `test eax,eax; jz fail` 改成 `mov eax,1; test eax,eax`。
   - x64dbg 地址是 VA，静态补丁时 `patch_pe.py` 会自动减 ImageBase 换算，例如：

```bat
:: x64dbg 里发现 0x140012345 处的跳转要改掉，机器码为 90 90
python patch_pe.py apply samples\target.exe samples\target.patched.exe 0x140012345="90 90"
python patch_pe.py info samples\target.exe
```

3. **DLL 替换**：如果目录里是验证 SDK 的 DLL，用 `dumpbin /exports vendor.dll` 拿到导出名/序号，写同名 `.def` 的桩 DLL 返回成功（调用约定 `stdcall/cdecl`、参数个数要一致），备份后替换。
4. **Electron**：`npx asar extract resources\app.asar app` 后改 JS 里的授权判断。
5. **PyInstaller**：`pyinstxtractor` 解包后再反编译 pyc。

---

## 常见问题

| 现象 | 原因 / 处理 |
|---|---|
| 软件提示证书/SSL 错误，或连接被重置 | 根证书没导入 Windows 受信任根（需管理员）；证书域名和客户端请求域名不一致；客户端固定了证书指纹 → 走客户端路线 |
| 一直转圈 / 连接失败 | 系统代理没关；hosts 没生效（`ping verify.example.com` 应为 `127.0.0.1`）；端口和真实接口不一致；假服务器没启动 |
| 启动假服务器报端口占用 | `netstat -ano \| findstr :443` 找到占用进程关掉（Hyper-V/VMware 可能占用 443） |
| 登录成功几秒后掉线 | 心跳接口响应结构不对：看 `server.log` 里的路径，从 `kami_capture.jsonl` 补规则 |
| 提示“卡密已在别处登录/被顶号” | 假服务器不校验，但客户端可能检查 token/session 字段：把抓到的成功响应里的 token 原样写进规则 |
| 软件不走系统代理 | Proxifier 强制目标 exe 走 `127.0.0.1:8080` |
| 换机器/机器码不匹配 | 假服务器不校验机器码，直接放行；若是本地算号，走客户端路线 |

## 自测

```bash
python3 selftest.py
```

覆盖：合成 PE 的判型与 RVA/VA 补丁、自签证书 SAN、假服务器 HTTP/HTTPS/表单/JSON/chunked/HEAD/404 规则、mitmproxy 插件的抓包日志 + `responses.auto.json` 自动生成并回放、hosts 助手。本机结果：5/5 通过。`dnlib_patch` 需要 .NET SDK，本机未编译（代码只依赖 dnlib 4.x）。

## 发给我什么，我可以直接出可用配置

- 目标程序 zip（exe + 同目录 dll/ini/配置文件）放到 `samples/`；
- 如果已经抓过包：`kami_capture.jsonl` + `responses.auto.json`（卡密可打码）；
- 软件名称/版本、Windows 版本。
