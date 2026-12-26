# DSH Desktop Remote 协议与安全边界

本文描述当前仓库 `dsh-desktop-remote` 插件的实际 LAN 连接和业务 wire，不是外部协调站点、移动端或其他 Agent 的产品设计。产品目标是在本机 DSH 中进入远程 Host 的完整原生 DSH UI 与工作环境；业务由 Host 的官方 Typert Remote carrier 和原生服务执行，不建立另一套会话数据库或通用 Agent 接口。

当前插件入口强制不启用 Server：即使底层配置类型和共享包还存在账号、Relay、WebRTC 或历史 ApiProxy 类型，它们也不代表当前插件公开这些连接方式。LAN 失败不会回退公共站点。独立服务的范围见[服务边界](<server.md>)。

## 1. 实现依据和分层

```text
本机原生 DSH UI / Remote 工具
  → 本机插件控制面（DSH Connection 鉴权）
  → LAN HTTP discovery + WebSocket（无凭据，仅公开元数据）
  → Noise IK 加密通道（共享 token 在握手内提交）
  → Remote v1 RPC / event envelope
  → 固定 allowlist 的官方 Typert carrier / 文件 provider / upload / loopback
  → Host 原生 DSH 工作区、会话、权限和工具
```

主要源码入口：

- [插件启动](<../packages/plugin/src/index.ts>)、[本机控制运行时](<../packages/plugin/src/control-runtime.ts>)：关闭 Server 入口、组合 Host/Client runtime。
- [LAN listener](<../packages/plugin/src/lan-host.ts>)、[LAN transport](<../packages/plugin/src/lan-transport.ts>)、[LAN discovery](<../packages/plugin/src/lan-discovery.ts>)、[Client 连接](<../packages/plugin/src/client-connection.ts>)：路由、token、身份固定、握手和心跳。
- [Noise](<../packages/crypto/src/noise.ts>)、[共享 envelope / fragmentation](<../packages/protocol/src/index.ts>)：加密和编码。
- [ConnectionController](<../packages/plugin/src/connection-controller.ts>)、[RPC router](<../packages/plugin/src/rpc-router.ts>)、[Typert bridge](<../packages/plugin/src/harness-remote-bridge.ts>)：连接隔离、固定业务面与限额。

下文列出的 wire 和限制以这些源码为依据。共享包中未被当前 router 注册的旧方法，不属于可用能力；不得因类型存在而恢复旧协议。这里只记录实现，不承诺尚未实现的 TLS listener、自动 rekey、跨连接续传或通用反向代理。

## 2. LAN 配置、发现与首次信任

### 2.1 配置及默认值

配置由 Host/Client 本地保存，详见[配置解析](<../packages/plugin/src/config.ts>)：

| 项 | 当前默认 / 约束 |
| --- | --- |
| `lan.enabled` | `false`，必须显式开启 listener |
| `lan.bindAddress` | `0.0.0.0`；IPv4/IPv6 字面地址 |
| `lan.port` | `59290`；1–65535 |
| `lan.accessToken` | 默认空；开启 listener 时去除首尾空白后的长度至少 16 |
| `lan.hosts` | 显式配置的目标；每项有唯一导航 `id`、`name`、IP、port，可有独立 token |
| `connectTimeoutMs` | 10,000 ms |
| `handshakeTimeoutMs` | 10,000 ms；Client Noise wrapper 另有固定 10 s 等待 |
| `heartbeatIntervalMs` | 25,000 ms |
| `maxConnections` | 32，包含尚在握手的 socket |

只探测显式配置的 IP/端口，不做网络扫描、DNS 发现或账号设备列表查询。单目标 token 优先于公共 `lan.accessToken`。本地配置的 `host.id` 是导航标识，不是远端认证身份；discovery 只提供未认证公开元数据，认证必须使用通过 Noise 证明的真实 `deviceId`/公钥（已固定时以本地 pin 为准）。

### 2.2 令牌在 Noise 内提交的边界

LAN listener 是 **HTTP/WS，不是 HTTPS/WSS**。`GET /lan/v1/host` 和 `/lan/v1/connect` 的 WebSocket Upgrade 都不要求、也不校验 `Authorization: Bearer`；HTTP 层只暴露未认证的 Host 公开元数据（`deviceId`、`name`、`platform`、`identityPublicKey` 与版本），不携带共享 token 或其他凭据。

共享 token 只作为 Noise IK **第一条握手消息的加密 payload** 提交：`DSH-LAN-AUTH\0v=1\0`、Noise prologue 以及 **Noise 实际证明的 Client 静态公钥** 一起参与 `HMAC-SHA256(token, …)`。prologue 绑定 connectionId 与双方 deviceId；静态公钥绑定则确保证明只属于这条已认证的 Noise 身份。payload 的 AEAD key 由 `es` DH 与 transcript 派生，只有持有 Host 静态私钥的一方能解开。Host 在固定 Client 身份和接受业务连接之前校验，失败返回 `AUTH_INVALID`。

只绑定 prologue 是不够的：connectionId 由 Host 侧选择，伪造 Host 的中间人可以把真实 Host 的 connectionId 转给客户端，再拿到客户端对该 prologue 计算的 HMAC。绑定 Client 静态公钥后这条路被堵住——真实 Host 用 Noise 握手中实际证明的公钥重算 HMAC，中间人无法证明被害客户端的静态私钥；若它用自己的 key 建立 Host 侧会话，HMAC 又不匹配。因此：

- 局域网被动监听者拿不到 token，也拿不到可用证明；
- 伪造 Host 的主动中间人可以解开发给自己的 message 1，但只能得到绑定该连接与被害客户端静态公钥的 HMAC，不能反推 token，也不能把它移植到自己的 Host 会话；
- 若中间人只做原始 WS 转发，message 1 加密给中间人自己的 key，真实 Host 无法解密；
- token 太弱时仍可能被离线字典攻击。

