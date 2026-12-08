<div align="center">

# CF-Server-Monitor

基于 Cloudflare Workers、D1 和 Durable Objects 的轻量级多服务器监控面板。

<p>
  <a href="README.md">简体中文</a>
  |
  <a href="README-en.md">English</a>
</p>

[![Workers](https://img.shields.io/badge/Workers-2.8.8%20Beta3-f38020?style=flat-square&logo=cloudflare&logoColor=white)](version.json)
[![GitHub Stars](https://img.shields.io/github/stars/huilang-me/CF-Server-Monitor?style=flat-square&logo=github)](https://github.com/huilang-me/CF-Server-Monitor/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/huilang-me/CF-Server-Monitor?style=flat-square&logo=github)](https://github.com/huilang-me/CF-Server-Monitor/forks)
[![License](https://img.shields.io/badge/License-MIT-16a34a?style=flat-square)](#许可证)

[在线演示](https://demo.huilang.me/) · [API 文档](API.md) · [Go 探针文档](https://github.com/huilang-me/cfsm-agent) · [主题开发](theme-develop.md) · [主题开发 AI 提示词](theme-ai-prompt.md)

</div>

## 项目简介

CF-Server-Monitor 是一个部署在 Cloudflare Workers 上的服务器监控系统。服务器端安装 Agent 后会单向上报指标到 Worker，数据写入 D1，并通过 Durable Objects + WebSocket 推送到前端，实现免费托管、低维护的实时监控。

支持主流 Linux 发行版、Alpine Linux、OpenWrt、macOS、群晖 DSM、飞牛 fnOS、Windows 等系统，并提供 Docker 镜像部署方式。

高安全性：Agent 仅单向上报指标，不提供 WebSSH、远程命令下发或主控通道；支持非 root 运行，可降低监控组件被利用后的影响范围。

## 目录

- [对比优势](#对比优势)
- [特性](#特性)
- [系统架构](#系统架构)
- [版本说明](#版本说明)
- [快速部署](#快速部署)
- [首次使用](#首次使用)
- [Agent 参数与安全建议](#agent-参数与安全建议)
- [配置说明](#配置说明)
- [智能体 MCP 与 API 接入](#智能体-mcp-与-api-接入)
- [通知与告警](#通知与告警)
- [安全建议](#安全建议)
- [主题与外观](#主题与外观)
- [升级与维护](#升级与维护)
- [本地开发](#本地开发)
- [项目结构](#项目结构)
- [常见问题](#常见问题)
- [界面预览](#界面预览)
- [支持项目](#支持项目)

## 对比优势

相比传统主控式探针，CF-Server-Monitor 更适合低成本、低维护和安全优先的监控场景：

- 免费托管：面板、API、数据库和实时推送都运行在 Cloudflare 上，按免费额度友好设计；默认 60 秒上报间隔可支持约 60 台服务器，改为 120 秒后理论上可翻倍。
- 单向上报更安全：没有 WebSSH、没有远程命令下发、没有主控通道；Agent 只向 Worker 上报指标。
- 功能覆盖完整：实时指标、历史图表、地图展示、离线通知、资源告警、到期提醒、主题商店、多语言和移动端适配都已内置。
- 参数动态下发：后台可修改 Ping 节点、采集间隔、HTTP 上报间隔、WSS 上报间隔、统计网卡、流量重置日、上下行流量校正等参数，Agent 后续自动拉取并生效；Worker 地址、`API_SECRET` 和自动更新开关变更需要重新执行安装命令。
- 支持非 root 安装：支持 `systemd --user` 的 Linux 可使用普通用户安装，探针文件写入 `~/.cf-probe/`。
- 上报时间自动校准：Go Agent 会使用 Worker 响应中的 HTTP `Date` 头校正样本时间和 `boot_time`，降低服务器本地时间错误对历史图表的影响；不会修改系统时间。

## 特性

| 模块        | 能力                                                                               |
| --------- | -------------------------------------------------------------------------------- |
| 实时监控      | CPU、GPU、内存、交换分区、磁盘、磁盘 IO、网络、连接数、进程数、负载、运行时间                                      |
| 历史数据      | 7 天历史图表、长时段采样、实时网速、月流量统计与校正                                                      |
| 网络质量      | 电信、联通、移动、BGP 节点延迟与丢包率追踪；三网详情开启时首页从 D1 最近 2 小时抽样最多 20 个真实点并缓存 5 分钟 |
| 多视图前台     | 条形图、环形图、表格、地图视图，支持桌面端和移动端                                                        |
| 管理后台      | 服务器增删改查、拖拽排序、隐藏服务器、导入导出、批量删除、刷新服务器列表缓存、数据库维护                                               |
| 多系统 Agent | 主流 Linux、Alpine Linux、OpenWrt、群晖 DSM、飞牛 fnOS、FreeBSD、macOS、Windows，支持 Docker 镜像部署；默认 Go 版本，保留 Shell/PowerShell 版本 |
| 实时推送      | Durable Objects + WebSocket，Agent 上报后前端即时刷新                                      |
| 告警通知      | 离线告警、恢复通知、到期提醒、资源负载告警                                                            |
| 多语言       | 前端内置简体中文、繁體中文、English、日本語、Bahasa Indonesia、Français、Español 切换；通知消息支持同样 7 种语言；文档提供中文与英文入口              |
| 多站点       | 支持 GitHub Pages 静态前台和多个 Worker API 聚合展示                                          |
| 小组件       | 提供 iOS Scriptable 小组件脚本，适合移动端快速查看                                                |
| 安全控制      | API Secret、管理员密码、JWT、Turnstile、CORS、CSP 白名单                                      |
| 主题生态      | 内置主题、Mikus 模式、主题商店、第三方主题反代与预览                                                    |
| 智能体与 CMDB | 内建 `/mcp` Streamable HTTP MCP、`/api/v1/*` REST API（含 OpenAPI 3.1）、本地多站点 `stdio` 桥接、私有 CMDB 资产元数据与操作审计 |
| 额度友好      | 按月表轮换、历史查询采样、缓存与限流设计，适配 Cloudflare 免费额度                                          |

## 系统架构

```mermaid
flowchart LR
  Agent["Server Agent<br/>Go / Shell / PowerShell"] -->|"POST /update"| Worker["Cloudflare Worker"]
  Worker --> D1["Cloudflare D1<br/>servers / settings / history"]
  Worker <--> DO["Durable Object<br/>WebSocket broadcast"]
  Worker --> Assets["Vue Dashboard<br/>Admin Panel"]
  Browser["Browser / Mobile / Widget"] <--> Worker
```

核心数据流：

1. 在管理后台添加服务器，复制安装命令。
2. 目标服务器安装 Agent，按上报间隔向 Worker 发送指标。
3. Worker 校验 `API_SECRET`，写入 D1，并通过 Durable Object 广播实时数据。
4. 前台大盘、详情页、管理后台和 iOS 小组件读取同一套 API。

## 版本说明

近期变化：

- `2.8.8`：登录下发 `cfsm_ua` Cookie 供 Cloudflare 安全规则放行；新增 APP Password，用于第三方 App / iOS 小组件获得更多权限并绕过 Turnstile；新增 Passkey 登录；新增实例名参数，支持在同一台机器安装多个独立实例（agent >= 1.1.4）；复制命令新增探测源 IP（`-ping_source`）输入框。
- `2.8.7`：优化定时任务逻辑，降低CPU负载，避免超出免费额度限制；`/update` 增加 512KB 请求体上限，超限直接返回 413；服务器被删除后，其 Agent 的 WSS 连接会在 2 分钟内自动断开；WSS 上报增加帧大小校验，D1 抖动时不再中断已认证会话；批量样本只保留最新 300 条。新增服务端自动发现机制自动绑定服务器ID。新增自定义UA；导入导出包含设置选项；资源负载告警新增 TCP/UDP 连接数监控。上报未探到公网 IP 时用请求头来源地址补位。
- `2.8.6`：WSS前端订阅采用250毫秒批量上报，新增SMTP通知渠道，新增月度流量阈值告警，移除旧版数据库兼容性，新增Docker安装方式。
- `2.8.5`：支持自定义 Ping 节点名称；增加ICMP模式；优化WSS响应逻辑；API接口优化；原皮前端优化；新增4个ping节点。
- `2.8.4`：新增 Agent WSS 上报和 WSS 开启时段，提升实时数据推送及时性，并允许非目标时段自动改用 POST 降低 Do 时长消耗；该能力要求 Agent 升级到 `v1.0.10+`。新增账户Do用量展示，优化无前端订阅时的 Do 实时广播请求，降低空闲额度消耗。通知设置新增自定义 Webhook 渠道, 新增前端wss超时配置。
- `2.8.3`：新增磁盘 IO 统计，默认 Agent 切换为 Go 版本，新增服务器延迟与丢包率实时窗口。
- `2.8.2`：引入 Go Agent 支持。
- `2.8.1`：优化长时间历史查询 D1 读行，增加资源负载通知和主题商店接口优化。
- `2.8.0`：新增主题商店，支持一键切换第三方主题。
- `2.7.x`：重构数据库写入、月表轮换、通知模块、安全策略、服务器计费字段、导入导出和多项后台能力。

Go Agent 的完整更新记录见 [cfsm-agent releases](https://github.com/huilang-me/cfsm-agent/releases)。

## 快速部署

### 前置要求

- Cloudflare 账户
- GitHub 账户
- 一个足够复杂的 `API_SECRET`，同时作为 Agent 上报密钥和初始后台密码

建议优先使用「Cloudflare Workers 连接 GitHub 仓库」或「GitHub Actions 自动部署」。一键部署适合快速体验，但后续同步更新不够方便。

### 方式一：Cloudflare Workers 连接 GitHub 仓库

这是推荐方式，适合希望通过 Cloudflare 控制台自动构建和重新部署的用户。

图文教程：<https://huilang.me/cf-server-monitor-setup/>

1. 打开项目地址[CF-Server-Monitor](https://github.com/huilang-me/CF-Server-Monitor/), 老规矩，右上角来个Star，然后点[Fork](https://github.com/huilang-me/CF-Server-Monitor/fork)
2. 进入 Cloudflare Dashboard，打开 [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages)。
3. [创建 Worker](https://dash.cloudflare.com/?to=/:account/workers-and-pages/create)，并选择从 GitHub 仓库导入本项目。
4. 构建命令填写 `npm run build:frontend`。
5. 部署命令使用 `npx wrangler deploy`。
6. 部署完成后，在 Worker 的 Variables and Secrets 中添加 `API_SECRET`。

### 方式二：GitHub Actions 自动部署

适合希望把部署流程完全托管在 GitHub Actions 的用户。

1. Fork 本仓库。
2. 在 Cloudflare 创建 D1 数据库，名称建议为 `server-monitor-db`。
3. 复制 Cloudflare Account ID。
4. 创建 Cloudflare API Token，至少需要 Workers 编辑和 D1 部署相关权限。
5. 在 Fork 后的 GitHub 仓库中进入 Settings -> Secrets and variables -> Actions。
6. 添加以下 Secrets。

| Secret                 | 必填 | 说明                       |
| ---------------------- | -- | ------------------------ |
| `CF_API_TOKEN`         | 是  | Cloudflare API Token     |
| `CF_ACCOUNT_ID`        | 是  | Cloudflare Account ID    |
| `D1_DATABASE_ID`       | 是  | D1 数据库 ID                |
| `API_SECRET`           | 是  | Agent 上报密钥和初始后台密码        |
| `CORS_ALLOWED_ORIGINS` | 否  | 允许跨域访问 API 的来源，多个用英文逗号分隔 |

推送到 `main` 分支会自动部署，也可以在 Actions 页面手动运行 `Deploy to Cloudflare Workers` 工作流。

### 方式三：一键部署

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/huilang-me/CF-Server-Monitor)

部署时请确认：

- Build command 使用 `npm run build:frontend`
- `API_SECRET` 改为随机强密码，不要继续使用默认值
- 登录后台后尽快修改管理员用户名和密码

一键部署不方便长期同步上游更新，正式使用更建议迁移到方式一或方式二。

## 首次使用

### 登录后台

部署成功后访问：

```text
https://你的 Worker 域名/admin#/admin
```

默认凭据：

| 项目  | 默认值          |
| --- | ------------ |
| 用户名 | `admin`      |
| 密码  | `API_SECRET` |

登录后建议立即修改后台用户名和密码。后台登录密码可以和 `API_SECRET` 分离；服务器 Agent 上报仍使用 Cloudflare 环境变量中的 `API_SECRET`。

### 直接编辑指定服务器

后台支持通过 URL 参数直接打开某台服务器的编辑弹窗，方便从第三方 App、主题入口或收藏夹跳转：

```text
https://你的 Worker 域名/admin?edit=<serverId>
```

- `serverId` 为服务器 ID（UUID），可从服务器详情页 `/#/server/<id>` 的地址栏，或后台服务器列表行的 `data-server-id` 获取。
- 多站点模式下可追加 `apiIndex` 指定站点，例如 `https://你的 Worker 域名/admin?edit=<serverId>&apiIndex=1`。

### 添加服务器

1. 进入 `/admin#/admin`。
2. 在服务器管理中填写服务器名称。
3. 点击添加服务器。
4. 点击复制按钮，选择目标系统和 Agent 版本；Linux 还可选择安装用户，并按需填写探测源 IP。
5. 在目标服务器上执行复制出的安装命令。

如果服务器数量较多，也可以在「设置 → 站点设置」中开启 **自动发现**：安装 Agent 时不传 `-id`，首次上报时服务端会自动创建服务器，名称取 `-name` 参数，未传则使用请求的连接来源 IP（`CF-Connecting-IP`）。若已存在同名服务器则不会新建也不会复用，服务端直接拒绝本次上报（返回 404），Agent 输出提示后直接退出。新建的服务器最多延迟约 2 分钟出现在首页；建号失败、或服务端未开启自动发现（空 `id` 上报只收到普通 404）时，同样只输出一条提示后退出，不重试、不发送通知，也不留下任何标记文件。该开关默认关闭。

自动发现开关保存后，后台「站点设置 → 自动发现」旁会出现复制按钮，可直接复制下面这种不传 `-id` 的 Linux 安装命令。

不传 `-id` 时的安装命令（Linux、OpenWrt、Synology DSM、FreeBSD、macOS）：

```bash
# 名称取本机公网 IP
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- install -secret=SECRET -url=WORKER_URL

# 指定名称
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- install -secret=SECRET -url=WORKER_URL -name=hk-1
```

Windows（管理员 PowerShell），同样去掉 `-id`：

```powershell
$script = "$env:TEMP\install-cf-probe.ps1"
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.ps1" -OutFile $script -UseBasicParsing
PowerShell -ExecutionPolicy Bypass -File $script install -secret=SECRET -url=WORKER_URL -name=hk-1
```

## Agent 参数与安全建议

V2.8.3 起默认使用独立项目 [cfsm-agent](https://github.com/huilang-me/cfsm-agent)，安装后服务名为 `cf-probe`。新增服务器后建议直接从管理后台复制安装命令，后台会按目标系统、服务器 ID、Worker 地址和当前参数生成完整命令。

完整安装路径、日志查看、状态检查和升级行为见 [https://github.com/huilang-me/cfsm-agent](https://github.com/huilang-me/cfsm-agent)。

### 常用参数

| 参数                            | 说明                           | 默认值  |
| ----------------------------- | ---------------------------- | ---- |
| `-id`                         | 服务器唯一 ID                     | 必填（开启自动发现时可省略） |
| `-name`                       | 自动建号时的服务器名称                   | 连接来源 IP（`CF-Connecting-IP`） |
| `-secret`                     | Agent 上报密钥，需要等于 `API_SECRET` | 必填   |
| `-url`                        | Worker 上报地址                  | 必填   |
| `-instance`                   | 实例名；填写后可在同一台机器安装多个独立实例      | 空（默认实例） |
| `-ping_source`                | Ping 探测使用的源 IP；仅安装参数指定，服务端配置不会覆盖 | 空（系统路由选择） |
| `-collect_interval`           | 本机采集间隔；`0` 表示不额外采样           | `0`  |
| `-interval`                   | 上报间隔，单位秒                     | `60` |
| `-ct` / `-cu` / `-cm` / `-bd` | 自定义网络质量测试节点，支持 `host[:port]` | 内置节点 |
| `-reset_day`                  | 月流量重置日                       | `1`  |
| `-rx_correction`              | 下行月流量校正，单位 GB                | 空    |
| `-tx_correction`              | 上行月流量校正，单位 GB                | 空    |

`-collect_interval` 控制本机额外采集频率，`-interval` 控制上报频率。上报越频繁，Workers 请求和 D1 写入越多。

### 探测源 IP（可选）

管理后台「复制安装命令」弹窗提供「探测源 IP」输入框，对应安装参数 `-ping_source=IP`，留空则与旧版本一致、由系统路由自动选择源 IP。

```bash
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- install -id=<服务器ID> -secret='<API_SECRET>' -url=https://<你的后台地址>/update -ping_source=192.0.2.10
```

- 填写的 IP 必须是本机已配置的地址，支持 IPv4 / IPv6；TCP 和 ICMP 探测都会绑定该源地址，DNS 解析也会按协议族筛选目标，避免双栈域名选到异族地址。
- 指定后上报的 IP 直接使用该地址（跳过公网 IP 查询），只上报对应协议族，另一协议族为空（面板显示 `0`），避免服务端识别到与实际探测源不一致的节点。
- 该参数只由安装参数写入本地配置，不参与服务端配置 MD5 比对，面板下发的配置不会覆盖它；需要修改时重新执行带新 `-ping_source` 的安装命令。
- 需要支持该参数的 Agent 版本（`v1.1.5` 起）。Docker 部署的容器入口脚本不读取该参数，选择 Docker 时弹窗会隐藏此输入框。

### 多实例安装与管理

管理后台的复制安装命令和自动发现命令均提供“实例名”输入框。填写名称（仅支持字母、数字、下划线和短横线，最多 32 个字符）即可在同一台机器上安装多个互不干扰的 Probe 实例；留空则使用默认实例，与旧版本行为一致。

```bash
# 安装名为 alpha 的独立实例
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- install -id=<服务器ID> -secret='<API_SECRET>' -url=https://<你的后台地址>/update -instance=alpha
```

实例名会作为后缀用于服务名以及配置、流量数据路径（例如 `cf-probe-alpha`），各实例的进程、配置和流量数据彼此独立。Windows 命令与自动发现命令同样支持该参数。

卸载时可按实例卸载，或一次卸载本机全部实例：

```bash
# 只卸载 alpha 实例
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- uninstall -instance=alpha

# 卸载本机全部 Probe 实例
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- uninstall --all
```

Windows PowerShell 中把 `uninstall` 后加上 `-instance=alpha` 或 `--all` 即可，例如：

```powershell
PowerShell -ExecutionPolicy Bypass -File $script uninstall -instance=alpha
```

### 非 root 安装（推荐）

支持 `systemd --user` 的 Linux 环境建议使用非 root 安装。后台安装命令可选择“当前用户”或“专用 cfsm 用户”：当前用户会直接执行安装，专用用户则会自动创建并切换到 `cfsm`。文件保存在该用户的 `~/.cf-probe/`。

普通用户安装后，如需退出登录仍保持服务运行，请由 root 执行：

```bash
loginctl enable-linger 用户名
```

卸载时请选择原来的安装用户。OpenWrt、Alpine/OpenRC、Synology DSM 等不支持 `systemd --user` 的环境，请使用对应系统命令。

### Docker 部署

后台复制安装命令的目标系统支持选择 Docker，会生成如下容器命令（服务器 ID、Secret、Worker 地址已按当前服务器自动填充，镜像标签默认 `latest`，可在 Agent 版本栏自定义）：

```bash
docker run -d --name cf-probe --restart=unless-stopped --network=host --pid=host --cap-drop=ALL --cap-add=NET_RAW \
  -v cf-probe-data:/data \
  -v /etc/os-release:/etc/os-release:ro \
  -e SERVER_ID=<服务器ID> -e SECRET='<API_SECRET>' -e WORKER_URL=https://<你的后台地址>/update \
  ghcr.io/huilang-me/cfsm-agent:latest
```

群晖 DSM 需要额外挂载版本文件，否则面板只能显示镜像内的系统名：在命令中追加 `-v /etc/defaults/VERSION:/etc/defaults/VERSION:ro`。

采集间隔、上报间隔、Ping 节点、网卡、流量重置日、上下行校正等运行参数由 Agent 按 `SERVER_ID` 从后台动态拉取，无需在命令中重复指定；更换镜像标签即回退/升级到指定版本。卸载容器：

```bash
docker rm -f cf-probe && docker volume rm cf-probe-data
```

## 配置说明

### Worker 环境变量

| 变量                     | 必填 | 说明                       |
| ---------------------- | -- | ------------------------ |
| `API_SECRET`           | 是  | Agent 上报密钥；也是首次登录后台的默认密码 |
| `API_BASE`             | 否  | 前端请求的 Worker API 地址，多个用英文逗号分隔；用于多 Worker 聚合或前后端分离 |
| `CORS_ALLOWED_ORIGINS` | 否  | 允许跨域访问 API 的来源，多个用英文逗号分隔 |
| `MCP_API_KEY`          | 否  | 智能体 `/mcp` 与 `/api/v1/*` 的静态兜底密钥（长度需 ≥ 16 位，具备完整业务权限） |

### GitHub Pages 静态前台

项目支持把前台构建到 GitHub Pages，并通过远程 Worker API 聚合数据。相关工作流为 `.github/workflows/deploy-github-page.yml`。

| Secret             | 说明                         |
| ------------------ | -------------------------- |
| `API_BASE`         | Worker API 地址，多个用英文逗号分隔    |
| `TITLE`            | 静态前台标题                     |
| `BACKGROUND_IMAGE` | 背景图地址                      |
| `CSP_STATIC`       | 额外静态资源 CSP 白名单             |
| `CSP_API`          | 额外 API / WebSocket CSP 白名单 |

构建命令：

```bash
npm run build:github-page
```

### 后台可配置项

| 分类            | 主要内容                                  |
| ------------- | ------------------------------------- |
| 站点设置          | 标题、背景、favicon、默认展示模式、默认外观、默认语言、三网详情、公开访问策略、自动发现（可复制免 ID 的 Linux 安装命令） |
| 服务器参数         | HTTP/WSS 上报间隔、采集间隔、Ping 节点、网卡、月流量、价格、到期时间、自动续费 |
| 安全设置          | 管理员账号密码、JWT Secret、自定义 UA、Turnstile、App 访问口令     |
| 通知设置          | 离线告警、到期提醒、资源负载告警、测试通知                 |
| 外观设置          | 自定义 CSS、`<head>`、CSP 白名单、Mikus 模式     |
| 数据库管理         | 升级数据库、清空历史数据                          |
| Cloudflare 用量 | 查询 D1 行读写和 Workers 请求量                |

### iOS Scriptable 小组件

项目提供 [scripts/ios-scriptable-widget.js](scripts/ios-scriptable-widget.js)，可在 iPhone 桌面显示单台服务器状态。

使用方式：

1. 在 iPhone 安装 Scriptable。
2. 新建脚本，并放入 `scripts/ios-scriptable-widget.js` 内容。
3. 修改脚本顶部的 `CONFIG.baseURL` 为你的站点地址。
4. 添加 Scriptable 小组件并选择该脚本。
5. 在小组件 Parameter 中填写服务器 ID，也可以写成 `id:SERVER_ID`。

小组件会显示在线状态、CPU、内存、磁盘、月流量、实时上下行速率和更新时间。iOS 会按系统策略决定实际刷新频率。

三个脚本都支持 `CONFIG.userAgent`：如果启用了上文「Cloudflare 安全规则」，需要把它填成后台的自定义 UA，否则小组件的请求会被质询拦截。留空则使用 Scriptable 的默认 UA。

如果站点未开启公开访问、或需要显示隐藏服务器，把后台「安全设置 → App 访问口令」填到 `CONFIG.appPassword`，脚本会通过 `X-App-Password` 请求头带上。

需要一次看多台时用 [scripts/ios-scriptable-widget-multi.js](scripts/ios-scriptable-widget-multi.js)：Parameter 留空显示面板上所有公开服务器，填 `server-a,server-b` 只显示这几台，只填一台时显示详细视图（带三网延迟柱状图）。服务器会自动分页（小、中尺寸每页 1 台，大尺寸每页 2 台），Parameter 填 `page:2`（也支持 `p2`、`2`、`第2页`）可指定页码，适合智能叠放。它请求的是 `/api/servers`（全站列表），服务器较多时会比单机版产生更多 D1 查询。

### 第三方 App

社区开发者提供了第三方移动端 App，支持 Android 和 iOS：

- 项目地址：<https://github.com/chaos-zhu/cf_monitor_app>

> **第三方风险提醒**：该 App 由第三方开发者维护，并非本项目官方出品，本项目维护者不对其代码、安全性和数据行为负责。

## 智能体 MCP 与 API 接入

项目原生内置了面向 AI 智能体（Harness，如 Antigravity、Claude Code、Codex、OpenClaw、Hermes 等）与自动化脚本的 **Streamable HTTP MCP 服务（`/mcp`）** 与 **RESTful API v1（`/api/v1/*`）**，支持对服务器资产、私有 CMDB 元数据（厂商、实例 ID、SSH 别名/端口/用户、面板与续费链接、自定义 JSON）、探针一键安装命令、站点/告警配置及备份迁移进行全生命周期管理。

### 1. 签发 API Token

1. 登录管理后台 `/admin#/admin` -> 切换到顶部 **API/MCP 服务** 标签页。
2. 填写令牌名称、选择权限范围（`full` 完整管理权限 / `read` 只读权限）与有效期，输入**管理员密码**确认后点击 **生成 API Token**。
3. 立即复制生成的 `cfsm_...` 令牌（明文仅展示一次，D1 数据库仅存 SHA-256 哈希）；面板上方也提供了一键复制 MCP 配置的快捷按钮。
   - 若希望通过环境变量免后台初始化接入，也可在 Worker 环境变量中配置长度 ≥ 16 位的 `MCP_API_KEY`。

### 2. 接入 MCP 客户端

#### 方式一：远程 Streamable HTTP 直连（推荐，零本地依赖）

在支持 HTTP MCP 的客户端配置文件中添加（也可在后台面板一键复制）：

```json
{
  "mcpServers": {
    "cf-server-monitor": {
      "url": "https://你的探针域名/mcp",
      "headers": {
        "Authorization": "Bearer cfsm_你的令牌"
      }
    }
  }
}
```

#### 方式二：标准 OAuth 2.1 连接（Gemini / Claude.ai / ChatGPT 等远端连接器）

`/mcp` 原生实现 MCP Authorization 规范（RFC 9728 / 8414 / 7591 动态注册 + PKCE `S256` + `refresh_token` / `/oauth/revoke`）。在 **Gemini 网页/App、Claude.ai、ChatGPT** 等强制要求 OAuth 的客户端中，直接填写服务器地址 `https://你的探针域名/mcp`，按引导跳转至本站授权页输入管理员账号密码并选择 `mcp:full` 或 `mcp:read` 即可完成连接；授权记录会同步出现在后台「API/MCP 服务」标签页的已授权列表中，支持随时一键吊销。

#### 方式三：本地 `stdio` 桥接与多站点聚合

适用于仅支持 `stdio` 的客户端，或希望用**单个 MCP 入口同时纳管多套 CF-Server-Monitor 实例**的场景（依赖 Node.js ≥ 20，零额外 npm 包；内置本地握手卸载与 10 分钟工具列表缓存，可节省 60%～75% Worker 请求数）：

```json
{
  "mcpServers": {
    "cf-server-monitor": {
      "command": "node",
      "args": ["/绝对路径/CF-Server-Monitor/scripts/mcp-stdio-bridge.mjs"],
      "env": {
        "CFSM_URL": "https://你的探针域名",
        "CFSM_TOKEN": "cfsm_你的令牌"
      }
    }
  }
}
```

如需聚合多个站点，将 `env` 替换为 `CFSM_SITES`（工具参数会自动注入 `site` 站点选择器并新增 `cfsm_list_sites` 工具）：

```json
"env": {
  "CFSM_SITES": "[{\"alias\":\"prod\",\"url\":\"https://a.example.com\",\"token\":\"cfsm_...\"},{\"alias\":\"lab\",\"url\":\"https://b.example.com\",\"token\":\"cfsm_...\"}]"
}
```

### 3. 使用 RESTful API v1 与 OpenAPI 3.1

- **OpenAPI 3.1 自动发现地址**：`https://你的探针域名/api/v1/openapi.json`（可直接导入支持 OpenAPI Action 的智能体平台）。
- **常用调用示例**：

```bash
export CFSM_URL="https://你的探针域名"
export CFSM_TOKEN="cfsm_你的令牌"

# 1. 查询集群健康概览与多币种月/年折算账单成本
curl -sS "$CFSM_URL/api/v1/overview" \
  -H "Authorization: Bearer $CFSM_TOKEN"

# 2. 一步创建服务器 + 写入私有 CMDB 元数据 + 直接获取探针安装命令
curl -sS -X POST "$CFSM_URL/api/v1/servers" \
  -H "Authorization: Bearer $CFSM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Tokyo-Edge-01",
    "server_group": "Asia",
    "region": "JP",
    "price": "36.00",
    "currency": "$",
    "billing_cycle": "year",
    "expire_date": "2027-06-01",
    "asset_meta": {
      "provider": "DMIT",
      "ssh_alias": "tyo-edge-01",
      "ssh_port": 22,
      "renewal_url": "https://www.dmit.io/"
    },
    "include_install_command": true
  }'

# 3. 安全增量修改（PATCH 未传字段原样保留，不会误清空其它配置）
curl -sS -X PATCH "$CFSM_URL/api/v1/servers/<SERVER_UUID>" \
  -H "Authorization: Bearer $CFSM_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"add_tags": ["k3s"], "asset_meta": {"purpose": "Ingress Node"}}'
```

### 4. 安全边界与免费版配额说明

- **凭据隔离**：API Token 无法修改管理员账号密码、`jwt_secret`、Passkey，也无法创建或吊销其他 Token；读取设置默认脱敏敏感密钥（`full` 权限显式传 `include_secrets=true` 才返回），删除节点与清空历史表强制校验 `confirm=true`。
- **CMDB 隐私隔离**：每台机器的 `asset_meta` 也可在后台「编辑服务器 → 资产扩展信息 (CMDB)」中查看编辑，存储在独立侧挂表，公开接口 `/api/servers` 与 `/api/server` 绝不暴露。
- **免费额度友好**：内置 120 秒 Isolate 缓存、写时懒建表、60 分钟 Token 使用时间写库节流、单次 `env.DB.batch` 批处理以及非探针字段改动零 DO 唤醒。完整端点与 19 个 MCP 工具说明详见 [API.md](API.md)。

## 通知与告警

在管理后台 -> 全局设置 -> 通知 中配置。通知分为“内置渠道”、“SMTP 邮件”和“自定义 Webhook”三种渠道；选择自定义 Webhook 后，后端只会发送 Webhook，不会再调用内置渠道。

“通知语言”决定告警消息（事件名称和消息内容）使用中文、英文还是西班牙语，默认中文。自定义模板和 Webhook 内容中的固定文字不会被翻译。

### 内置渠道

内置渠道通过 Bot Token 内容自动识别平台。

| 平台          | Bot Token 填写方式                                                   | Chat ID     |
| ----------- | ---------------------------------------------------------------- | ----------- |
| Telegram    | BotFather 创建的 Bot Token                                          | 用户、群组或频道 ID |
| 企业微信        | 群机器人 Webhook URL                                                 | 留空          |
| 飞书          | 群机器人 Webhook URL                                                 | 留空          |
| 钉钉          | 自定义机器人 Webhook URL                                               | 留空          |
| OneBot / QQ | `onebot:http://host/send_private_msg?...` 或 `send_group_msg`     | 用户 ID 或群 ID |
| Bark        | `https://api.day.app/xxxx/` 或 `bark:https://example.com/xxxx/`   | 留空          |
| Server 酱    | `scx-<uid>-<token>`（Max）、`sctp<uid>t...`（Server酱³）、`SCT...`、`https://sctapi.ftqq.com/<SendKey>.send` 或 `server:https://example.com/<SendKey>.send` | 留空          |
| WxPusher    | `https://wxpusher.zjiecode.com/api/send/message/[SPT_xxx]/Hello` | 留空          |
| Gotify      | `https://gotify.example.com/message?token=xxx`                   | 留空          |

### SMTP 邮件

选择“SMTP 邮件”渠道后，在设置面板填写 SMTP 服务器、端口、加密方式、用户名、密码、发件人和收件人即可，无需手动拼接配置。后端会将其序列化为 `smtp://` 前缀协议存入 `tg_bot_token` 字段，并通过 [`cloudflare-smtp`](https://github.com/Bruol/cloudflare-smtp)（基于 `cloudflare:sockets`）直连邮件服务器发送纯文本邮件。

配置格式（前端自动生成，手动填写内置渠道 Bot Token 时亦可使用）：

```text
smtp://<用户名>:<密码>@<host>:<port>?from=<发件人>&to=<收件人1,收件人2>&secure=<auto|tls|starttls>
```

注意事项：

- **Cloudflare Workers 永久封禁 25 端口出站**，只能使用 `465`（隐式 TLS）或 `587`（STARTTLS）；`secure` 缺省时按端口自动选择。
- 用户名、密码中的特殊字符需 URL 编码（例如 `@` 写作 `%40`），前端表单会自动处理。
- QQ 邮箱、163 邮箱等需使用 **SMTP 授权码**而非登录密码；发件人留空时默认等于用户名。
- 当前仅发送纯文本邮件（不支持 HTML、附件、抄送），发送失败会按 `NOTIFICATION_MAX_RETRIES` 自动重试。
- 能否成功送达还取决于邮件服务商对 Cloudflare 出口 IP 及 SPF / DKIM 的校验策略。

### 自定义 Webhook

自定义 Webhook 支持 `GET` 和 `POST`：

- `POST`：可选择 `JSON`、`x-www-form-urlencoded` 或 `Text`。默认 JSON 请求体为 `title` 和 `content` 两个参数。
- `GET`：使用同一个参数配置追加到 URL query；参数可写 JSON 对象，也可写 `title={{emoji}} {{event}}&content={{notification}}` 这种 QueryString。
- 请求头支持 JSON 对象或 `Header: value` 多行文本。
- 发送测试通知会按当前通知模板渲染后发送，适合保存前验证平台格式。

默认 Webhook 参数：

```json
{
  "title": "{{emoji}} {{event}}",
  "content": "{{notification}}"
}
```

默认通知模板：

```text
{{emoji}}【CF Server Monitor】{{event}}

{{message}}

{{time}}
```

可用模板变量：

| 变量 | 说明 |
| --- | --- |
| `{{emoji}}` | 事件图标：恢复/测试为 `✅`，离线/告警为 `❌`，到期/混合状态为 `⚠️` |
| `{{event}}` | 事件名称，例如“节点离线告警”“资源负载恢复” |
| `{{client}}` / `{{clients}}` | 本次通知涉及的服务器名称，多个服务器用逗号连接 |
| `{{count}}` | 本次通知涉及的服务器数量；默认模板不显示，但可自定义加入 |
| `{{message}}` | 通知详情列表 |
| `{{time}}` | 按通知时区格式化的发送时间 |
| `{{notification}}` | 应用通知模板后的完整内容，通常用于 Webhook 的 `content` |
| `{{title}}` | 固定标题 `💌 Cloudflare Server Monitor` |

支持的告警类型：

- 离线告警：节点离线达到设定阈值后通知，恢复后发送恢复通知。
- 到期提醒：服务器到期前 1 到 7 天内，按通知时区和到期通知时间每天提醒，也可关闭。
- 资源负载告警：按 CPU、内存、磁盘、上下行速率、TCP/UDP 连接数等指标配置规则。

配置后请先点击发送测试通知，再保存配置。

## 安全建议

### API Secret

- 使用随机强密码，不要包含容易被 Shell 或 URL 转义影响的特殊字符。
- 修改 `API_SECRET` 后，需要重新部署 Worker，并在所有服务器上重新安装或更新 Agent 命令。
- 后台登录密码可以独立修改，建议不要长期和 `API_SECRET` 保持一致。

### JWT 与 WebSocket 认证

- 管理员登录成功后会签发 7 天有效期的 JWT；前端会用于后续管理请求，并设置 `cfsm_auth` HttpOnly Cookie。
- 私有站点（`is_public !== 'true'`）会对 `/api/servers`、`/api/server`、`/api/history/all` 和 `/api/ws` 做登录校验；未授权的 WebSocket 不会转发到 Durable Object。
- `/api/ws` 支持三种 JWT 认证来源：`Authorization: Bearer <token>`、`Cookie: cfsm_auth=<token>`、查询参数 `token` / `auth_token` / `ws_token`。
- 浏览器原生 WebSocket 不能自定义 `Authorization` Header，内置前端同域连接走 `cfsm_auth` Cookie，跨域连接才在 URL 中追加 `token=<jwt>` 查询参数。
- 查询参数 token 可能出现在访问日志中，请只通过 HTTPS 使用，并避免把带 token 的 WebSocket URL 分享给他人。
- 后台可配置“前端 WSS 超时（分钟）”：默认 `0`，表示不因连接时长主动断开；设为正整数后，内置前端到时会断开实时订阅并弹窗让用户选择关闭或继续。

### Passkey 登录

管理员可在后台添加多个 Passkey，并在登录页选择 Passkey 登录；原有密码登录仍可使用。支持 iCloud 钥匙串、Windows Hello，以及支持 FIDO2 用户验证的 YubiKey 等安全密钥。安全密钥可能需要先设置 PIN；仅支持旧版 U2F 或不支持用户验证的设备不适用。

请通过 Worker 自身的 HTTPS 后台地址绑定和使用 Passkey。Passkey 与登录页面域名绑定：更换域名后需在新域名重新绑定，GitHub Pages 或其他跨域前台不能直接复用 Worker 域名下的 Passkey。建议至少绑定两个独立凭证作为备用，并为后台设置独立强密码；保留密码登录时，密码安全仍影响整个账户。

添加或删除凭证需要管理员登录并再次输入当前密码。点击“添加 Passkey”后，在系统弹窗中选择 iCloud 钥匙串、Windows Hello 或安全密钥；使用 YubiKey 等设备时，按提示连接或轻触密钥并输入 FIDO2 PIN。服务端只保存公钥和凭证信息，不保存 Passkey 私钥。

登录入口会生成短期有效的挑战并写入 D1。每个来源 IP 每分钟最多创建 5 个登录挑战，且最多保留 100 个未过期登录挑战；触发限制时请稍后重试。共享出口 IP 的用户会共用来源限制。如需进一步限制恶意请求和额度消耗，可启用后台登录 Turnstile，并结合 Cloudflare 的安全规则或速率限制保护 `/admin/api`。

### Turnstile

可在后台启用 Cloudflare Turnstile，用于降低公开 API 和登录入口被刷的风险。多站点模式下，如果多个站点都启用 Turnstile，请保持 Site Key 一致。

### 第三方 App 访问口令

后台 → 安全设置 → App 访问口令 可设置一段 16-32 位口令（可见 ASCII，不含空格），留空表示不启用。第三方 App、iOS 小组件在请求头携带 `X-App-Password: <口令>` 后，可以像登录用户一样只读访问：私有站点（未开启公开访问）的数据、`is_hidden` 的隐藏服务器，以及超过 24 小时的历史数据。

该口令不能用于后台管理操作；泄露后请及时在后台修改。开启「Turnstile 人机验证码（全局）」时，携带正确口令的请求同样会跳过验证，登录入口的 Turnstile 仍然保留。

### Cloudflare 安全规则

探针域名被扫描器反复请求时，每次请求都会计入 Workers 请求额度。可以让 Cloudflare 在请求到达 Worker 之前先做一次质询：只放行携带自定义 UA 的 Agent，以及登录后台后携带 `cfsm_ua` Cookie 的浏览器，其余请求全部质询。

**前提**

- 域名已托管在 Cloudflare 并绑定到 Worker。
- Agent 版本 ≥ `1.1.1`，Workers 版本 ≥ `2.8.7`。

**步骤**

1. 进入后台 → 设置 → 安全设置 → 自定义 UA，填入一段自定义字符串（下文示例统一用 `myUa/name`），保存。
2. 等待几分钟，让新 UA 通过 `/update` 响应头或 WSS ack 下发到所有 Agent，再继续下一步。
3. 进入 Cloudflare 仪表盘 → 选择已绑定的域名 → 安全性 → 安全规则 → 创建规则：
   - **表达式**（域名和 UA 换成你自己的值）：

     ```
     (http.host eq "tz.example.com" and http.user_agent ne "myUa/name" and not http.cookie contains "cfsm_ua=myUa%2Fname")
     ```

   - **操作**：托管质询（Managed Challenge）或 JavaScript 质询。

   表达式含义：只对「探针域名 + UA 不是自定义 UA + 没有后台登录 Cookie」的请求发起质询。Agent 靠 UA 放行，已登录的浏览器靠 `cfsm_ua` Cookie 放行。

4. 保存后，用无痕窗口访问探针域名应看到质询页；登录后台后不再质询。

**关于 `cfsm_ua` Cookie**

- 登录成功时服务端会同时下发 `cfsm_ua`，值为后台设置的自定义 UA，属性为 `HttpOnly; Path=/; SameSite=Lax`，有效期与登录态一致（7 天）。
- 值会做 URL 编码后写入，`myUa/name` 实际是 `myUa%2Fname`，规则里要匹配**编码后**的形式。
- 退出登录时一并清除，未登录不会存在；上线本功能前已登录的会话需要重新登录一次才会带上。

**注意事项**

- `http.host` 必须与探针实际访问的完整主机名一致（如 `tz.example.com`）。写成根域名规则不会命中探针，写成通配或包含则会把同域下的其他服务一起质询。
- **规则启用后不要再直接修改后台的自定义 UA**。改了 UA 而规则没跟着改，Agent 的上报会被全部质询。正确顺序是：暂停规则 → 修改 UA → 等待几分钟下发到 Agent → 同步修改规则里的 UA 和编码后的 Cookie 值 → 重新启用规则。
- iOS Scriptable 小组件、自建脚本和第三方 API 调用不携带后台登录 Cookie，会被这条规则拦截。需要这些调用在请求头里带上 `User-Agent: <自定义 UA>` 才能放行。
- 启用质询后，可以关掉后台的「启用 Turnstile 人机验证码（全局）」，避免同一个请求被验证两次。
- 这条规则用于降低扫描噪音：`cfsm_ua` 是固定字符串，可被伪造，不能当作访问控制手段。
- 未登录时打开后台，页面会先过一次质询；登录请求依赖这次质询留下的 `cf_clearance`，如果质询已过期导致登录没反应，刷新页面重新通过一次即可。

### CORS

默认建议仅同源访问。如果需要独立前台或多站点聚合，在 `CORS_ALLOWED_ORIGINS` 中加入可信来源。

### CSP

项目默认启用较保守的 Content Security Policy。第三方背景图、外部 CSS/JS、字体、图片和 WebSocket/API 域名需要加入后台 CSP 白名单后才会加载。

内置允许的常见来源包括 Cloudflare Turnstile、Cloudflare Analytics、Google Fonts、GitHub Raw 和若干公开 API。添加第三方脚本前请先确认来源可信。

## 主题与外观

项目内置默认主题，并支持：

- 深色 / 浅色显示
- 前台多语言切换（7 种语言）
- 自定义背景图、favicon、CSS、`<head>`
- Mikus 模式
- 主题商店
- 第三方主题 GitHub tree 地址
- 管理员预览主题

第三方主题只反代主题仓库中的 `index.html` 与 `assets/`，管理后台仍使用内置主题。开发自定义主题请参考：

- [theme-ai-prompt.md](theme-ai-prompt.md)：主题开发 AI 提示词，开发者直接整段粘贴给 AI 编码助手使用，内含数据流、D1 消耗铁律和完工自查清单
- [theme-develop.md](theme-develop.md)：完整 API 字段定义与鉴权说明

## 升级与维护

### 升级 Worker

如果通过 Fork 部署，同步上游仓库即可触发重新部署：

- 手动同步：GitHub 仓库页面点击 Sync fork -> Update branch。
- 自动同步：启用 `Upstream Sync` 工作流，默认每天 UTC 00:00 检查上游更新。

一键部署方式建议重新部署到同一个项目，或迁移到 Fork + GitHub / Cloudflare 自动部署模式。

### 升级 Agent

Go 版本 Agent 会保留原配置，直接执行安装命令即可升级。多实例场景请对每个实例分别重新执行带相同 `-instance` 的安装命令。

Linux / OpenWrt / Synology DSM / FreeBSD / macOS：

```bash
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- install
```

Windows 管理员 PowerShell：

```powershell
$script = "$env:TEMP\install-cf-probe.ps1"
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.ps1" -OutFile $script -UseBasicParsing
PowerShell -ExecutionPolicy Bypass -File $script install
```

### 卸载 Agent

Go 版本：

```bash
curl -fsSL https://raw.githubusercontent.com/huilang-me/cfsm-agent/main/install.sh | sh -s -- uninstall
```

按实例卸载或一次卸载全部实例的命令见上文「多实例安装与管理」（`-instance=NAME` / `--all`），管理后台的删除服务器弹窗也可直接生成并复制对应命令。

旧 Shell / PowerShell 版本已不再维护，下面命令仅用于清理历史 Shell / PowerShell 安装。请按当初安装时使用的系统脚本选择对应卸载命令；如果当前运行的是 Go Agent，请使用上面的 Go 卸载命令。

| 旧版系统脚本 | 卸载命令 |
| --- | --- |
| Linux / systemd | `curl -sL https://你的 Worker 域名/install.sh \| bash -s uninstall` |
| Alpine / OpenRC | `curl -sL https://你的 Worker 域名/install-alpine.sh \| sh -s uninstall` |
| OpenWrt / procd | `curl -sL https://你的 Worker 域名/install-openwrt.sh \| sh -s uninstall` |
| macOS | `curl -sL https://你的 Worker 域名/install-mac.sh \| sudo bash -s uninstall` |
| Synology DSM | `curl -sL https://你的 Worker 域名/install-synology.sh \| bash -s uninstall` |

Windows 旧 PowerShell 版本：

```powershell
irm https://你的 Worker 域名/cf-server-monitor.ps1 -OutFile cf-server-monitor.ps1
powershell -ExecutionPolicy Bypass -File .\cf-server-monitor.ps1 uninstall
```

Go 版本和旧 Shell / PowerShell 版本卸载脚本只清理各自安装的服务和文件。如果曾经从 Shell / PowerShell 切换到 Go，或反向切换过，请分别执行对应版本的卸载命令，避免残留旧服务、定时任务或配置文件。

### 数据库维护

后台 -> Database Management 提供：

- 升级数据库：补齐新版本字段和索引，不删除现有数据。
- 清空历史数据：删除历史监控记录，保留服务器列表和站点设置。

从旧版本升级到包含 GPU、磁盘 IO、丢包率或新历史结构的版本后，如果页面提示数据库字段缺失，请先执行升级数据库，再升级 Agent。

### 定时任务

`wrangler.toml` 中包含两个 Cron：

| Cron          | 说明                         |
| ------------- | -------------------------- |
| `*/1 * * * *` | 每分钟检测离线节点、资源告警 |
| `0 * * * *`   | 每小时执行合并任务，包括月表轮换、旧表清理，并按通知时区/到期通知小时执行到期检测 |

## 本地开发

### 环境要求

- Node.js 20+
- npm
- Wrangler 4

### 常用命令

```bash
# 安装依赖
npm install

# 首次创建 D1 数据库
npx wrangler d1 create server-monitor-db

# 启动本地 Worker，默认 https://localhost:8787
npm run dev

# 单独启动前端 Vite，默认 http://localhost:5173
npm run dev:frontend

# 构建前端
npm run build:frontend

# 部署到 Cloudflare Workers
npm run deploy

# 测试历史查询
npm run test:history-query

# 测试 Agent 配置下发
npm run test:agent-config
```

本地 `.env` 至少需要：

```bash
API_SECRET=123456
```

### 测试数据

```bash
node test/generate-sql.js
wrangler d1 execute server-monitor-db --file=test/mock-data.sql
```

更多本地测试说明见 [test/README.md](test/README.md)。

### 定时任务

```
https://localhost:8787/cdn-cgi/handler/scheduled?cron=*/1+*+*+*+* // 每分钟执行一次（离线检测）
https://localhost:8787/cdn-cgi/handler/scheduled?cron=0+*+*+*+* // 每小时执行一次（合并任务）
https://localhost:8787/cdn-cgi/handler/scheduled?cron=0+0+*+*+0 // 每周执行一次（测试使用）
https://localhost:8787/cdn-cgi/handler/scheduled?cron=0+12+*+*+* // 每天12点执行一次（测试使用）
```


### API 检查

```bash
node test/api-check.js
node test/api-check.js --base-url=http://localhost:8787 --api-secret=123456
node test/api-check.js --help
```

完整接口说明见 [API.md](API.md)。

## 项目结构

```text
CF-Server-Monitor/
├── public/                  # 安装脚本、系统图标、旗帜、静态资源
├── scripts/                 # 构建脚本、GitHub Pages 构建、iOS 小组件
├── src/
│   ├── database/            # D1 表结构、索引、迁移
│   ├── durable/             # Durable Object 实时广播
│   ├── frontend/            # Vue 3 前台与管理后台
│   ├── handlers/            # Worker 路由处理
│   ├── middleware/          # 鉴权中间件
│   ├── services/            # 通知服务
│   ├── shared/              # 前后端共用常量（语言清单等）
│   └── utils/               # 缓存、CORS、CSP、指标处理、版本检查
├── test/                    # 本地测试和模拟数据工具
├── API.md                   # REST / WebSocket API 文档
├── theme-develop.md         # 第三方主题开发文档
├── theme-ai-prompt.md       # 主题开发 AI 提示词（粘贴给 AI 使用）
├── wrangler.toml            # 本地 Wrangler 配置
└── version.json             # Worker / Agent 版本
```

## 常见问题

### 部署后返回 `API_SECRET is required`

说明 Worker 没有读取到环境变量。请在 Cloudflare Workers & Pages 的 Variables and Secrets 中删除旧值后重新添加 `API_SECRET`，保存并等待重新部署完成。

目前Cloudflare版本原因，可能需要先改动值保存一次，再改回去触发重新部署。

### Agent 没有上报数据

先确认服务器可以访问 Worker URL。如需开启调试，可在安装参数后追加 `-debug=1`。不同系统的日志查看命令不固定，请参考 [cfsm-agent 文档](https://github.com/huilang-me/cfsm-agent) 中对应系统的状态与日志说明。

排查完成后移除 debug 参数并重新安装，避免日志持续增大。

### 如何更换 `API_SECRET`

在 Cloudflare 中修改 `API_SECRET`，重新部署 Worker，然后在所有服务器上重新复制并执行安装命令。使用 GitHub Actions 部署时，也要同步更新 GitHub Secret。

### D1 免费额度够用吗

默认 60 秒上报间隔按约 60 台服务器设计；改为 120 秒后可以进一步降低写入。读取主要来自前端访问和历史查询，项目已通过缓存、采样和登录限制降低消耗。实际额度以 Cloudflare 控制台显示为准。

### 背景图没有显示

通常是 CSP 拦截了第三方图片资源。进入管理后台 -> 外观设置 -> CSP 静态文件域名白名单，添加背景图所在域名的 origin，例如背景图地址是 `https://cdn.example.com/path/bg.webp`，只填写 `https://cdn.example.com`。

如果背景图地址会跳转或经过 CDN 重定向，需要打开浏览器开发者工具查看最终加载的图片地址，并把最终地址对应的域名加入白名单。修改后保存配置并刷新页面。

### 忘记后台密码

进入 Cloudflare D1 数据库 `server-monitor-db`，打开 `setting` 表，编辑 `site_options` 的 `password` 字段。旧版 MD5 兼容值 `e10adc3949ba59abbe56e057f20f883e` 对应密码 `123456`，保存后可用该密码登录，再到后台重新设置强密码。

### 未托管在CF的域名不能绑定

可以通过部署[CFSM-PROXY](https://github.com/huilang-me/CFSM-PROXY) Pages项目实现反代，绑定未托管在CF的域名

### 国内服务器无法上报

建议绑定自定义域名到 Worker。无法绑定时，可临时通过 hosts 指向可用的 Cloudflare CDN IP：

```bash
echo <CF_CDN_IP> <你的探针域名> | sudo tee -a /etc/hosts
```

如果使用[CFSM-PROXY](https://github.com/huilang-me/CFSM-PROXY)的用户，请手动修改安装命令的url参数为绑定的域名

### Ping 结果异常或全是 1

检查服务器是否启用了代理。OpenWrt / 软路由环境中，部分代理插件可能影响延迟测试，可关闭代理或更换透明代理方案后再测试。

### 地图中的地区显示说明

前端会并列展示港澳台和国家/地区信息。地图基于中华人民共和国自然资源部标准地图制作，审图号：GS(2023)2767 号。

## 界面预览

<details>
<summary>深色风格</summary>

![Dashboard dark](https://github.com/user-attachments/assets/4e6a5db4-65d3-4d40-91b9-9e46ee140d0d)
![Dashboard dark detail](https://github.com/user-attachments/assets/c10a1376-3d4c-4a58-8d3b-dc904b30f174)
![Server detail dark](https://github.com/user-attachments/assets/a9c1aefd-42f7-4805-aa42-bbe9e58aed59)
![Admin dark](https://github.com/user-attachments/assets/527bcf04-3124-4f1c-b052-451bccae961d)
![Map dark](https://github.com/user-attachments/assets/ac6f6fbb-b9fb-45cd-93e5-ca08bbad9ecb)
![Theme dark](https://github.com/user-attachments/assets/b5436816-54bd-4512-a65c-bf963fd4874c)
![Table dark](https://github.com/user-attachments/assets/ba0d3605-ef64-4be1-884b-9506f20277a8)
![Mobile dark](https://github.com/user-attachments/assets/197767cc-028b-4ec1-b41f-5cadc2b25629)

</details>

<details>
<summary>浅色风格</summary>

![Dashboard light](https://github.com/user-attachments/assets/8d310095-2b93-40f3-b762-323fbe6595f6)
![Server detail light](https://github.com/user-attachments/assets/bfa48a70-5379-495f-8599-fc9bf49c4801)
![Admin light](https://github.com/user-attachments/assets/e100d984-3165-4f38-948a-625249b4600a)
![Map light](https://github.com/user-attachments/assets/7d266ff3-0db7-477b-8029-c76e42298002)

</details>

## 相关文档

- [API.md](API.md)：REST API、WebSocket、鉴权、错误码和数据结构
- [cfsm-agent](https://github.com/huilang-me/cfsm-agent)：Go 版本 Agent 配置、升级、日志与排障
- [theme-develop.md](theme-develop.md)：第三方主题开发
- [theme-ai-prompt.md](theme-ai-prompt.md)：主题开发 AI 提示词，直接粘贴给 AI 即可按项目规范开发主题
- [test/README.md](test/README.md)：本地模拟数据和测试流程

## 社区

- Telegram 群组：<https://t.me/cfServerMonitor>
- 在线演示：<https://demo.huilang.me/>

## 支持项目

如果这个项目对你有帮助，欢迎通过以下方式支持后续维护。

<p>
  <img src="./donate/wechat-reward.jpg" alt="微信赞赏码" width="215">
</p>

- 微信赞赏：扫码支持

## 致谢

- [CF-Server-Monitor-Pro](https://github.com/a63414262/CF-Server-Monitor-Pro)
- [Cloudflare Workers](https://workers.cloudflare.com/)
- [Vue 3](https://vuejs.org/)
- [Vite](https://vite.dev/)
- [Chart.js](https://www.chartjs.org/)
- [Leaflet](https://leafletjs.com/)
- 感谢 [NodeSeek](https://www.nodeseek.com/post-763025-1) 和 [LINUX DO](https://linux.do/) 社区的支持与推广
- [Hong Kong Chauffeur](https://hkchauffeur.com/)

## 许可证

MIT License
