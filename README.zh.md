# DSH Desktop Remote

[English](<README.md>) · [日本語](<README.ja.md>) · [文档](<docs/README.md>)

**合上笔记本，办公电脑上的 DSH 继续跑任务。**

让办公电脑（Host）保持开机、不休眠，DeepSeek Harness（DSH）就能 7×24 小时待命。无论在家还是出差，只要能通过可信局域网或 VPN 连回办公电脑，就能用笔记本打开原来的 DSH 会话，接着下指令。

比如，出门前发一句：「补上订单分页测试，跑完回归后生成报告。」等任务开始，就可以合上笔记本。测试在办公电脑上跑，稍后连回来，在同一会话里看报告。遇到需要审批或补充信息的步骤，DSH 会等你确认。

[安装插件](<#安装>) · [连接两台电脑](<#连接两台电脑>)

## 视频演示

选择语言：[中文版](<#中文演示>) · [English](<#english-demo>) · [日本語](<#日本語デモ>) · [字幕文件与原画质下载](<https://github.com/cjb1234567/dsh-desktop-remote/releases/tag/v0.3.5>)

### 中文演示

https://github.com/user-attachments/assets/73c3810e-ed1a-4ff8-a7ef-b13a5253db69

### English Demo

https://github.com/user-attachments/assets/51522209-d679-4357-8a32-a1d1043539a8

### 日本語デモ

https://github.com/user-attachments/assets/553564ed-b61b-4ba6-96fb-8ff7a3fa348b

视频展示了完整流程：办公电脑保持开机，让 DSH 随时待命；用笔记本发出任务；合上笔记本后，任务继续在办公电脑上运行；稍后重新连回同一会话查看结果。需要审批或补充信息的步骤会等待确认。

## 开发初衷

我想换台电脑接着干活，不想再配一遍开发环境，也不想丢掉原来的对话。DSH Desktop Remote 通过官方 Typert Remote 通道，把办公电脑上的工作区接到笔记本的原生 DSH 界面里。项目文件、模型配置和工具都留在办公电脑上，笔记本上照样能看文件、开终端、处理审批。

## IP + 端口，直接连接

插件直接连接 Host 的 **IP 地址和监听端口**，不经过中继服务，不需要注册账号或登录云端，也不使用 P2P 发现、打洞或 WebRTC 协商。连接路径更直接，中间服务依赖更少，也更便于定位影响稳定性的环节。

**网络由你选择，插件负责连接两端。** 可以使用已有的可信局域网，也可以按电脑和网络环境，自行配置可信的专网或 VPN，让 Host 地址可达。路由、防火墙及底层网络服务在插件之外管理；插件不替你选择通道，也不保证这些通道的连通性。实际稳定性取决于两端电脑与所用网络，不要将监听端口直接暴露到公网。

不需要账号登录，**不等于没有连接认证**：共享 token 在 Noise 握手内证明、Noise IK 身份校验与业务加密，以及 Host 原生权限仍然保留。首次发现的风险见[安全说明](<#安全>)。

项目仓库：[cjb1234567/dsh-desktop-remote](<https://github.com/cjb1234567/dsh-desktop-remote>) · npm 包：[`dsh-desktop-remote`](<https://www.npmjs.com/package/dsh-desktop-remote>)

## 项目名称与版本

产品名统一为 **DSH Desktop Remote**，仓库名、插件标识与 npm 包名均为 **`dsh-desktop-remote`**。默认从 [npm](<https://www.npmjs.com/package/dsh-desktop-remote>) 安装，不附加版本号或渠道后缀，跟随 npm 的 `latest` 发布版本。

旧插件名称不作为别名保留：请通过原 profile 的插件管理移除旧安装，再显式安装和配置 `dsh-desktop-remote`；不自动迁移旧设置。历史更新记录保留当时的名称与版本。

## 发布渠道

`0.3.6-beta.1` 是供测试远程图片及混合文件上传的 npm **`beta`** 预发布版；当前 **`latest`** 正式版仍为 `0.3.5`。两端需保持相同插件版本；`0.2.x` 与 `0.3.x` 插件不互通。

## 核心能力

- **原生远程工作区**：直接进入 Host 的 Harness 环境，无需另一套聊天客户端。
- **会话与工具**：继续对话、发送 Prompt、选择模型，并使用原生权限与审批流程。
- **Agent 工作区**：在同一个远程窗口中操作 Host 上的 **CodeX** 与 ACP 编码 Agent（Cursor、Claude、Antigravity、Pi、OpenCode）：浏览其工作区与会话、继续对话、发送 Prompt、处理审批，并使用其支持的文件与终端工具。
- **工作区访问**：使用支持的原生文件浏览、只读预览与交互终端。
- **Agent 协作**：原生 Harness Agent 可通过限定范围的工具发现 Host 与工作区、读取和管理远程会话，以及传输已获授权的工作区文件。
- **开发服务预览**：通过明确授权的 loopback 端口访问 Host 本地 HTTP/WebSocket 服务。
- **直接连接**：导入私密连接 URL，或手动输入 Host 地址、端口与 token；保存连接供下次使用。
- **业务流量加密**：通过 Noise IK 身份校验与握手内共享 token 证明保护远程通道，两者都不经过明文 HTTP。
- **与上游插件共存**：可与 `ds-harness-remote` 同时安装。对方正在运行时，本插件保留左下角入口但挂起 Host 运行时，并在对方停止后自动恢复；两者不能同时接管同一个 Harness Gateway。

界面能力取决于 Host 实际支持的功能和插件固定的访问边界。本插件不是操作系统远程桌面，也不提供无限制的文件系统、shell 或通用工具 RPC 服务。

## Agent 工作区（CodeX 与 ACP）

远程工作区列表会显示 Host 的原生 Harness 工作区，并在可用时显示 Host 上已安装的 CodeX 与 ACP Agent 工作区。选择 Agent 工作区后，会在其中浏览会话；会话与执行保留在 Host，远程客户端只在内存中投影，不写入 DSH 会话数据库。

支持的 Agent 由 Host 上的对应 CLI 决定：

| Agent | Host 命令 |
| --- | --- |
| CodeX | `codex` |
| Cursor | `agent` |
| Claude | `claude-agent-acp` |
| Antigravity | `agy` |
| Pi | `pi-acp` |
| OpenCode | `opencode` |

在 **插件设置 → 更多 Coding Agent** 中检测可用性，并分别启用或停用。未安装或启动失败的后端保持不可用，不影响其他后端。CodeX 与 ACP 会话使用各自固定的 RPC／流白名单；工具调用以 Host 用户权限执行，并继续遵循对应 Agent 的审批流程。远程客户端不能添加任意后端或端点。

## 安装

**两台电脑**均需已有兼容的 DeepSeek Harness。默认通过 npm 安装：

1. 打开 **插件管理 → 安装**，如果需要选择来源，选择 npm／包名安装。
2. 输入 **`dsh-desktop-remote`**，不附加版本号或渠道后缀。
3. 安装并重启 Harness。建议两端保持相同插件版本。

已有 CLI 的 `web` profile 可使用：

```sh
dsh plugin --profile web add -w dsh-desktop-remote
```

**GitHub 备用安装：**在插件管理的 GitHub 安装入口输入 `github:cjb1234567/dsh-desktop-remote`，无需固定 tag。CLI 备用命令：

```sh
dsh plugin --profile web add -w github:cjb1234567/dsh-desktop-remote
```

Desktop 的保留 `desktop` profile 请使用其自带插件管理或官方 launcher。DSH Desktop Remote 在 Harness 内运行，不是独立应用。详细要求见[安装指南](<docs/installation.zh.md>)与 [Host 兼容性](<docs/compatibility.zh.md>)。

## 连接两台电脑

1. **在 Host 上**打开插件的本地 LAN 设置。监听**默认关闭**。
2. 选择可信 IPv4 网卡与端口（默认 **`59290`**）；私密随机 token 自动生成。
3. 在监听停止时编辑参数，然后开启监听以保存并启动。运行期间参数只读。
4. 复制本机 Host 卡片显示的连接 URL，私下发送给另一台电脑。
5. **在客户端上**打开远程工作区入口，将 URL 粘贴到**连接 URL**并连接。也可以手动填写地址、端口与 token。
6. 选择 Host 的原生 Harness 工作区，进入其 UI 继续工作。

连接 URL 用于导入插件设置，**不是在浏览器中打开的远程网站**。仅连接其他 Host 时，客户端无需开启自己的 LAN 监听。请保持 Host 上的 Harness 运行，并只在可信网络中放行所选监听端口。

## 诊断日志

插件设置页提供**诊断日志**卡片：打包的插件已内置开发者收集地址（`diagnostics.uploadUrl`）和共享客户端上传令牌，点击**上传日志**即可把有界且已脱敏的诊断日志直接通过 HTTPS 发往该收集服务，**不会发送到已连接的远程 Host**；设置中可将地址/令牌改为自建收集端。当前版本不做后台自动上传。**导出诊断日志**可在断线或卡在重连时于本地下载 JSON 报告。Remote DSH 面板欢迎 Star 链接后的**问题反馈**按钮可提交问题或意见，默认附带最近的诊断日志。上传协议、反馈流程、采集范围与隐私边界见[客户端诊断日志](<docs/diagnostics.md>)。

## 安全

- **首次接触使用未认证发现，但可由 URL 指纹锚定。** `GET /lan/v1/host` 与 WebSocket upgrade 不携带凭据，只暴露公开 Host 元数据；共享 token 在 Noise 握手内提交，同一局域网的被动监听者看不到它。Host 面板生成的连接 URL 还带 `&fingerprint=`（Host 身份公钥的 SHA-256）；客户端在出示 token 证明前核对它，因此从可信渠道导入 URL 时首次接触已有锚点，路径上的中间人只能造成 DoS。手动填写地址或不带指纹的旧链接仍属 TOFU：依赖首次配对前应带外核对 Host 指纹。
- **token 与完整连接 URL 都是凭据。** URL fragment 可减少误发 HTTP 请求时的泄漏，但不代表可以公开分享。不得写入日志、截图、公开消息或版本库；泄露后请更换 Host token。
- **使用可信网络与防火墙。** 不要通过公网端口转发或公开隧道暴露 LAN 监听。优先绑定具体可信网卡，而非所有网卡。
- **原生权限保持生效。** 远程访问仍受 Host 校验的工作区／会话归属和固定端点白名单约束；LAN 连接不提供无限制访问。
- **终端以 Host 系统用户权限运行**，独立于 Agent 审批。终端默认开启，不需要时请在 Host 本地访问设置中关闭。
- **开发预览需明确授权。** `loopback.ports` 白名单默认为空，仅允许访问已授权的 Host loopback 服务。远程客户端不能修改插件自身访问设置。

共享访问前，请阅读[插件说明](<packages/plugin/README.md>)、[加密文档](<docs/end-to-end-encryption.md>)与[隐私说明](<docs/PRIVACY.md>)。

## 文档导航

- [文档索引](<docs/README.md>)
- [插件使用与配置](<packages/plugin/README.md>)
- [安装指南](<docs/installation.zh.md>) · [兼容性](<docs/compatibility.zh.md>)
- [网络连接](<docs/network.md>) · [加密](<docs/end-to-end-encryption.md>)
- [协议](<docs/protocol.md>) · [隐私](<docs/PRIVACY.md>)
- [更新记录](<docs/CHANGELOG.md>) · [开发路线](<docs/TODO.md>)

## 致谢与许可

从 0.3.4 起，本分支的原创部分采用 [MIT + No Capture（MITNC-1.1）](LICENSE)，源码可查看。未被条款排除的用户可按许可商用和转售。已发布的旧版本仍适用原许可。

感谢 **liguobao** 与 **DSH Remote contributors** 提供的 [ds-harness-remote](https://github.com/liguobao/ds-harness-remote)。上游代码保留 [MIT 许可](UPSTREAM-MIT.txt)，第三方组件沿用各自许可。

DSH Desktop Remote 不是 DeepSeek 官方产品。DeepSeek 及相关名称与商标归各自权利人所有。