真正的残留问题是首次连接使用的 Host 公钥来自未认证 discovery（TOFU）：中间人可以用自己的 key 冒充 Host，让客户端 pin 到伪造身份并在后续连接中继续信任它，从而把用户数据引向伪造环境；阻断握手则形成 DoS。连接 URL 可以携带 Host 身份指纹（§2.5）：客户端在发送 token 证明之前核对 discovery 公钥的 SHA-256，不一致即 `PEER_IDENTITY_MISMATCH`。因此从可信渠道导入的 URL 能在首次配对时锚定 Host 身份，主动中间人只剩 DoS；手动填写地址或没有指纹的旧 URL 仍是 TOFU，必须人工核对指纹后才算完成认证。

因此仍应在可信网络中使用，不要将 listener 暴露到公网。共享 token 的持有者具有配对资格；首次信任不是带外人工核验，不能用“启用了 Noise”代替该步骤。

### 2.3 HTTP / WS 路由

两个路由都不校验凭据，只验证请求 authority；token 证明在 Noise 握手内完成：

| 请求 | 返回 / 行为 |
| --- | --- |
| `GET /lan/v1/host` | JSON Host facts，`Cache-Control: no-store` |
| `GET /lan/v1/connect` + WebSocket Upgrade | 分配 connectionId，开始 hello / Noise |

- HTTP 层没有 401 token 分支。缺失或错误的 token 证明在 Noise 握手阶段以 `AUTH_INVALID` 拒绝，且发生在固定 Client 身份与接受业务连接之前；discovery 成功只表示公开元数据可读，不表示已获授权。
- 拒绝任何带 `Origin` 的请求；这是 Node transport 入口，不能作为浏览器直连网页或 CORS API。
- `Host` 必须是带正确本地端口的 IP 字面地址，并与 socket 的实际本地目的 IP 一致（含 IPv4-mapped IPv6 归一化）；拒绝 hostname、DNS/rebinding authority 和错误端口。
- 其他方法/路径返回 404；连接数达到上限时 Upgrade 返回 503。Client discovery 拒绝重定向。
- Host facts 为严格对象：`{deviceId,name,platform,identityPublicKey,clientVersion?,harnessVersion?}`。Client 限制响应 16 KiB；公钥为 32-byte X25519 的规范无 padding Base64URL（43 字符）。`deviceId` 1–128、`name` 1–80、`platform` 1–40，两个可选版本字段各 1–128 字符。

### 2.4 身份固定与配对提交点

Client 先检查本地已固定的真实 Host deviceId：同 ID 出现不同公钥立即拒绝。从连接 URL 导入的 Host 条目还保存 `identityFingerprint`；连接时先核对 discovery 公钥的 SHA-256，不一致即拒绝，不进入 Noise 或 token 证明。新 Host 只有在完成 Noise 私钥证明、且加密 `harness.transport.describe` 成功后才写入信任。

Host 对 hello 中已有 ID 的不同公钥提前拒绝，但**不会仅凭 hello 写入信任**。收到有效 Noise step 1、验证 Client static key 与加密 token 证明后，Host 才串行执行再次检查及持久化 pin，避免并发握手覆盖同一 ID 的另一公钥；之后才接受业务连接。

LAN channel 的安全上下文为 `kind: "local-pairing"`；它不要求账号 membership。ConnectionController 仍要求正确 Noise 协议、非空 connectionId，以及本机已信任的 deviceId/公钥。不同设备可同时连接；同设备的新连接替换其旧连接，不影响其他设备。router、stream、transfer、upload 和 loopback handle 均按 connectionId 隔离，旧异步结果不能关闭或污染后继连接。

### 2.5 连接 URL 不是网页

[连接 URL 编解码](<../packages/plugin/src/lan-url.ts>)使用：

```text
http://IP:port/#token=encodeURIComponent(token)
http://IP:port/#token=encodeURIComponent(token)&fingerprint=<64-hex>
http://[IPv6]:port/#token=encodeURIComponent(token)&fingerprint=<64-hex>
```

`fingerprint` 是 Host 身份公钥原始 32 bytes 的 SHA-256（64 位小写十六进制），由 Host 面板在生成分享链接时写入；它是可选的，没有它时连接仍按 TOFU 处理。Client 导入后，在建立 Noise、发送 token 证明之前，用 discovery 返回的 `identityPublicKey` 重算指纹；不一致立即 `PEER_IDENTITY_MISMATCH`，不会向可疑 Host 出示证明。指纹本身不是秘密，但与 token 同处 fragment，随整条链接一起按凭据交付。

这只是可导入的连接资料，不是 Host 提供的可浏览 UI。fragment 可减少误导航时把 token 发给 HTTP 服务的风险，但整个链接仍是秘密凭据，不应记录或公开。导入只更新本地连接配置，不自动浏览该 URL。

编解码拒绝 DNS、wildcard 目标、凭据 authority、query、非根路径、控制字符及非规范编码。URL 最长 16,384 UTF-16 单元，token 最长 1,024；token 不自动 trim，fragment 必须精确 round-trip `encodeURIComponent`。`fingerprint` 必须是小写十六进制 64 字符且位于 token 之后，重复、截断、大写或其他参数一律拒绝。省略端口按 80 解析；IPv6 使用规范小写压缩形式。

## 3. LAN hello、Noise 与传输帧

### 3.1 明文 WebSocket 控制帧

LAN 控制帧**不使用**旧协调 Server 的 `{v,id,timestamp,payload}` envelope：

```json
{"type":"hello","deviceId":"client-id","targetDeviceId":"host-id","identityPublicKey":"base64url-key"}
{"type":"hello.ack","connectionId":"host-generated-id","deviceId":"host-id","targetDeviceId":"client-id"}
{"type":"handshake","step":1,"data":"base64url-noise-message"}
{"type":"handshake","step":2,"data":"base64url-noise-message"}
{"type":"ping"}
{"type":"pong"}
```

Client 发送 hello 与 step 1，Host 发送 ack 与 step 2。hello、hello.ack 都不携带 token；step 1 的 Noise IK message 1 payload 是加密 token 证明，Host 校验失败时不写 pin、不接受业务，并以 `AUTH_INVALID` 关闭。hello 必须指向当前 Host，Client ID 非空、不超过 128 字符且不能等于 Host ID，公钥须解码为 32 bytes。未知帧、错误阶段/step、错误目标或握手前 binary 数据均拒绝。`ping`/`pong` 不携带业务数据；当前 timeout 依据最近收到帧的时间，不应误写成只计算有效 pong。

