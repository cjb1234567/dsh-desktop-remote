# DSH Desktop Remote 设计文档

DSH Desktop Remote 在电脑之间提供完整原生远程 DSH UI 与 Host 工作环境入口。它复用官方 Typert Remote carrier、原生工作区、会话、工具和权限，LAN 是连接方式。

## 导航

| 文档 | 内容 |
| --- | --- |
| [产品定位](<PRODUCT.md>) | 用户目标、能力和边界 |
| [开发初衷](<rationale.md>) | 一段话：为什么只做连接，网络交给用户自己的 VPN／隧道 |
| [界面设计](<DESIGN.md>) | 电脑入口、连接设置、原生 UI 与状态 |
| [插件产品设计](<plugin/product-design.md>) | Host 与本机 Remote 用户路径 |
| [插件功能设计](<plugin/functional-design.md>) | 装配、LAN、业务桥、工具与恢复 |
| [共享基础](<shared-foundation.md>) | 身份、加密、协议与共享模块 |
| [可选账号中继技术方案（草案）](<network-relay.md>) | 控制面 WSS 与 WebRTC/TURN 数据面分离；大厂联合登录、设备授权、国内网络验收与实施阶段 |

使用方式见[根 README](<../../README.md>)和[插件集成](<../plugin-integration.md>)，安全与兼容见[网络](<../network.md>)、[加密](<../end-to-end-encryption.md>)及[兼容说明](<../compatibility.zh.md>)，线协议见[协议文档](<../protocol.md>)。

## 核心路径

1. 两台电脑在各自实际运行的 DSH profile 中安装并启用插件。
2. Host 本地显式启用 LAN listener，保存 IP、端口和共享 token。
3. 本机 Remote 面板导入连接 URL 或手动保存地址，连接后校验 Noise identity 与原生 carrier capability。
4. 选择 Host 原生工作区，使用原生会话与工具 UI。执行环境及数据保留在 Host。
5. 退出 Remote 明确返回本地；断线保持 Remote authority 并阻止离线操作，不静默切回本地。

## 共同约束

完整原生 UI 不意味着任意远程权限。Host 固定 allowlist、原生权限、只读文件 scope、受限上传、终端输入权和 loopback 白名单共同限制操作；Remote 不得修改本插件自身访问设置。

discovery 与 WebSocket upgrade 不携带凭据，共享 token 在 Noise 握手内提交。连接 URL 可携带 Host 身份指纹，导入后先核对再连接；手动输入或不带指纹的旧链接仍属 TOFU。只应在可信网络使用，并带外核对指纹；不宣称首次配对在不可信网络抵御主动中间人。

除标注为草案的文档外，本文档描述当前源码。草案描述拟议能力，实现前不代表当前行为；所有设计都不以历史记录或包版本范围代替实际两台电脑、真实平台及长期运行验收。
