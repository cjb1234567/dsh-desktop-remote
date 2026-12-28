# DSH Desktop Remote 兼容说明

DSH Desktop Remote 通过官方 Typert Remote carrier 进入另一台电脑的完整原生 DSH UI 与工作环境。会话、工具、权限和文件由 Host 保持；LAN 是连接方式，不是另一种 Agent 后端。

## 运行条件

- 两台电脑在实际运行的 profile 中，通过 DSH 官方插件管理安装 `github:cjb1234567/dsh-desktop-remote`。
- Host 必须提供官方 `typertGateway` 和受支持的 Remote carrier；本机须提供插件依赖的原生 connection 和 UI 模块。
- 开发依赖使用 Harness `0.3.0-rc.4`、Cordis `4.2.1`。插件声明 `engines.dsh: >=0.3.0-rc.4` 以及同样不设上界的 `@deepseek-ai/dsh-*` peer range，版本门禁不再拒绝后续 DSH 版本。早于 `0.3.0-rc.4` 的版本（含 DSH `0.2.x` 系列）被有意排除：其客户端 Remote API 早于本版本。包版本满足范围**不等于**其中每个 runtime 均已验收，也不保证未来不兼容的 API 变更会自动适配。
- 在认证加密通道内调用 `harness.transport.describe`，必须返回受支持的原生 Remote 格式。缺少能力发现、格式冲突或没有支持的 carrier 时，在进入工作区前拒绝。

源码包含受支持的较早会话格式归一化、缺失字体字段显示默认值，以及终端双向流对仍被识别之旧路径的兼容。这些是限定的兼容路径，不是任意 Harness 版本的协议翻译，也不能仅凭版本名称承诺可用。DSH `0.3.0-rc.4` 提供 Session V4 记录；插件按原样传递当前记录，不向旧客户端降级。

## 原生 UI 与访问边界

复用原生工作区、会话、对话、历史、模型与权限 UI。实际操作由 Host 已安装模块、协商能力和固定 allowlist 决定。安装了某个插件不代表其所有功能都能远程使用；只有允许的插件路由与 API 可以通过桥接。

- 文件使用官方 scope 内只读 API 或已授权 file-viewer provider。
- 工作区上传为独立有界操作，只到 Host 验证的当前会话工作区根，不提供任意路径或覆盖接口。
- 原生终端以 Host 用户权限运行，独立于 Agent 审批；同时校验 Host 本地开关、设备归属与连接输入权。
- Loopback 预览仅允许 Host 本地明确白名单中的 `127.0.0.1` HTTP/WS 端口。本机预览 URL 属于运行 Client 插件的电脑，不能当作任意浏览器设备都可访问的地址。
- Remote 不得修改本插件自身访问设置；不开放本机桌面操作、任意 service 或未知 endpoint。

## 网络条件

当前连接为直接 HTTP/WS LAN transport，使用共享 token 与 Noise IK。Host listener 默认关闭，启用后的默认绑定为 `0.0.0.0:59290`。防火墙须允许预期局域网访问，不自动回落公共中继。

discovery 与 WebSocket upgrade 不携带凭据；共享 token 仅在 Noise 握手内提交，被动监听同一局域网看不到它。生成的连接 URL 会携带 Host 身份指纹，客户端在出示 token 证明前核对，因此从可信渠道导入时首次连接已有锚点；手动输入或不带指纹的旧链接仍属 TOFU。请使用可信网络和可信 token 交付渠道。详见[网络](<network.md>)和[加密](<end-to-end-encryption.md>)。

## 验证边界

源码兼容、包范围、本机测试及构建成功不能代替跨电脑验收。具体目标版本、Windows/macOS/Linux 权限、休眠后恢复、长时间会话及复杂开发预览，需要各自的实际运行验证。本文不宣称这些组合已全部通过。

针对 `0.3.0-rc.4` 的本机验证包括：隔离 Web profile 中的插件激活与 Remote DSH 面板、两个隔离 Windows 实例之间的 LAN 连接、远程工作区列表、客户端界面切换到远程模式，以及 Host 上观察到的后续远程调用。完整对话轮次（测试 Host 未配置模型）、真实跨电脑链路、Desktop 与重连场景仍未验证。依赖 Host 本机桌面、账号、设备中心或插件事件的远程操作按设计仍不在固定 allowlist 内。

## 事实依据

[包范围与开发版本](<../packages/plugin/package.json>) · [能力校验](<../packages/plugin/src/client-capabilities.ts>) · [原生桥](<../packages/plugin/src/harness-remote-bridge.ts>) · [终端兼容](<../packages/plugin/src/terminal-carrier-compat.ts>) · [LAN transport](<../packages/plugin/src/lan-transport.ts>)

[English](<compatibility.md>)