WS 禁用 per-message deflate，单帧上限 1 MiB，text 控制帧上限 16 KiB；Host 排队输入累计超过 2 MiB 即关闭。Host 从 socket 接受时启动握手超时；Client 分开管理连接和握手超时。默认每 25 s 发送 ping，超过 3 倍间隔没有收到帧则断开。Host 失败时用 WS close code 4000 及安全错误码说明原因，并终止 socket。

### 3.2 Noise suite 和身份绑定

固定 suite：`Noise_IK_25519_ChaChaPoly_SHA256`；Client 是 initiator，Host 是 responder。static keys 保存在各端，不发送私钥。双方实际握手 static key 必须与预期公钥一致。Prologue 是以下精确 UTF-8 字符串（`\0` 为 NUL）：

```text
DSH-REMOTE\0v=1\0connection=<connectionId>\0host=<Host deviceId>\0client=<Client deviceId>
```

ID 必须非空且不包含 NUL。加密/解密交给 Noise 库维护双方向独立 nonce；重放、乱序或篡改导致认证失败并关闭通道，不接受调用方提供 nonce。IK message 1 的 payload 承载共享 token 证明，和其他握手 payload 一样由 Noise AEAD 保护；只有持有 Host 静态私钥的一方能解开或替换它。当前 wrapper 没有自动 rekey 协商，不能把自动轮换写成已实现能力。确定性基线见 [Noise 向量](<../fixtures/crypto/v1/noise-ik.json>)。

### 3.3 Binary 数据面与 fragmentation

握手完成后，每个 WebSocket binary message 是一条 Noise ciphertext，不再套 Relay JSON/Base64。解密后的 plaintext 是小型 Remote JSON，或 secure fragment。

Noise transport 单消息 ceiling 为 65,535 bytes（包含认证 tag）。超过 48 KiB 的 Remote JSON 先分片、逐片加密，不能把大 JSON 直接交给 Noise：

| fragment 字段 | 编码 |
| --- | --- |
| magic | ASCII `DSHF`，4 bytes |
| version | 1 byte，当前 1 |
| messageId | uint32，非零，big-endian |
| index / total | 各 uint16，big-endian，index 从 0 开始 |
| totalBytes | uint32，big-endian |
| payload | 最多 48 KiB，最后一片可较短 |

完整消息最多 4 MiB，每方向最多 8 个在途重组。total 必须与总字节数对应；首片、顺序、每片精确长度、重复和一致性都校验，违规关闭通道。仅在当前 authenticated channel 内重组，断线清空。发送串行队列最多 8 MiB / 256 消息；WebSocket bufferedAmount 超过 512 KiB 时等待回落，最多 10 s，失败关闭，不无限积压。

## 4. Remote v1 envelope、RPC 和能力

解密后的业务消息使用 UTF-8 JSON：

```json
{"v":1,"id":"request-id","type":"rpc.request","timestamp":1790000000000,"payload":{"method":"harness.remote.call","params":{"endpoint":"session/list","payload":{"args":{"_request":{}}}}}}
```

这里仅展示载体形状，具体 endpoint 的 unary/stream 类型与 payload 必须遵循官方 Typert descriptor。`timestamp` 是 epoch milliseconds；ID 只用于关联，不是授权。共享 envelope 定义 `rpc.request|rpc.response|rpc.error|event|ping|pong`；当前 Host router **只接受 `rpc.request`**，其 payload 必须精确为 `{method,params}`。不支持的业务方法返回 `METHOD_NOT_FOUND`。

```json
{"v":1,"id":"response-id","type":"rpc.response","timestamp":1790000000001,"payload":{"requestId":"request-id","result":{}}}
{"v":1,"id":"error-id","type":"rpc.error","timestamp":1790000000001,"payload":{"requestId":"request-id","code":"METHOD_NOT_ALLOWED","message":"Safe explanation","retryable":false}}
```

响应/错误按 `requestId` 关联；事件不是 RPC 完成信号。每连接最多 128 个正在处理的 RPC。Client LAN core 默认 RPC 等待 60 s；超时不代表 Host 未执行，迟到响应不可当作新的请求结果。不得在结果未知时盲目重放 Prompt、审批、终端输入或其他 mutation；`retryable` 也不是自动重试许可。

### 4.1 实际注册的方法

| 方法 | 用途 |
| --- | --- |
| `harness.transport.describe` | Params 严格 `{}`，返回 `{capabilities:string[],workspaceTypes?:[]}` |
| `remote.history.configure` | 严格 `{compact:boolean}`，回显模式，只影响本连接 |
| `harness.remote.call` | 官方 Typert unary carrier |
| `harness.remote.stream.open/close` | 官方 stream carrier |
| `harness.remote.transfer.open/chunk/commit/read/close` | Typert 大请求/响应和大 stream item |
| `fileviewer.call` | 可选 File Viewer provider 只读桥 |
| `plugin.route.call` | 仅固定插件路由和操作 |
| `workspace.upload.open/chunk/commit/abort` | 当前会话可信根目录上传 |
| `loopback.call` | 显式白名单端口 HTTP/WS 预览 |

没有 `harness.api.*`、旧 `sessions.*`/`sync.from`、外部 Agent RPC 或通用工具执行入口。

### 4.2 加密后的能力发现

必须完成 Noise 后调用 `harness.transport.describe`，不能从 discovery 中的版本字符串推断权限或业务格式：

