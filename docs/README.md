# DSH Desktop Remote 文档

DSH Desktop Remote 在已有 DeepSeek Harness 中提供远程工作环境入口。插件以 **IP + 端口直连**另一台电脑，不提供网络中继、账号登录认证或 P2P 协商。选择 Host 工作区后进入原生 DSH UI；会话、项目、工具执行与权限由 Host 管理。

网络通道由用户根据电脑与网络环境自行选择和配置，例如同一局域网或自建可信 VPN／专网；插件只使用该可信网络内可达的 Host IP 与端口，不集成或保证某个网络产品。减少中间依赖不等于保证所有环境的连通性与稳定性。共享 token、Noise IK 和 Host 原生权限仍然生效，不是免认证访问。

产品名为 **DSH Desktop Remote**；仓库、插件标识与 npm 包统一使用 `dsh-desktop-remote`。默认在插件管理中从 npm 安装 `dsh-desktop-remote`，不附加版本号或渠道后缀，跟随 [npm `latest` 发布版本](<https://www.npmjs.com/package/dsh-desktop-remote>)；GitHub 仅作备用安装来源。建议两端保持相同插件版本。旧名称仅见于历史记录，不提供旧名别名或设置自动迁移。

项目仓库：[cjb1234567/dsh-desktop-remote](<https://github.com/cjb1234567/dsh-desktop-remote>)。

## 开始使用

- [项目介绍](<../README.zh.md>)（[English](<../README.md>)）：产品能力与快速开始。
- [安装与连接](<installation.zh.md>)（[English](<installation.md>)）：两端安装、Host 监听、URL 导入、更新、卸载与排障。
- [插件使用指南](<../packages/plugin/README.md>)：连接面板、配置示例、远程工具、文件、终端和预览权限。
- [兼容性说明](<compatibility.zh.md>)（[English](<compatibility.md>)）：Host carrier、版本要求和实际能力边界。
- [客户端诊断日志](<diagnostics.md>)：自动上传/手动导出、采集范围与远端日志位置。
- [dsh-TUI](<dsh-tui.md>)：终端环境入口与当前限制。

## Agent 工作区

- [CodeX Remote](<codex-remote.md>)：Host App Server、工作区/会话投影、审批与文件/终端边界。
- [ACP Remote](<acp-remote.md>)：Cursor、Claude、Antigravity、Pi、OpenCode 的统一接入与后端能力。
- [ACP 接入说明](<acp-integration.md>)：后端命令、能力检测与启用方式。
- [OpenCode 原生归档](<design/acp-session-archive.md>)：限定范围的会话归档契约。

## 安全与隐私

- [网络与传输](<network.md>)：LAN 监听、连接流程、可达性及恢复边界。
- [端到端加密](<end-to-end-encryption.md>)：Noise IK、身份固定、握手内令牌证明与首次发现风险。
- [隐私说明](<PRIVACY.md>)：连接设置、身份、传输数据和删除边界。

**discovery 与 WebSocket upgrade 不携带凭据，共享 token 只在 Noise IK 握手内提交；生成的连接 URL 会携带 Host 身份指纹并在导入时先核对。** 手动输入或不带指纹的旧链接仍属 TOFU。连接 URL 是秘密凭据；仅在可信网络使用，首次配对前应带外核对 Host 指纹，不做公网端口转发或公共隧道暴露。监听默认关闭，终端以 Host 系统用户权限运行，开发预览默认不放行任何端口。

## 实现与维护

- [产品与设计](<design/README.md>)：定位、连接界面及共享模块职责。
- [Host 插件接入](<plugin-integration.md>)：插件运行时、官方 carrier 与权限边界。
- [线协议](<protocol.md>)：连接认证、加密、RPC、能力协商及受限文件/终端契约。
- [服务边界](<server.md>)：LAN 连接与独立服务组件的关系。
- [开发任务](<TODO.md>)：当前插件后续工作与待验收项。
- [更新记录](<CHANGELOG.md>)：版本记录。
- [开发约束](<../AGENTS.md>)：仓库构建、核心测试与安全约束。

使用指南以当前插件行为为准；线协议字段与安全约束以[协议](<protocol.md>)为准。历史版本记录不作为当前功能或兼容性承诺。