- 官方 carrier 存在时，只声明 `harness.remote.v1` 或 `harness.remote.v3` 之一，并声明 `harness.remote.transfer.v1`；Client 拒绝两种 Session 格式同时宣告。
- `harness.remote.v3` 表示官方 Session V3，当前维护目标是原生 DSH 0.2.x；v1 是旧 Typert Session 格式，不是 ApiProxy。Client 在选择 target 前检查兼容性：旧格式 Client 拒绝 V3 Host；V3 Client 可连接旧 Typert Host，并通过现有[显示兼容层](<../packages/plugin/src/session-format-compat.ts>)归一化 page/follow header、事件和 surface replace 等。此单向 Client 展示适配不是第二套 Host 业务协议，不写本机会话存储，也不恢复 ApiProxy。
- bridge 存在时附加 `harness.remote.stream.transfer.v1`；当前 router 附加 `remote.history.compact.v1`。
- `harness.terminal.v1` 要求 carrier 存在且 Host 开启终端；`loopback.http-ws.v1` 要求 Host 有允许端口；`fileviewer.read.v1` 要求 provider 服务存在；`plugin.route.v1` 要求注入可用 dispatcher。
- `workspace.upload.v1` 表示实现上传协议，不保证每个会话都有可写根目录。当前 `workspaceTypes` 可为空，不代表存在其他后端。

能力缺失、探测不支持或 Host 无官方 carrier 时拒绝相关功能，不回退 ApiProxy、本机服务或猜测业务模型。

## 5. 官方 Typert Remote bridge

### 5.1 call 与 Peer

`harness.remote.call` Params 为严格 `{endpoint,payload}`；endpoint 最长 128 字符，只接受 `$events`、`$events/result` 或单个 `namespace/method` 形状，且必须命中固定 allowlist。Result 保持官方 `{ok:true,value?}` 或 `{ok:false,error:{code,message,details}}`，外层 Remote response 不代表内层 `ok:true`。

认证通过后每连接创建 Host 官方 owner Peer，用于 RPC、stream、事件结果和固定插件 Fetch 路由；不接受 Client 提交 principal/Peer，不复用浏览器 Peer，断线 dispose。调用使用启动时捕获的本地 dispatcher，避免 Client target switch 引发递归。Host 用户/原生服务权限继续生效；这不是绕过 Host 权限的任意 Cordis 反射入口。

### 5.2 当前固定 endpoint 集合

以下是 [bridge allowlist](<../packages/plugin/src/harness-remote-bridge.ts>) 的分组记法：每个后缀均是独立固定 endpoint，**不是 namespace wildcard**。实际 unary/stream 属性由官方 descriptor 决定。

| namespace | 固定 methods |
| --- | --- |
| 全局事件 | `$events`、`$events/result` |
| `agentPresets` | `list, read, select` |
| `commands` | `execute, list` |
| `credentials` | `describe, set, unset` |
| `directoryPicker` | `list` |
| `fileReferences` | `list` |
| `goals` | `clear, complete, create, edit, pause, resume` |
| `job` | `list, follow` |
| `llm` | `discoverModels, listConfigurableProviders, listProviders` |
| `messageFeedback` | `delete, list, put` |
| `pluginInventory` | `list` |
| `pluginManager` | `listBundles, listPlugins, setBundleEnabled, setPluginEnabled` |
| `permissionPresets` | `catalog` |
| `schedule` | `list, catalog, history, update, delete` |
| `session` | `attachment, cancel, canOpenWorkspacePath, control, create, follow, fork, list, modelCatalog, page, prompt, projections, initializeDefaultModel, workspacePathApplications, rename, search, selectModel, updateQueue` |
| `remoteAccess` | `follow` |
| `sessionReferenceResolver` | `candidates` |
| `settings` | `describe, mutate, replace, update` |
| `skills` | `list` |
| `subagents` | `interruptByParent, list, prompt` |
| `userQuestions` | `answer, attachWait` |
| `claudeCodeMods` | `watchBand, pressBand`（官方可选功能，不是外部 Agent 接入） |
| `workspaceFiles` | `list, stat, read, readBytes, readAll, readRelated, changes` |
| `officeToPdf` | `render, generation` |
| `workspace` | `archiveSession, create, delete, follow, insertBefore, insertSessionBefore, rename, unarchiveSession, initializeDefault, pinSession, unpinSession` |

终端是另一个固定策略集合，见下一节。禁止 native picker、`directoryPicker/createDirectory`、`session/openWorkspacePath`、Settings document open、Agent Preset copy/delete、动态 package/source/runtime 管理及任何未列出的 endpoint。Client 的 `dynamicCordisRunner/*` 留在本地 Gateway，不转发到 Host。

关键附加边界：

- `settings/update|replace|mutate` 禁止修改 `dsh-desktop-remote` 及其他受保护 Remote namespace。Host 访问设置只能本地改。
- `commands/execute` 只接受严格 `{args:{agentId,line,images? | submittedAttachments?}}`；agentId 最长 128，line 最长 2048，附件只能是空数组且不能同时提供两个字段。按 Host Session 代际选择字段，命令解析、Agent scope 和执行由 Host 官方注册表负责。
- 插件启停只接受官方 `{args:{id,enabled}}` 或 `{args:{name,enabled}}`；Host 重新查询实际 inventory，拒绝未知、只读、Remote 自身及包含 Remote 的 bundle。不能以 stream 调用，不能安装、移除或调用其他管理方法。
- `directoryPicker/list` 可降级为 Host 本地受限单层目录元数据枚举，不读取文件正文；`session/canOpenWorkspacePath` 返回能力布尔值不等于准许 native open。
- `workspace/create` 是明确的目录创建例外：Host 拒绝空、NUL、相对路径和根目录，在 Host 用户权限下递归创建，再以同一路径交官方注册。保留空格和符号链接路径语义；注册失败不递归删除已创建目录。不能扩展为通用 mkdir/write RPC。
- Settings、credentials、模型配置和任务操作仍由 Host 原生服务校验；不能把历史文档中的额外 schema 限制误写为当前 bridge 已实现的校验。credential 值、模型 key 和业务内容不得写 Remote 日志。

### 5.3 stream、事件与恢复

Open：`{streamId,endpoint,payload,transferFrames?:boolean}`；Close：`{streamId}`，均为严格对象。streamId 1–128 字符，每连接最多 16 条。Settings 和 pluginManager 不可作 stream；终端区分固定 call/stream。普通会话/fork 使用官方 session address；subagent address 只能依官方 catalog 的 origin 判定，不能仅凭 parentSessionId 猜测或降级地址绕过校验。

```json
{"v":1,"id":"event-id","type":"event","timestamp":1790000000002,"payload":{"event":"harness.remote.frame","data":{"streamId":"s","hasValue":true,"value":{}}}}
```

`hasValue:true` 且省略 `value` 表示原生 stream 的 `undefined` item，不是结束。结束事件是 `harness.remote.stream.closed`：`{streamId,reason,failure?}`，reason 为 `cancelled|completed|failed|peer-disconnected`；failed 可带规范化 `{code,message,details}`，Client 应拒绝对应 iterator。

`$events` 承载官方事件，waterfall 结果通过 `$events/result` 返回同 Host/Peer，不创造第二套权限 ID 或授权状态机。问答按官方待答/continued/settled 状态、callId 和 timer 执行，断线释放 claim，不重放回答；不得伪造持久审批授权。

当前事件没有插件自建全局 seq replay buffer；不提供 `sync.from`、旧 `sessions.get` 或历史 replay-window 保证。断线后重建 Noise、重新发现能力、重新打开官方 streams 并读取原生 history baseline。Prompt、审批、终端 write/resize 不随恢复重放。

`remote.history.configure {compact}` 默认 false，只影响本连接的历史 page 和 follow snapshot，断线重置；工具参数/输出使用有界摘要，保持正文、顺序、游标、生命周期和错误关联。实时流和审批不精简，不修改 Host 原始记录，也不保证降低 Host 读取历史成本。

### 5.4 Typert 大载荷 transfer

transfer 是同一官方 carrier 的有界包装，**不是工作区文件上传**：

| RPC 后缀 | Params / Result |
| --- | --- |
| `open` | `{transferId:UUID,totalBytes,totalChunks}` → `{opened:true,transferId}` |
| `chunk` | `{transferId,index,data}` → `{accepted:true,transferId,index}` |
| `commit` | `{transferId}` → `{kind:"inline",response}` 或 `{kind:"chunked",transferId,totalBytes,totalChunks}` |
| `read` | `{transferId,index}` → `{transferId,index,data}` |
| `close` | `{transferId}` → `{closed:boolean,transferId}` |

- 重组输入是 UTF-8 JSON `{endpoint,payload}`，重新经过同一 allowlist。每块解码后 512 KiB，末块精确剩余长度；标准 canonical Base64（不是 Base64URL）。索引从 0 严格顺序、恰好一次，块数必须等于 ceiling(totalBytes/chunkBytes)。
- 单项最多 288 MiB，每连接输入/输出各最多 2 个，2 min idle 到期。重复活动 ID、长度不符、乱序或非规范 Base64 拒绝；断线清空。commit 消费输入，≤2 MiB 响应内联，更大结果保留为输出 transfer。
- Client 对直接调用的 `RESPONSE_TOO_LARGE` 有一次现有分块重试路径；它不是通用幂等保证，其他失败/超时不得自动重放 mutation。
- Client 需先确认 `harness.remote.stream.transfer.v1` 才显式设置 `transferFrames:true`。超过 4 MiB 的 item 发送 `{streamId,hasValue:true,transfer:{kind:"chunked",transferId,totalBytes,totalChunks}}`，不同时含 value；read/close 后重组为完整原帧，核对 streamId，禁止嵌套 transfer。
- Host 在该项 read 完并 close 前暂停 source，后续 delta/closed 不可越过。提前 close、取消、断线、乱序读取、idle 均终止该流并释放数据；不能截断正文或工具结果伪装成功。Client stream 等待队列上限 256 项 / 4 MiB。

## 6. 受限文件与终端

### 6.1 官方只读文件 carrier

文件树和预览复用固定 `workspaceFiles/*`、`officeToPdf/generation|render`，不新增任意 filesystem RPC。Host 官方 scope、文件系统授权、分页、版本和大小限制继续生效。`list`/`changes` 限于工作区；读取可能包括 Session 已授权的工作区外文件，**不能把“只读”误写成只能读 cwd**。

[bridge](<../packages/plugin/src/harness-remote-bridge.ts>)仅为 `workspaceFiles/readBytes` 与 `officeToPdf/render` 的原生二进制 `data` 转为 JSON 标准 Base64；Client 恢复 bytes。版本差异只做已有参数封装适配（例如 byte range 的 options 和 changes 的 path），不放开新方法。

[Remote 工具下载](<../packages/plugin/src/remote-file-download.ts>)通过官方 stat/readBytes 以 256 KiB 分块读取，单文件最多 50 MiB；核对 absolutePath/version/bytes/offset/eof，最后再次 stat。只在运行本插件的机器 Downloads 下排他创建新目录和文件，失败清理部分下载，不覆盖已有文件、不向模型返回文件正文。此 Client 限额不是所有文件 preview 的 Host 全局配额。

### 6.2 File Viewer provider

存在 `fileviewer.read.v1` 时可用 `fileviewer.call`：严格 `{endpoint,payload}`，只允许：

- `stat`：`{path:locator}`；
- `readRange`：`{path,offset,length}`，offset 非负安全整数，length 1–524288；
- `list`：`{path}`，结果最多 1000 项。

Host 必须调用已安装的 `fileViewerHost`/provider 处理 locator 和根目录授权，并验证返回 schema/大小；不能用 Node filesystem 绕过 provider。禁止 readHead、openExternal、写入、删除、重命名、执行及任意 endpoint，安全错误不回显原始 filesystem 异常。每次服务调用超时 30 s。

[Client File Viewer provider](<../packages/plugin/src/remote-file-content-provider.ts>)另有“另存为”策略：LAN/直接 P2P 最多 1 GiB，TURN 最多 100 MiB，Relay/未知路径禁用；它仍通过上述只读 range 读取，不是新增 Host download RPC，也不同于 Remote 工具的 50 MiB 下载限制。

### 6.3 Host 可控终端

`terminal.enabled` 默认 true，开关仅 Host 本地可改并立即作用于后续调用；关闭返回 `TERMINAL_DISABLED`。能力为 `harness.terminal.v1`：

- unary：`terminal/environment|shells|list|create|write|resize|rename|close`；
- stream：`terminal/follow|retain`。

终端是对受信任 Remote 设备的 shell 授权，使用 Host 用户执行权限，**不受 Agent 逐次审批保护，cwd 不是 filesystem sandbox**。不提供 wildcard、exec、spawn 或任意 uplink RPC。

[终端策略](<../packages/plugin/src/terminal-policy.ts>)在 Host 生命周期内记录 `(sessionId,terminalId) → deviceId`，最多 256 项；list 只返回本设备归属，不能接管本地或其他设备终端。write/resize 还必须匹配当前连接 follow 建立的 attachment，断线结束 follow/retain；关闭成功释放归属，Host 重启不恢复进程。

新版官方 `terminal/attach` 双向流由[兼容 carrier](<../packages/plugin/src/terminal-carrier-compat.ts>)在两端本地适配为现有 follow/write/resize，而不是公开通用双向接口。输入 seq 从 1 递增，Host ack 才完成 write/resize，每 attachment 最多 32 待确认输入；队列最多 64 项 / 256 KiB，原生 Client 输出队列最多 256 项 / 4 MiB。拒绝、取消、断线不确认或重放输入；重连读取官方有界屏幕快照，不保证保留每一行输出。

## 7. 受限 loopback HTTP/WebSocket 预览

`loopback.http-ws.v1` / `loopback.call` 使用现有 token 配对、身份固定与 Noise 业务通道。[请求 schema](<../packages/protocol/src/loopback.ts>)与[Host 实现](<../packages/plugin/src/loopback-host.ts>)的边界：

- `loopback.ports` 默认空，Host 本地配置，最多 16 个，1024–65535；保存立即生效。撤销端口关闭所有连接中该端口的活动/等待句柄，丢弃缓存，不恢复旧 handle。
- 目标固定 IPv4 `127.0.0.1`。不接受 hostname、URL、DNS、CONNECT、TLS、任意目标 IP 或通用 TCP tunnel。
- 允许 GET/HEAD/POST/PUT/PATCH/DELETE/OPTIONS；授权端口意味着允许与该服务交互，**不是只读预览授权**。
- path 为单斜杠开头、最长 8192 的相对服务路径，拒绝 `//`、反斜杠和控制/空白字符；headers 最多 64 对，WS protocols 最多 16 个，遵循固定 token/长度 schema。

| op | Params（省略 op） | Result |
| --- | --- | --- |
| `describe` | 无 | `{ports:number[]}` |
| `http.open` | `{id:UUID,port,path,method,headers,body?:base64}` | `{status,headers}` |
| `http.read` | `{id}` | `{data:base64,done:boolean}` |
| `ws.open` | `{id,port,path,headers,protocols}` | `{protocol:string}` |
| `ws.send` | `{id,data:base64,binary:boolean}` | `{sent:true}` |
| `ws.read` | `{id}` | `{messages:[{data,binary}],closed:boolean}` |
| `close` | `{id}` | `{closed:true}`，幂等 |

每连接最多 16 handles，60 s 无 RPC 活动进入回收；断线全部清理。同句柄只允许一个在途 read。HTTP 头/读取等待 20 s，请求体最多 1 MiB、响应最多 64 MiB，每次读最多 64 KiB；WS 单消息最多 256 KiB，待消费队列最多 1 MiB / 256 消息，read 最多等 20 s。Host 不自动跟随 HTTP/WS 重定向，不记录 headers/body/query。

[本机预览代理](<../packages/plugin/src/loopback-preview.ts>)只监听本机 `127.0.0.1` 随机端口，每 Host 端口使用独立随机 `dsh-<192-bit secret>.localhost` origin；校验完整 Host 及有值的 Origin，拒绝 service worker，移除 hop-by-hop 头、Cookie Domain 和跨 origin 重定向，按授权目标重写上游 Origin。临时预览域名也是访问凭据，退出 Remote/断线关闭 listener。

UI 入口用于 Desktop 或连接本机 Harness 的浏览器；不承诺移动端、外部 Remote Web preview gateway 或硬编码远端 localhost URL。浏览器须支持 `.localhost` loopback 解析。浏览器→本机代理、Host→服务这两段是本机 HTTP/WS，不宣称 TLS；跨机业务段由 Noise 保护。

## 8. Workspace upload

`workspace.upload.v1` 是独立的当前会话根目录写入例外，不扩展只读文件、图片 transfer 或任意路径 RPC。[authority resolver](<../packages/plugin/src/workspace-upload-authority.ts>) 对原生 Session V3 经当前官方 Peer 的 `session/list` 精确匹配可见 sessionId，优先使用 Host 投影 `workingDirectory`，缺失时使用会话头的绝对 cwd；CodeX / ACP 只使用各自的 Host 会话权限解析器。未知或不可见会话不回退到 Client 自报目录或进程默认目录。

Desktop 在远程对话中拖入普通文件时，按下列四个方法经本机控制通道转交文件名和分块数据，不接受本机路径。每次选择或重连会更新本机选择标识，失效选择不能向新连接续传；标识不进入远端 RPC。只在确认提交后才将 Host 返回的相对路径插入原会话草稿。

### 8.1 四个严格 RPC

所有 Params 拒绝额外字段。sessionId 1–512 字符；uploadId 是 Client **open 前**生成的 UUID，绑定创建它的连接和会话，不支持跨连接续传。

| RPC | Params | Result |
| --- | --- | --- |
| `workspace.upload.open` | `{sessionId,uploadId,name,totalBytes}` | `{uploadId,chunkBytes}` |
| `workspace.upload.chunk` | `{sessionId,uploadId,offset,data}` | `{uploadId,receivedBytes}` |
| `workspace.upload.commit` | `{sessionId,uploadId}` | `{name,path,bytes}` |
| `workspace.upload.abort` | `{sessionId,uploadId}` | `{aborted:true}` |

[实现](<../packages/plugin/src/workspace-upload.ts>)及[路径限额](<../packages/plugin/src/workspace-transfer-limits.ts>)：

- totalBytes 为非负整数，允许零字节。Host 验证路径为 LAN/直接 P2P 时最大 1 GiB（1,073,741,824 bytes），TURN/Relay/未知最大 20 MiB。open/chunk/commit 都重新检查，较大传输降级到中继时拒绝并清理；当前插件 LAN 路径不自动降级。
- name 是单个文件名，UTF-8 最多 220 bytes；禁止 `/`、`\`、ASCII 控制字符、DEL、`<>:"|?*`、`.`/`..`、尾部点/空格、Windows 保留名和 `.dsh-upload-` 前缀。不接受 cwd、目录或路径。
- 当前 open 返回 chunkBytes=2097152，表示每块解码后最多 2 MiB。JSON/base64 请求编码后严格小于 4 MiB 安全消息上限，再由 SecureMessageCodec 切分成小帧加密传送。data 为标准 canonical Base64（含必需 padding），不是 Base64URL；不可为空，offset 必须等于已确认累计 receivedBytes，总量不能超过声明。Client 按切片编码并核对回包，不展开整个文件或重复追加。60 MiB 文件最多需 30 次 chunk 确认，而原 64 KiB 分块需 960 次。
- 收满才能 commit；零字节可直接 open→commit。Host flush 后以 hard-link 原子、无覆盖发布；文件、目录、符号链接均不覆盖。同名尝试 `name (1).ext` 等，最多 10,000 候选；返回 path 精确等于 `./` + 最终 name，bytes 等于声明值。
- abort 只删除同会话的未提交上传；不存在/已提交时幂等成功，不删除发布文件。其他会话活动句柄返回 `UPLOAD_NOT_FOUND`，不能破坏原上传。

### 8.1.1 LAN 可选二进制分块

仅在已认证的 LAN 连接经 `harness.transport.describe` 声明 `workspace.upload.binary.v1` 且支持 `workspace.upload.v1` 时，新客户端可对 `workspace.upload.chunk` 使用二进制编码。旧端和非 LAN 仍使用上述 JSON/Base64。浏览器到本机的控制接口不变。禁止在结果未知时换编码重发。

在 SecureMessageCodec 分片和 Noise 加密之前，消息为 ASCII `DUP1`、4 字节大端无符号头长度、最多 4096 字节 UTF-8 JSON 头（严格 `{id,timestamp,sessionId,uploadId,offset}`）和 1 至 2097152 字节原始数据。类型固定为 v1 `rpc.request`，方法固定为 `workspace.upload.chunk`；不可指定其他方法、路径或权限。接收端解密重组后恢复同一请求，沿用既有会话、顺序、长度、目录验证和 JSON 确认。客户端至多预读下一块，提交前检查全部确认。

### 8.2 落盘、清理与未知结果

每连接最多 2 个活动上传；在可信根目录排他创建随机 `.dsh-upload-*.part`，权限 0600。根目录经 realpath 和 dev/ino 验证，写块和发布前重新解析会话 authority 及目录身份；临时文件发布/清理也检查身份，不跟随替换后的根目录或删除替换条目。Host 本地进程仍有原有权限，本协议不隔离恶意本地进程并发改目录。

每次目录 authority lookup 最多 15 s，未提交数据 2 min idle 后由周期/下一调用清理。失败、取消和断线清理未提交临时文件；崩溃残留不能续传。

原子发布是提交点：之后 abort、断线和 Client 取消不能撤销文件。每连接最多缓存 64 个提交结果、最多 2 min；缓存内同 session/uploadId 的 commit 重试回原结果，不重复发布。open/chunk 不幂等重放；chunk 结果未知或 commit 缓存过期时不得盲目重试。commit 超时可能已落盘，重新上传使用新 UUID 且可能出现自动改名副本；abort 成功不能证明此前没有提交。

文件路径只作为普通草稿文本引用，不新增会话 attachments/content part。Client 切换 Host/会话/连接对象时取消旧未完成上传，不把迟到结果加入新草稿；已发布文件保留。文件内容、文件名和绝对路径不写 Remote 日志。

### 8.3 上传错误

外层仍为 Remote rpc.error，安全 message 不含路径、内容、原始异常或 stack。主要扩展码：

| code | 含义 |
| --- | --- |
| `INVALID_MESSAGE` | schema/额外字段/声明大小/Base64 字符串长度失败 |
| `FEATURE_NOT_SUPPORTED` | 未安装上传处理器 |
| `UPLOAD_INVALID_NAME` | 非法文件名 |
| `UPLOAD_ID_IN_USE` | 活动或缓存中的 UUID |
| `UPLOAD_LIMIT` | 活动数或路径大小限额 |
| `UPLOAD_WORKSPACE_UNAVAILABLE` | 无可信绝对工作区 |
| `UPLOAD_WORKSPACE_CHANGED` | authority、根目录或临时条目改变 |
| `UPLOAD_NOT_FOUND` | 无句柄、已过期、会话不符或无 commit 缓存 |
| `UPLOAD_INVALID_CHUNK` | 错偏移、非规范/空/超限块 |
| `UPLOAD_INCOMPLETE` | 未收满 |
| `UPLOAD_NAME_CONFLICT` | 所有候选名称被占用 |
| `UPLOAD_TIMEOUT` | authority lookup 超时 |
| `UPLOAD_CLOSED` | 连接已关闭 |
| `UPLOAD_FAILED` | 安全归一化的内部失败 |

失败可能清理活动上传；除了有效 commit 缓存外，不自动重放有副作用的调用。authority 错误也可能来自原生服务，不应把此表当作所有失败的穷举。

## 9. 固定插件路由

`plugin.route.v1` / `plugin.route.call` 不是任意插件反向代理。[Host bridge](<../packages/plugin/src/plugin-route-bridge.ts>)只允许严格 `{route:"api/bot",body:{endpoint,payload?}}`，payload 只能是普通 JSON object 或 null；禁止路径变体、query、官方 Harness 路由和任意其他插件。

固定操作：

```text
state models efforts exchange earlier usage room-progress schedules
create-bot duplicate-bot update-bot delete-bot set-main set-flags
create-room update-room delete-room
add-agent agent-session agent-adopt agent-archive agent-rename remove-agent
send btw btw-cancel room-continue answer-question dismiss-question view-reply
approval-answer stop-member-work
```

`approval-answer` 仅允许 `allow`（单次）或 `reject`。卡片、问题、会话身份和结果由 Host DS Bot 原生 handler 校验；不开放安装升级、凭据、connector、能力脚本、memory 写入、任意调度 mutation 或浏览器控制。请求和响应序列化最多 4 MiB，超时 30 s，返回 `{status,json}`，必须读取内层业务成功/失败。

[dispatcher](<../packages/plugin/src/plugin-route-dispatcher.ts>)优先使用官方 Connection shared Fetch handler，并绑定当前认证 Peer；只有旧 carrier 缺失时才使用既有认证 loopback HTTP，不是新增公网 listener。无 carrier 返回不可用，未注册路由保持 404。

[Client 兼容入口](<../packages/plugin/src/plugin-route-client.ts>)只拦截指定同源 POST，远程模式断线、缺能力或非原生 catalog 时拒绝，不回落本地 Bot 数据。发布新 Bot/Agent roster 引用前确认原生 Session 目录存在相关 ID，必要时通过官方 refresh 更新，不创建另一套持久会话。此兼容点不表示所有第三方插件页面都已适配。

## 10. 本机控制面、错误与安全不变量

本机控制路由是[官方 Connection 鉴权下的](<../packages/plugin/src/control-route.ts>) `/dsh-desktop-remote/<endpoint>`，**不是 LAN listener 路由**。POST 使用 `application/json` 和官方 `{type:"client-request",rpcId,method,payload}`，method 必须与 endpoint 一致，响应回显 rpcId。`GET /dsh-desktop-remote/status.events` 在可用时推送本机状态；旧 carrier 使用 unary status fallback。不能向 LAN IP 的根路径浏览来取得原生 UI。

控制面提供 `lan.settings.get/set` 等本地配置/连接入口；账号、server 配置和注册端点当前拒绝，环境变量不会重新启用 Server。

常见错误包括 `AUTH_INVALID`、`PEER_IDENTITY_MISMATCH`、`INVALID_MESSAGE`、`METHOD_NOT_FOUND`、`METHOD_NOT_ALLOWED`、`FEATURE_NOT_SUPPORTED`、`RATE_LIMITED`、`REQUEST_CONFLICT`、`FRAME_TOO_LARGE`、`SECURE_CHANNEL_FAILED`、`CONNECTION_REPLACED`、`TRANSPORT_CLOSED`、`RESPONSE_TOO_LARGE`；子系统还使用 `TERMINAL_DISABLED`、`FILE_VIEWER_*`、`LOOPBACK_*`、`TRANSFER_NOT_FOUND`、`UPLOAD_*`。错误码可扩展，不能据历史标准枚举宣称所有旧功能仍可用。

所有当前实现须保持以下边界：

1. 共享 token 证明只在 Noise IK message 1 的加密 payload 中提交，Host 在 pin 与接受业务之前校验；Noise 私钥证明、固定身份与 connection 绑定同时生效；未经认证业务不进入 Host。
2. 业务只经加密通道，HTTP discovery 只有未认证公开元数据；首次 Host 公钥仍属 TOFU，带外指纹核对的局限必须明确披露，不以 Noise 代替 TLS 声明。
3. 固定 Remote 方法和 endpoint allowlist 不能由 registry、namespace wildcard、任意 service 名、plugin route 或 Client payload 动态扩张。
4. 原生审批/问答必须属于当前官方请求与 Peer，默认 fail closed，不伪造永久/会话授权，不重放输入或回答。
5. 文件只读、终端、工作区创建、upload 与 loopback 各守自己的授权边界，不能互相借道扩权。
6. 切换/断线清理连接状态，不把未知远程状态静默回退为本机操作，不把旧异步回包投递到新会话。
7. 日志不得包含 token/完整连接 URL、私钥、凭据、Prompt、源码、文件内容、工具输出、上传文件名/绝对路径或 loopback headers/body/query。
8. 大消息、流和句柄必须有界；超限显式失败，不能截断业务内容后伪装完整成功。

## 11. CodeX 与 ACP Agent 数据面

CodeX 与 ACP 使用与 Harness 相互独立的认证业务数据面，仍只运行在已认证的加密 channel 内：

- CodeX：固定 RPC `codex.app.call` / `respond` / `stream.open|close` / `transfer.open|chunk|commit|read|close`，事件 `codex.app.frame`、`codex.app.stream.closed`，传输分块上限 `CODEX_APP_TRANSFER_CHUNK_BYTES`，单次传输上限 `MAX_CODEX_APP_TRANSFER_BYTES`。Host 只转发编译期固定的 App Server allowlist，不开放通用 Agent RPC。
- ACP：固定 RPC `agent.acp.call` / `respond` / `stream.open|close` / `transfer.*` 及 `acp.initialize` / `session.new` / `session.load` / `session.prompt` / `session.respond_permission` / `session.cancel` / `session.set_mode`，事件 `agent.acp.frame`、`agent.acp.stream.closed`、`agent.acp.catalog.changed`。后端由 Host 配置与检测决定，客户端不能指定任意命令或端点。
- 工作区、会话、历史、模型和审批都是 Host 侧投影；客户端只持有内存展示状态，不写入 DSH SessionStore/Workspace。工具调用以 Host 用户权限执行并遵循对应 Agent 的审批，文件与终端继续使用各自固定 allowlist 与路径校验。
- 能力通过 `capability` 协商；未安装或启动失败的后端返回明确不可用状态，不阻断 Harness、LAN 或其他后端。

详细实现边界见 [CodeX Remote](<codex-remote.md>) 与 [ACP Remote](<acp-remote.md>)。

## 致谢

感谢 [liguobao/ds-harness-remote](<https://github.com/liguobao/ds-harness-remote>) 的 MIT 开源基础，以及 DeepSeek Harness 官方 Typert Remote 能力。保留上游作者与许可。
