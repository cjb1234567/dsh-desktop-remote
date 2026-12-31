# 可选账号中继（网络 Relay）技术方案

> 状态：方案评审稿，尚未实现。  
> 分支：`feat/network-relay`  
> 日期：2026-12-31（初稿 2026-12-30）

## 1. 摘要

本方案为 DSH Desktop Remote 增加一个**默认关闭、可独立启用**的账号中继连接方式：Host 不需要把 LAN listener 暴露到公网，Host 和客户端分别通过出站连接登录中继控制面；客户端在同一账号下看到在线的 Host，选择后经 WebRTC 连接 Host 的工作区。

核心决策：

- **控制面与数据面彻底分离。** 控制面使用 WSS，只承载登录态、设备在线列表、连接意图、会话授权、SDP/ICE 信令和短期 TURN 凭据；RPC、终端、事件和文件一律不经过控制 WSS。
- **账号只能通过大厂联合登录创建。** 不提供中继自有的邮箱注册、邮箱密码登录或邮箱验证码流程；浏览器通过受支持的 OAuth/OIDC 提供方完成认证，插件自身只通过设备授权码取得设备凭据。首版默认提供方为 GitHub。
- **数据面使用 WebRTC ICE + DTLS + SCTP DataChannel。** Host 和客户端优先 IPv4/IPv6 直连；打洞失败后由独立的 TURN 服务回落，TURN 支持 UDP、TCP 和 TURN over TLS 443。
- **不沿用旧 Relay 协议和旧中继服务端。** 不使用 `/ws/v1/connect`、`connect.*`/`relay` 控制帧、旧 Server API、`HostServerConnection` 或旧 `RelayTransport`。业务层继续复用现有 Noise IK、`SecureMessageCodec` 和 `RemoteMessage`，但外层传输换成 WebRTC DataChannel。
- **首版以连通率优先、面向中国运营商网络。** 控制面、TURN 节点选址和多路径回落是方案的一部分，而不是部署附注。
- **LAN 直连保持不变。** 账号中继与 LAN 是两条显式选择的连接方式；首版不做“LAN 失败后静默切到账号中继”。
- **控制面是受信任的账号授权中心，不是业务数据通道。** 它能看到账号、设备信息、在线状态和信令元数据，不能读取 Noise 保护的业务内容；其被攻破后的残余风险和可选的 Host 本地确认策略在第 7 节说明。

本方案是设计草案。当前产品文档（`README`、网络、隐私、安装等）仍描述已实现的 LAN 直连；本功能实现并通过验收后再同步更新。

## 2. 目标与非目标

### 2.1 目标

1. Host 不开放任何入站端口、不做端口映射或公网隧道，只发起出站 HTTPS/WSS、STUN/TURN 和 WebRTC 流量。
2. 用户在一台设备上登录中继账号并登记 Host；在另一台设备登录同一账号后，可以看到账号下在线的 Host 并发起连接。
3. 建立连接后继续使用现有原生 DSH 工作区、会话、工具、文件、终端和权限模型，不新增一套聊天或工作区实现。
4. 数据面尽量直连，网络不允许直连时能稳定回落到数据面中继，而不是回落控制面。
5. 账号和设备可撤销；账号间隔离；控制面和 TURN 都看不到业务明文。
6. 在中国大陆家宽、移动网络、CGNAT、IPv4/IPv6、UDP 受限和仅 TCP 443 可达等主要场景下保持可连接。
7. 新功能默认关闭，不改变 LAN listener、LAN token、连接 URL 和现有远程工作区的行为。

### 2.2 非目标

- 不提供跨账号共享、公开链接、组织/团队 ACL 或临时访客授权。
- 不把工作区列表、文件、Prompt、终端或 RPC 暴露给控制面。
- 不是通用 HTTP/SOCKS 代理、VPN、远程桌面或任意 TCP 隧道服务。
- 首版不支持浏览器直接作为 WebRTC 客户端；数据面发生在两台运行 DSH 插件的 Node 进程之间。
- 首版不自动把已有 LAN 连接切换到账号中继，也不在两者之间迁移连接。
- 首版控制面按单节点部署；多节点扩展留出接口，但不是首个交付目标。
- 不提供旧 Relay 协议的兼容模式或旧服务器迁移桥接。

## 3. 总体架构

```text
┌──────────────────────── Host 电脑 ────────────────────────┐
│ Host DSH 插件                                              │
│  ├─ Host 设备凭据（浏览器联合登录并授权后签发）              │
│  ├─ 账号中继 Host 运行时：连接控制面 WSS，作为 WebRTC answerer │
│  ├─ Noise IK + SecureMessageCodec 业务桥                   │
│  └─ 现有 ConnectionController / RPC / 原生工作区            │
└───────────────┬───────────────────────────┬────────────────┘
                │ WSS 443                   │
                │ 控制面                     │ ICE / DTLS / SCTP
                ▼                           ▼
┌──────────────────────────────┐   ┌──────────────────────────────┐
│ 中继控制面 relay-control      │   │ WebRTC 数据面                │
│ 账号、设备、在线状态、授权     │   │ 直连：IPv4/IPv6 UDP           │
│ 会话、SDP/ICE 信令、TURN 票据  │   │ 回落：TURN UDP/TCP/TLS 443    │
│ 不承载任何业务数据             │   └──────────────▲───────────────┘
└───────────────▲──────────────┘                  │ 仅打洞失败或 relay-only 时
                │ WSS 443                          ▼
                │                          ┌──────────────────────────┐
                │                          │ TURN 数据中继簇（coturn）  │
                │                          │ 只看 DTLS 密文与流量元数据  │
                │                          └──────────────────────────┘
┌───────────────┴───────────────────────────────────────────┐
│ 客户端 DSH 插件                                             │
│  ├─ Client 设备凭据（浏览器联合登录并授权后签发）            │
│  ├─ 账号 Host 列表、连接选择                                │
│  ├─ WebRTC offerer + 多路候选                                │
│  └─ 现有 ClientModeRuntime / 原生工作区 UI                   │
└────────────────────────────────────────────────────────────┘
```

### 3.1 组件职责

| 组件 | 职责 | 明确不负责 |
| --- | --- | --- |
| 中继控制面 `relay-control` | 大厂联合登录接入、浏览器设备授权、设备登记与凭据、在线状态、连接授权、WSS 信令转发、短期 TURN 凭据签发、速率限制 | 转发业务 RPC/文件/终端数据；解密 Noise；保存工作区内容；保存中继自有账号密码 |
| Host 账号中继运行时 | 持有 Host 设备凭据，连接控制面，登记 Host，接收连接请求，创建 WebRTC answer，完成 Noise，向现有 Host 业务层提供已认证通道 | 监听公网端口；作为 TURN 服务；替控制面决定账号成员 |
| Client 账号中继运行时 | 持有 Client 设备凭据，获取 Host 在线列表，发起连接请求，创建 WebRTC offer，完成 Noise，向现有客户端运行时提供传输 | 读取控制面上的工作区数据；绕过 Host 权限 |
| TURN 数据中继 | 为无法直连的 WebRTC ICE 提供 relay 候选，转发加密的 DTLS/SCTP 数据 | 终止 Noise；解析业务协议；充当控制面 |
| 现有业务/安全层 | Noise IK 身份验证、设备身份 pin、`SecureMessageCodec`、`RemoteMessage`、连接归属和 Host 权限 | 决定采用哪种网络路径 |

### 3.2 必须保持的架构不变量

1. 控制 WSS 上不出现任何业务 `RemoteMessage`、Noise 密文、文件分片或终端数据；帧类型和大小均由独立 schema 约束。
2. 新数据连接必须先由控制面完成账号和设备授权；没有有效会话票据不能开始 WebRTC 信令。
3. 数据连接建立后，控制 WSS 断开不主动切断已有数据连接；只是设备对其他人显示离线，新连接和 ICE restart 需要控制面恢复。
4. TURN 是数据面回落，不是控制面回落；不能把业务数据改走控制面的 WebSocket。
5. 账号中继与 LAN 使用不同配置段、不同凭据存储和不同 UI 入口；账号登录不能改变 LAN listener 或 LAN token。
6. 旧 Relay 实现的任何类、帧类型和路径都不作为新路径的上游依赖；只能复用与网络中继无关的 Noise、业务编解码、权限和 carrier 适配层。

## 4. 账号、设备与身份

### 4.1 账号模型：仅大厂联合登录

- 中继账号由中继服务自己维护，**不是 DSH 账号**。系统不提供中继自有的邮箱 + 密码注册/登录、邮箱验证码或密码找回流程；账号只在用户通过受支持的大厂 OAuth 2.0 / OIDC 提供方完成认证并确认设备授权时创建或绑定。
- 首版默认提供方为 **GitHub OAuth 2.0**（GitHub 属于 Microsoft；目标用户是开发者，接入成本和权限申请成本低）。控制面用 `AccountProvider` 隔离提供方实现，后续可接入 Microsoft、Apple 等 OIDC 提供方。Google 不作为中国大陆默认入口（可达性不稳定）；微信开放平台登录需要企业主体和开放平台审核等条件，不作为首版必需项。
- 账号唯一键是 `(issuer, subject)`，不是邮箱。提供方返回的已验证邮箱只作为账号联系信息和风控信号，不能用于登录，也不能用于按邮箱自动合并或关联账号；多提供方绑定必须由已登录用户在浏览器中显式操作。
- 首版 GitHub 应用使用最小 scope（`read:user user:email`），只读取提供方账号标识、登录名和已验证主邮箱；提供方 access token 只在登录回调期间用于读取资料，不长期保存。若无法取得提供方标记为 verified 的邮箱，则拒绝建立账号。
- 浏览器联合登录使用 Authorization Code + PKCE；提供方 client secret 只保存在控制面；回调地址精确白名单；`state` 和 PKCE 校验一次性有效；浏览器账号会话使用 `HttpOnly`、`Secure`、`SameSite` cookie；设备审批和账号管理动作需要 CSRF 防护。
- 控制面不得信任插件传入的邮箱、用户名或显示名来建立账号；这些字段只能来自提供方查询结果。中继自有账号不能通过设置页、CLI 或直接调用 API 绕过联合登录创建。
- 联合登录解决“身份由大厂认证”，不等于对资源滥用免疫。控制面和公共实例还必须实施：提供方账号准入策略（可选最低账号年龄，例如 GitHub `created_at`；可选邀请码或预批准名单）、每账号设备数和并发连接配额、登录和设备码轮询限速、连接/流量配额、撤销与封禁能力。具体阈值是部署配置，不改变本方案的 OAuth-only 模型。

### 4.2 设备登记

每个 DSH 运行时在浏览器完成联合登录并由账号批准本设备后，用自己的设备身份向控制面登记一个设备条目：

| 字段 | 说明 |
| --- | --- |
| `deviceId` | 现有 `IdentityStore` 的本地设备 ID |
| `role` | `host` 或 `client` |
| `name` | 用户可识别的设备名，默认现有 `deviceName` |
| `platform` | 操作系统 |
| `identityPublicKey` | 现有 X25519 设备身份公钥；**私钥永不出本机** |
| `clientVersion` / `harnessVersion` | 版本与能力提示，不是权限依据 |

规则：

- 一台电脑同时运行 Host 和 Client 运行时时，分别登记为 Host 设备条目和 Client 设备条目（对应当前插件已经分开的两个本地身份目录）。客户端在线列表只显示 Host 条目。
- 新设备必须由已通过联合登录的账号在浏览器中明确批准后登记；同一 `deviceId` 再次登记时若公钥一致，只允许更新名称/版本并重发设备凭据；若公钥不同，返回 `DEVICE_IDENTITY_CONFLICT`，必须先由账号显式撤销旧设备再登记，防止设备 ID 被冒用。
- 设备凭据与浏览器账号会话分离：WSS 只接受设备访问 token，设备只能以登记时的 `deviceId` 和 `role` 上线；账号级设备管理只在浏览器会话中完成。插件不持有、不保存账号级访问 token。
- 撤销设备会立即使其设备 token 失效并关闭其控制 WSS；控制面向同账号对端发送撤销事件，要求关闭与它关联的进行中数据会话（best effort）。Host 本地已 pin 的设备拒绝规则仍然是最终依据。

### 4.3 身份绑定与授权模型

- 账号成员关系：Host 和 Client 登记在同一 `accountId` 下（`membershipId` 使用 `accountId`）。
- 业务身份：继续使用现有 Noise IK 设备密钥。Noise 握手在 DataChannel 内完成，Host 用登记目录中 Client 的公钥初始化 responder；Client 使用 Host 的公钥和固定指纹校验 Host。
- 控制面只提供设备目录和会话授权；**数据面的身份证明由 Noise 完成**。控制面转发 SDP/ICE 或替换自身证书不能单独让业务层接受一个没有对应私钥的对端。
- Host 本地仍使用 `IdentityStore.trustPeer` 保存设备 pin：
  - 已 pin 设备的公钥变化默认拒绝，返回 `PEER_IDENTITY_MISMATCH`；
  - 设备重装必须由账号先撤销旧设备、重新登记，并经过 Host 的确认或重新 pin 流程，不能仅凭控制面目录自动替换。
- Host 提供两种连接接受策略：
  - `same-account`（默认）：同账号且指纹一致的设备可自动进入连接协商；
  - `approve-new`：新设备或身份变化必须在 Host 本地界面确认一次后才连接。该模式用于不愿让控制面单独决定接入权限的部署。
- **信任假设**：默认模式下，控制面是账号成员关系的可信授权中心。控制面被攻破时可以登记一个同账号的恶意设备、拒绝服务或替换信令；Noise 保护既有诚实对端之间的内容和密钥，但不能阻止控制面新登记的恶意端点。需要更严格边界时使用 `approve-new` 或 Host 本地 pin/block。此风险必须在产品文案和隐私说明中如实描述，不能把“有 Noise”写成“控制面完全不参与授权”。

凭据保存：

- 浏览器账号会话只存在于浏览器 cookie；插件 identity 目录下独立的私密文件（POSIX 0600；Windows 使用当前用户目录 ACL）只保存设备刷新 token 等设备凭据，不写入 `cordis.patch.yml`、诊断导出或日志。
- 每次刷新使用串行锁并原子替换文件；设备刷新 token 轮换失败时清除本地设备凭据并要求用户在浏览器重新完成联合登录与设备授权。
- 设备 token 只用于控制面，不发送给 TURN；TURN 只接收短时 TURN REST 凭据。
- LAN token、LAN URL 和指纹与账号中继凭据完全隔离。

## 5. 控制面设计

### 5.1 接口与路径

新协议使用独立的路径和 schema，不复用旧中继服务的接口：

- HTTPS API：`/relay/api/v1/*`
- 控制 WebSocket：`wss://<control-host>/relay/v1/control`
- 只允许 HTTPS（本地开发可使用明确标记的 `http://127.0.0.1`）；TLS 证书必须正常校验，禁止重定向到其他 origin。
- WSS 的 token 不放在 URL/query/header 中形成可记录凭据；连接建立后 5 秒内发送首帧 `auth`。
- 控制面帧一律为小体积 JSON；单帧上限 64 KiB，SDP 上限 64 KiB，单个 ICE candidate 上限 8 KiB。

插件 API（只负责设备授权和凭据，不提供邮箱注册/登录）：

| 方法与路径 | 用途 | 鉴权 |
| --- | --- | --- |
| `POST /relay/api/v1/auth/device/start` | 开始设备授权；携带提供方 ID、设备元数据和可选邀请码；返回 `deviceCode`、`userCode`、浏览器 `verificationUri`、有效期和轮询间隔 | 无 |
| `POST /relay/api/v1/auth/device/poll` | 查询授权状态；`pending`/`approved`/`denied`/`expired`；批准时返回账号摘要和设备 token 对 | `deviceCode` |
| `POST /relay/api/v1/auth/device/token/refresh` | 轮换设备 token 对 | 设备 refresh token |
| `POST /relay/api/v1/auth/device/logout` | 撤销当前设备并关闭其控制连接 | 设备 access token |

浏览器侧入口（由控制面渲染，使用浏览器账号会话，不属于插件 REST API）：

| 方法与路径 | 用途 |
| --- | --- |
| `GET /relay/auth/{provider}/start`、`GET /relay/auth/{provider}/callback` | 跳转到联合登录提供方并完成 OAuth 2.0 Authorization Code + PKCE 回调 |
| `GET/POST /relay/device` | 联合登录后确认 `userCode`，展示设备名称/角色并批准或拒绝本次设备授权 |
| `GET /relay/account/devices`、`DELETE /relay/api/v1/account/devices/{deviceId}` | 浏览器账号会话下的设备列表与撤销；需要 CSRF 防护 |

设备授权流程：

1. 插件在本地生成/加载设备身份，调用 `device/start`；控制面生成高熵 `deviceCode`（只返回给插件，服务端只存哈希）和供用户核对的短 `userCode`，有效期默认 10 分钟、单次使用。
2. 插件打开 `verificationUri` 并显示 `userCode`。用户在浏览器中通过配置的联合登录提供方完成认证；首次登录时按 OAuth-only 模型建立账号，不出现邮箱注册表单。
3. 浏览器页面展示设备名称、角色和申请账号，要求用户明确批准。批准时控制面校验 `deviceId` 与 `identityPublicKey` 的冲突规则，登记设备并把授权绑定到该 `deviceCode`。
4. 插件按 `interval` 轮询 `device/poll`；批准后一次性取得设备访问/刷新 token。`deviceCode` 过期、被拒绝或被替换后不可复用。

插件不提交或保存账号密码、邮箱验证码和账号级 token；账号级 token 不离开浏览器会话。设备访问 token 只用于控制 WSS 和会话内 WSS 操作。设备 token 过期时服务端用 WSS close code `4002` 关闭连接，客户端刷新后重连，不把过期 token 继续用于信令。

### 5.2 在线列表

所有控制连接按设备建立，一个设备在同一时刻只保留一条有效 WSS；新连接替换旧连接时旧连接以 `4003 CONNECTION_REPLACED` 关闭。已有数据连接不因控制连接被替换而关闭。

- 连接认证成功后，服务端返回 `auth.ok`。Client 随后收到同账号 Host 的 `devices.snapshot`；Host 上线、下线时向同账号 Client 推送 `presence.changed`。
- 在线判断：心跳每 20 秒；连续 60 秒无有效心跳视为离线；正常 close 立即离线。在线状态只在内存/短期租约中维护，不把在线状态写入长期数据库。
- 控制面只提供设备元数据（`deviceId`、名称、平台、角色、版本、公钥、在线状态、最后活跃时间）；不提供工作区、会话、文件或模型列表。
- Host 收到连接请求时，控制面已在服务端检查：请求方是 Client、目标方是 Host、两者属于同一账号、目标在线且未超过连接上限；跨账号请求按 `DEVICE_NOT_FOUND` 处理，不泄露目标是否存在。

首个控制帧示例（仅示意结构，实际字段由共享 schema 校验）：

```json
{
  "v": 1,
  "type": "auth",
  "deviceId": "0190c9...",
  "role": "client",
  "accessToken": "opaque-device-access-token"
}
```

服务端返回：

```json
{
  "v": 1,
  "type": "auth.ok",
  "protocol": 1,
  "account": { "id": "acc_...", "email": "user@example.com" },
  "heartbeatIntervalMs": 20000,
  "presenceTtlMs": 60000
}
```

随后推送 Host 快照：

```json
{
  "v": 1,
  "type": "devices.snapshot",
  "devices": [
    {
      "deviceId": "0190c9...",
      "role": "host",
      "name": "Office PC",
      "platform": "win32",
      "identityPublicKey": "base64url-x25519-public-key",
      "online": true,
      "lastSeenAt": 1790000000000,
      "clientVersion": "0.3.9-beta.1"
    }
  ]
}
```

### 5.3 会话与信令

控制面的核心对象是会话 `sessionId`，由服务端生成不可预测的随机 ID，只在同账号 Host/Client 间建立。所有信令帧必须带 `sessionId`，且发送者只能是该会话的 Host 或 Client；服务端根据当前会话状态校验方向和时序，不转发任意目标设备之间的消息。

信令消息：

| 类型 | 方向 | 作用 |
| --- | --- | --- |
| `connect.request` | Client → 控制面 | 请求连接某个 Host；带 `requestId`、`hostDeviceId` |
| `connect.incoming` | 控制面 → Host | 新客户端请求；带 `sessionId`、客户端设备元数据、客户端公钥和过期时间 |
| `connect.accept` / `connect.reject` | Host → 控制面 | 接受或拒绝请求 |
| `session.opened` | 控制面 → 双方 | 会话已授权；带对端设备元数据、角色（`offerer`/`answerer`）和本端短期 `iceServers` |
| `rtc.description` | 双方 → 对方（经控制面） | SDP offer/answer |
| `rtc.candidate` | 双方 → 对方（经控制面） | Trickle ICE candidate |
| `rtc.candidate.end` | 双方 → 对方（经控制面） | 该轮 candidate 收集结束 |
| `session.ice.refresh` | 双方 → 控制面 | 为同一会话和同一对端申请新的短期 TURN 凭据，用于 ICE restart |
| `session.connected` | 双方 → 控制面 | DataChannel 和 Noise 已就绪；服务端用于会话统计与容量记录 |
| `session.close` | 双方/控制面 | 任一方正常关闭或异常结束会话 |
| `error` | 控制面 → 单方 | 结构化错误码、可重试标记，不作为展示文案 |

流程：

1. Client 发送 `connect.request`，附带可选传输偏好（默认 `auto`）。控制面检查同账号、Host 在线、Host 并发上限和频率限制。
2. 控制面生成 `sessionId`，向 Host 发送 `connect.incoming`；Host 根据 `acceptPolicy` 接受或拒绝。待 Host 决定的有效期默认 30 秒。
3. Host 接受后，控制面将 `session.opened` 分别发送给双方：Client 是 offerer，Host 是 answerer；双方得到**各自**的短期 TURN 凭据和同一组 ICE 服务器。此时还没有业务数据。
4. Client 创建 `RTCPeerConnection` 和一条可靠有序的 `dsh.secure.v1` DataChannel，发 offer；Host 收到 offer 后创建 answerer 并应答。SDP/ICE 只经控制 WSS 转发。
5. 双方进行连通性检查，Ice transport policy 为默认 `all` 时同时收集本地、STUN 反射和 TURN relay 候选；失败时自动由 ICE 选择 TURN 候选。选中路径由双方本地 `getStats()` 判断，不依赖控制面。
6. DataChannel 打开后，双方在通道内进行现有 Noise IK 握手；Host 只接受已授权会话中的客户端公钥，Client 只接受设备目录中 Host 的公钥。Noise 完成前不发送任何业务消息。
7. Host 把认证后的通道交给现有 `ConnectionController`，Client 把传输交给现有客户端连接流程；随后进入原生工作区选择。连接模式标记为 `P2P`（非 relay 候选）或 `TURN`（relay 候选）。
8. 任一方关闭业务会话、DataChannel 关闭、Noise 失败或会话超时，双方本地释放资源，并向控制面发送 `session.close`；控制面清理会话映射。

会话时限与限制（首版可配置，默认值待压测校准）：

- 待 Host 决定：30 秒；接受后信令协商：45 秒；Noise 握手：10 秒。
- 单 Host 待处理请求/活跃会话默认上限 16；单 Client 同时进行中的请求默认 4。
- 单账号连接请求频率限制（例如每分钟 10 次）和 WSS 帧速率限制由服务端统一执行；超限返回 `RATE_LIMITED`。
- 握手后的活动数据会话不设控制面强制定时切断；服务端记录用于容量和排障，Peer 在控制面失联时依靠本地生命周期管理。

控制面不使用 WebRTC/Relay 帧承载业务；SDP、ICE 和 TURN 凭据属于信令元数据，必须按敏感信息处理（不写入普通日志、不放入诊断导出）。

### 5.4 控制面内部与扩展

首版推荐单进程 Node.js 服务，`ws` 负责 WSS，共享 TypeScript schema 校验所有帧，SQLite 保存账号/设备/邀请码等长期数据。在线状态和活动会话保存在内存，重启后设备重新 WSS 认证即可恢复在线列表。

抽象出两个接口，避免以后重写业务：

- `PresenceRegistry`：按账号维护 Host 在线状态、心跳租约和单设备连接替换。
- `ControlRouter`：向指定设备投递信令；单节点直接查本地 WSS 连接，多节点可替换为 Redis/NATS/PubSub 路由。

多节点控制面不在首版范围内；数据面 TURN 节点天然独立，控制面扩缩容不应影响 TURN 节点。

## 6. 数据面设计

### 6.1 WebRTC 协议栈与 Node 实现

数据面使用标准 WebRTC：

- ICE（RFC 8445）、STUN（RFC 8489）、TURN（RFC 8656）；
- DTLS 保护数据通道（DataChannel 使用 DTLS + SCTP）；
- 一条 `RTCPeerConnection` 连接承载一条可靠有序 DataChannel（首版）。

**Node 侧基线实现：`node-datachannel`（libdatachannel 的 Node N-API 绑定）**。选择原因：

- 纯进程内调用，不需要额外常驻守护进程；Windows、Linux（glibc/musl）、macOS（Intel/Apple Silicon）有预编译包，适合 DSH 桌面插件分发；
- libdatachannel 支持 ICE/STUN/TURN、IPv6、Trickle ICE 和 SCTP DataChannel；
- 与现有 `werift` 纯 JS 路线相比，原生 ICE/SCTP 栈更适合真实运营商网络下的长连接和吞吐。

但原生库对 **TURN over TLS 443** 的实际支持必须作为 P0 门槛验证：在选定的 `node-datachannel` 版本、目标操作系统上，用真实 TLS 证书的 coturn 验证 `turns:<host>:443?transport=tcp` 能建立 relay candidate 和 DataChannel。若任一目标平台不通过，只能在**同样通过该 TURN/TLS 门槛**的替代实现中选择（候选包括 libdatachannel 的其他绑定或独立的 Pion/Go sidecar）；Pion 对 TURN/TLS 客户端也不是开箱即用的保证，不能把它当作未经测试的兜底。替代实现仍使用相同的内部控制面/信令和业务适配接口；在通过同样的 TURN/TLS 测试前，不进入 P2 实现，也不把纯 JS `werift` 作为生产回落。

本机打包约束：

- 原生模块不能被打包器内联进单文件 bundle，必须作为运行时依赖随插件安装；平台二进制通过可选依赖分发，降低非目标平台安装失败的影响。
- 启动时探测原生模块是否可加载，失败只禁用账号中继功能并在 UI 显示“当前平台不支持”，不能影响 LAN、终端、文件等现有功能。
- CI 至少覆盖 Windows x64、Linux x64、macOS arm64（及项目声明支持的 macOS x64）；每个平台都要验证模块加载、DataChannel 本地互连和 TURN/TLS 互连。

### 6.2 ICE、STUN 与 TURN

控制面在 `session.opened` 中为双方分别下发短期 ICE 服务器列表，结构类似：

```json
{
  "v": 1,
  "type": "session.opened",
  "sessionId": "sess_...",
  "role": "offerer",
  "iceServers": [
    {
      "urls": [
        "stun:turn-a.example.com:3478",
        "turn:turn-a.example.com:3478?transport=udp",
        "turn:turn-a.example.com:3478?transport=tcp",
        "turns:turn-a.example.com:443?transport=tcp"
      ],
      "username": "unix-expiry:session:device",
      "credential": "base64-hmac-credential"
    }
  ]
}
```

策略：

- 默认 `transportPolicy = auto`：IPv4/IPv6 本地候选、STUN 反射候选和 TURN relay 候选都收集；由 ICE 按候选优先级选择。TURN/UDP 通常优先于 TURN/TCP 和 TURN/TLS 443，后者作为 UDP 受限网络的兜底，不假设所有实现都给出相同的候选排序。
- 控制面为双方选择同一组 1–2 个 TURN 集群，优先国内多线 BGP、离双方都较近且健康的节点；不把境外节点作为中国大陆用户的唯一 TURN 路径。节点选择可按会话粗粒度 IP 地域进行，但地域信息不写入长期数据库。
- TURN 使用 `coturn` 或兼容 TURN 服务器，启用 UDP 3478、TCP 3478、UDP 443 和 TLS 443，并开启 TURN REST 短期凭据。`turns:` 必须配置有效公网证书。
- TURN 凭据由控制面用与 TURN 服务器共享的 `static-auth-secret` 生成：用户名编码过期时间、`sessionId`、`deviceId`，密码为按 TURN REST 规则的 HMAC；secret 只保存在控制面/TURN 配置中，绝不下发给插件。
- 首版 TURN 凭据 TTL 默认 600 秒，只用于创建新 allocation。按 coturn 的常见行为，已有 allocation 在凭据过期后仍可继续转发，ICE restart 时通过 `session.ice.refresh` 申请新凭据；**这一行为必须在 P0 中按选定 coturn 版本实测确认**，不能默认为永久有效。
- `session.ice.refresh` 只在会话仍有效、双方控制连接可用且请求方是会话参与者时签发；控制面不可用时 ICE restart 失败，数据连接按第 6.4 节处理。
- 可选 `transportPolicy = relay-only` 作为严格网络/排障模式。它通过仅保留 relay candidate 的候选策略实现，必须在数据面绑定版本上验证；不能只是不下发 STUN 却在候选过滤上漏掉 host/srflx 候选。
- 数据面不自动回落到控制面 WSS。TURN 节点或全部数据面路径失败时，会话失败并给出阶段化错误；由用户或现有重连流程发起新会话，禁止把已经失败的连接悄悄改成控制面转发。

TURN 部署安全：关闭 CLI；禁止 relay 到 loopback、私网、链路本地和云元数据地址；按用户名设置 allocation 配额和最大速率；启用按 IP/账号的连接限速；日志记录时间、分配、源/目的地址和字节数，不记录 STUN/DTLS 载荷。TURN 的出入带宽按数据面回落比例单独监控，不放在控制面进程内。

### 6.3 DataChannel 与业务协议

首版的数据路径：

```text
WebRTC PeerConnection
  └─ DTLS / SCTP
       └─ DataChannel "dsh.secure.v1"（reliable, ordered, binary）
            └─ Noise IK（现有设备身份）
                 └─ SecureMessageCodec
                      └─ 现有 RemoteMessage（RPC / event / stream / transfer）
```

- 业务帧以二进制 DataChannel 消息发送，不再使用旧 Relay 的 JSON + base64 包装。
- Noise IK 继续使用现有 `@dsh-remote/crypto` 的设备身份和会话代码；prologue 绑定 `sessionId`、Host `deviceId` 和 Client `deviceId`，Noise 握手和 `SecureMessageCodec` 计数器按连接隔离。**这复用安全层和业务层，不复用旧 Relay 的建连控制面或数据帧。**
- Host 侧将认证后的 WebRTC 通道包装为 `AuthenticatedPeerChannel`（`security.kind = 'account'`、`membershipId = accountId`、`mode = 'P2P' | 'TURN'`），交给现有 `ConnectionController`；Client 侧提供继承当前 `SecureHandshakeTransport` 语义的适配器，让现有客户端建连流程复用 Noise 状态机。
- 首版每条会话一条可靠有序 DataChannel。它仍受 SCTP 连接级重传和拥塞控制约束，不能声称等同于多个独立 QUIC stream；但相比旧方案已经消除了控制与业务共用 WSS、JSON 包装和 base64 膨胀。
- DataChannel 打开后，用通道协商出的实际最大消息大小约束上层分片；首版要求单个 DataChannel 消息至少支持 64 KiB，低于该值返回 `CAPABILITY_NOT_SUPPORTED`，不静默截断。现有 Noise/`SecureMessageCodec` 的分片与重组上限保持不变；适配层用 `bufferedAmount` 阈值和低水位回调实现背压，发送等待可超时，但不得无限缓存。
- 后续如性能 profiling 证明单通道存在明显队头阻塞，可在不改变业务语义的前提下把事件、终端流和文件传输拆到独立 DataChannel；首版不引入未经测试的协议语义变化。
- 上传/下载上限不再沿用旧 Relay 的 20 MiB 路径限制；由 Host 侧策略、内存/背压限制和会话配额决定，具体数值需在安全评审中确认。LAN 与中继共享同一套业务权限边界，不因路径变化扩大任何 endpoint authority。

数据面路径判定：

- 双方在 DataChannel 打开后、Noise 握手前后读取 ICE 选中候选对；本地或远端候选类型为 `relay` 时 `mode = 'TURN'`，否则为 `P2P`。
- 同时读取 `relayProtocol`（`udp`/`tcp`/`tls`）用于界面和诊断；不把候选 IP、端口或 TURN 用户名写入普通日志。
- 如果 ICE 之后重新选择路径（例如 ICE restart），在重新连接完成后更新界面状态；已有业务连接不迁移，按现有断线恢复语义处理。

### 6.4 建连状态机、超时和恢复

控制会话（服务端视角）：

```text
空闲
  └─ connect.request → pending_host
        ├─ Host reject → rejected
        ├─ Host accept → negotiating
        ├─ 30s 超时 → expired
        └─ negotiating
              ├─ 双方 session.connected → connected
              ├─ 45s 超时 → expired
              └─ session.close/error → closed
```

WebRTC/数据面（双方本地）：

```text
idle → signaling → gathering → ice_checking → dtls_sctp → data_channel_open → noise_ready → ready
                                                                   │                 │
                                                                   └─ 超时/失败 → failed
                                                                                     └─ 关闭 → closed
```

- ICE gathering/connectivity 由 WebRTC 栈执行；本地总建连超时建议 30 秒，超过后关闭 PeerConnection 并返回 `ICE_FAILED` 或 `DATA_CHANNEL_TIMEOUT`。具体阶段用本地状态和 `getStats()` 区分，不把所有失败都显示为“网络错误”。
- 数据连接因网络切换或短暂丢失进入 `disconnected`/`failed` 时，最多尝试一次通过控制 WSS 的 ICE restart：先向控制面申请新的 TURN 凭据，再交换新的 offer/answer 和候选。只有网络类错误允许该重试；Noise 身份不匹配、签名/协议校验失败、会话超时等错误是终态的，不能通过重试绕过。
- 一次 ICE restart 仍失败则关闭会话。现有 Remote authority 保留策略不变：不静默切回本地，不重放 Prompt、审批、终端输入或上传提交；是否重新连接由用户或现有远端重连流程发起新数据会话。
- 控制 WSS 断开时，Host 在 `presenceTtlMs` 后对同账号 Client 显示离线；已建立的 WebRTC 会话继续运行。控制 WSS 恢复后只重新认证和刷新在线列表，不恢复、不重放旧控制会话；ICE restart 需要控制面重新可用。
- TURN 节点故障时，当前使用该节点 allocation 的会话若无法直连则失败；若 `session.opened` 时配置了备用 TURN 集群，新会话应能由 ICE 使用备用节点重建。首版不承诺故障瞬间的无感迁移。

## 7. 安全与隐私

### 7.1 威胁与缓解

| 威胁 | 缓解 | 残余风险/边界 |
| --- | --- | --- |
| 被动网络监听 | 控制面 TLS；WebRTC DTLS；DataChannel 内 Noise；TURN 也只见密文 | 流量时序、IP、端口和规模仍可见 |
| 控制面伪造信令/替换设备公钥 | Client 使用账号目录中 Host 公钥；Host 使用登记 Client 公钥；Noise IK 双向证明；设备身份变化默认拒绝 | 控制面可新登记恶意同账号设备；用 `approve-new`/本地 pin 收紧 |
| 账号被盗/ token 被盗 | 账号身份由大厂联合登录提供方认证（提供方侧可启用 MFA）；控制面不保存中继账号密码；设备 token 绑定 deviceId/role，短时 access + 轮换 refresh，可撤销；登录和设备码轮询限速 | 提供方账号被共享、盗用或设备 refresh token 泄漏时，撤销前可访问同账号设备；OAuth 不能阻止小号滥用 |
| 设备授权码钓鱼/误批准 | 浏览器审批页展示设备名称与角色；`userCode` 高熵、短 TTL、单次使用；轮询限速；插件只打开配置的官方 `verificationUri`；可加最低提供方账号年龄、邀请码或预批准名单 | 用户仍可能误批准攻击者发起的设备；页面必须明确警示并提供设备撤销 |
| 联合登录提供方 token 泄漏 | 只在登录回调期间用提供方 access token 读取资料，不长期保存；Authorization Code + PKCE、一次性 state、精确 redirect URI；client secret 仅存于控制面 | 回调处理或异常日志若脱敏不严仍可能短暂泄漏，需要禁止记录 provider token |
| 跨账号访问 | 服务端按账号过滤设备列表和会话；非成员按 `DEVICE_NOT_FOUND` 拒绝；Host 再次校验 Noise 对端公钥 | 控制面 bug 可造成越权，需专项测试 |
| 中间人 TURN/控制面 | Noise 绑定端点身份；Host 本地 pin；TURN 只做数据面转发，不参与密钥协商 | 控制面仍是发现/成员关系信任源，见上 |
| 重放/乱序/篡改信令 | `sessionId` 随机且一次性；会话状态机校验方向和阶段；SDP/candidate 大小限制；candidate 只对当前会话有效 | 控制面自身可用性仍可被 DoS |
| TURN 被当作开放代理或 SSRF 跳板 | TURN REST 短期凭据；账号/设备与会话绑定；allocation 配额、速率限制、私网/loopback 黑名单 | 凭据 TTL 内、allocation 未被撤销时可被复用，需要配额和监控 |
| 恶意客户端滥用连接 | Host 本地并发上限、账号请求限速、会话超时；Host 原生权限、固定 allowlist、终端本地开关和审计 | 已授权同账号客户端仍可消耗 Host 资源，需配额和本地确认策略 |
| 本地凭据泄漏 | token 不进配置/日志/诊断；私密文件权限；原生依赖加载失败的 fail-closed | 本机其他同用户进程在文件权限允许时可能读取；OS keychain 属于后续增强 |
| 控制面或 TURN 可用性攻击 | WSS 心跳、连接上限、限速、认证超时、TURN 限流和备用节点 | 公共互联网 DoS 无法彻底消除；需独立限流和监控 |

### 7.2 日志、隐私和 retention

- 控制面日志只记录缩短的设备标识、会话 ID、错误码、阶段和统计；禁止记录完整 token、SDP 全文、ICE candidate 地址列表、TURN 密码、Noise secret、业务载荷、Prompt、文件内容。
- TURN 日志记录分配时间、账号/会话标识、源/目的地址、字节数和错误；不记录 DTLS/Noise 载荷。日志保存期限由部署配置并在隐私说明中披露。
- 诊断导出不包含账号级 token、设备 refresh token、TURN 凭据、SDP 全文和文件内容；只包含状态码、连接模式、匿名化的设备 ID 和时间。
- 控制面需要保存账号、设备公钥、设备名称和在线/会话元数据；不保存工作区数据。若官方提供公共实例，应在上线前发布独立隐私说明和账号注销/数据删除流程。

## 8. 部署、配置与运维

### 8.1 参考部署拓扑

```text
relay.example.com          → relay-control（HTTPS/WSS，443）
turn-a.example.com         → coturn 节点 A（多线 BGP，UDP/TCP 3478、UDP 443、TCP/TLS 443）
turn-b.example.com         → coturn 节点 B（另一地域/运营商，备用）
数据面：客户端 ↔ Host 直连，或 客户端 ↔ TURN ↔ Host
```

- 控制面和 TURN 使用不同主机名和不同故障域；控制面故障不导致已有数据会话断开，TURN 故障不会拖垮控制面。
- 控制面可以放在境外或境内；面向中国大陆用户时，长期主服务应至少具备境内可用节点以满足时延和可用性预期。若在中国大陆提供公开中继，域名接入、ICP 备案/相关许可、实名与日志留存、个人信息保护等合规事项必须在上线前评估；第三方联合登录返回的用户标识、邮箱等资料的处理和保留也要写入隐私说明并遵守提供方条款；本方案不做法律结论。
- TURN 节点需开放 UDP 3478、TCP 3478、UDP 443、TCP/TLS 443 和 relay 端口范围（coturn 可配置范围）；WSS 反向代理需支持 WebSocket Upgrade，超时大于心跳窗口。TURN 必须使用有效公网 TLS 证书，证书域名与 `turns:` URL 一致。
- 控制面建议由反向代理终止 TLS 或直接 TLS；只信任已知代理的转发头。TURN 管理端口/CLI 不对公网开放。
- 单节点控制面 + SQLite 足以做开发、自托管和小规模验证；公共实例上线前要完成数据库备份、secret 托管、登录限速、设备撤销审计和容量监控。

### 8.2 插件配置与 UI 边界

新增独立配置段，旧 `serverUrl`/`forceRelay` 不复用：

```yaml
accountRelay:
  enabled: false
  serverUrl: "https://relay.example.com"
  host:
    allowIncoming: true
    acceptPolicy: "same-account"   # 或 approve-new
    maxSessions: 16
  client:
    transportPolicy: "auto"         # 或 relay-only（需通过候选策略验证）
```

- `accountRelay.enabled` 默认 false；根 `enabled` 为 false 时仍整体禁用。
- UI 增加独立的“账号中继”区域：
  - Host：联合登录与设备授权状态（登录在浏览器完成）、是否允许同账号连接、接受策略、当前控制面 WSS 在线状态、连接数、设备注销。
  - Client：通过浏览器联合登录并批准本设备后的在机 Host 列表（与 LAN 已保存地址分开显示）、连接按钮、连接阶段和失败原因、断开/注销。
- 状态明确区分“已保存地址”“浏览器已完成联合登录并授权本设备”“控制面 WSS 在线”“Host 在线”“WebRTC 已连接”和“Noise 已认证”，不能用其中一个替代另一个。插件界面不提供中继账号密码输入框。
- 已连接界面显示实际路径：`P2P`、`TURN · UDP`、`TURN · TCP` 或 `TURN · TLS`；错误给出可操作动作（重试、等待 Host 接受、检查网络/UDP 被拦截、退出后重新登录），不展示 token。
- 启用账号中继必须显式操作。浏览器授权本设备成功本身不会开启 Host 入站或修改 LAN listener；只有启用账号中继、Host 已获得设备凭据且 `host.allowIncoming` 为 true 时，Host 才登记为可连接对象；Client 完成授权后也不会自动连接任何 Host。

## 9. 代码落点与兼容性

### 9.1 计划新增模块

| 位置 | 内容 |
| --- | --- |
| `packages/relay-protocol`（新包） | 控制 WSS 帧、REST DTO、错误码、版本、限额的 zod schema 和共享类型 |
| `services/relay-control`（新服务） | OAuth/OIDC 提供方接入、浏览器设备授权、设备与账号、WSS 在线/信令、会话状态、TURN 凭据、SQLite 存储、登录限速 |
| `services/relay-control/deploy/turn`（或独立部署目录） | coturn 配置模板与容器/部署说明，不实现数据面业务 |
| `packages/plugin/src/account-relay/`（新目录） | 设备凭据存储、控制面客户端、Host/Client 运行时、WebRTC 绑定适配、会话状态机 |
| `packages/plugin/src/account-relay/webrtc/` | `node-datachannel`/libdatachannel 封装、ICE/TURN 配置、背压和统计 |
| 现有连接层 | 新增 `P2P`/`TURN` 账号中继 carrier 适配，交给 `ConnectionController` 和现有客户端流程 |

### 9.2 允许复用与禁止复用

允许复用：

- `@dsh-remote/crypto`：Noise IK、身份密钥、prologue。
- `@dsh-remote/protocol`：业务 `RemoteMessage`、`SecureMessageCodec`、错误/限额等与网络路径无关的逻辑。
- `ConnectionController`、`AuthenticatedPeerChannel`、`ClientSecureTransport` 的业务接入语义（必要时抽出独立于旧 transport 的适配接口）。
- Host 原生权限、固定 endpoint allowlist、工作区/会话归属、终端和文件授权逻辑。

禁止用于新路径：

- `HostServerConnection`、旧 `HostServerApi`/`ClientServerApi` 的账号/Relay 部分、旧 `RelayTransport`、旧 `/ws/v1/connect` 和 `/api/v1/*` relay 接口、旧 `connect.*`/`relay`/`secure.handshake` 控制帧协议。
- 旧 WSS 中继作为数据回落；旧“中继路径 20 MiB 上传上限”的路径分支；旧账号/Relay UI 逻辑。

实现时将旧 Relay 账号路径继续保持在未启用状态，直到新路径通过测试；随后单独清理旧代码和旧配置字段，避免两套协议同时被误触发。现有 LAN 路径的测试必须始终作为回归门禁。

### 9.3 版本与协议协商

- 控制协议 `v: 1` 与插件版本解耦；首帧携带协议版本，未知版本或字段返回 `UNSUPPORTED_VERSION`/`INVALID_MESSAGE`，不猜测兼容。
- 设备快照中的 `capabilities` 仅作为功能提示；WebRTC/Noise 能力必须在会话建立后由本地栈和权限层验证，不能用版本范围代替实际能力。
- 功能开关关闭时，新模块不得建立控制 WSS、注册设备或发起 TURN 流量。

## 10. 实施阶段与验收

### 10.1 阶段

| 阶段 | 内容 | 通过门槛 |
| --- | --- | --- |
| P0 技术验证 | 用 `node-datachannel`/libdatachannel 和 Pion 候选分别验证本地 DataChannel、真实 coturn 的 UDP/TCP/TLS 443、IPv4/IPv6、TURN 凭据过期行为；两台真实电脑跨运营商测试 | 选定的数据面绑定在目标平台通过 TURN/TLS；确定是否需要独立 sidecar 或其他绑定；记录直连/回落/延迟/吞吐基线 |
| P1 控制面 | 新 `relay-protocol`、联合登录提供方适配与设备授权流程、设备凭据/在线列表/WSS 信令、SQLite、限速和测试 | 单节点可用浏览器完成 GitHub 联合登录和设备批准、签发设备凭据、同账号发现、Host 接受、SDP/ICE 转发；跨账号和过期 token 全部拒绝 |
| P2 插件连接 | Host/Client 账号中继运行时（浏览器设备授权入口）、WebRTC carrier、Noise 接入、设置 UI、凭据存储、错误状态 | 两个真实 Node 进程经直连和 TURN 两条路径进入现有工作区；LAN 回归全绿 |
| P3 部署与中国网络验收 | 境内/近境 TURN 和控制器、监控、限额、设备撤销、`approve-new`、隐私/部署文档、跨运营商现场测试 | 第 10.2 节矩阵全部可连接或有明确的网络限制说明；无业务数据进入控制面；安全审查通过 |
| P4 清理与优化 | 删除/隔离旧 Relay 协议与旧账号路径；按 profiling 决定是否拆多 DataChannel、增加地区选择或多节点控制面 | 代码与文档不再存在可误用的旧路径；后续优化以测量为依据 |

### 10.2 验收矩阵

自动化测试：

- 控制协议 schema：非法/超大/未知帧、错误方向、错误会话、重放、会话过期、Host 离线、Host 忙、跨账号。
- 联合登录与设备授权：伪造/重放 state、缺少 PKCE、错误 redirect URI、提供方回调错误、未验证邮箱、拒绝设备、`deviceCode` 重用/猜测/过期、设备与授权码错配；多提供方不得按邮箱自动合并账号。
- 账号与设备：失效 token、refresh 轮换、设备撤销、公钥冲突、单设备连接替换；最低提供方账号年龄/邀请码等准入策略；断言 token/凭据不进入日志或诊断。
- 数据面：本地双 PeerConnection + Noise + 现有 RPC 示例；coturn 的 UDP、TCP、TLS 443 路径；仅中继模式；SDP/ICE 不被写入业务日志。
- 安全：错误 Host/Client 公钥、Noise 失败、pin 变化、Noise 握手后业务帧篡改、背压超限；任何安全失败不重试。
- 生命周期：控制 WSS 断开时活动数据连接继续；控制恢复只刷新在线列表；ICE restart；TURN 节点故障后新会话走备用；断线不重放业务 mutation。
- 打包：Windows/Linux/macOS 原生模块加载；模块缺失时只禁用账号中继并保持 LAN 可用。

中国运营商/网络现场矩阵（上线前必须用真实设备和网络验证，不能以本机回环测试代替）：

| 场景 | 必须验证 |
| --- | --- |
| 电信/联通/移动家宽、5G 移动网络 | 自动模式能完成连接；分别记录直连与 TURN 回落比例、首包/首个 RPC 延迟、吞吐、断线恢复 |
| CGNAT、对称 NAT、UPnP 关闭 | 能回落 TURN；TURN 节点可切换；不要求两边都打开端口 |
| IPv4-only、IPv4+IPv6、IPv6 可用但防火墙阻止入站 | IPv6/IPv4 candidate 均能工作；失败后能回落；不能让 IPv6 假可用拖死连接 |
| 出站 UDP 全部阻断、仅 TCP 443 可用 | `TURN over TLS 443` 能建立 DataChannel 并完成 Noise 和业务 RPC；这是硬性验收项 |
| 晚高峰跨运营商、跨境控制面但境内 TURN | 记录实际 P50/P95 和丢包；确认 TURN 就近选择有效；无法达到目标时不宣称解决 |
| 网络切换、休眠唤醒 | 数据连接按第 6.4 节失败/恢复；控制 WSS 独立重连；不重放 Prompt/审批/终端输入 |
| 控制面断开/重启 | 已建立数据会话在设定观察窗口内继续；新请求和 ICE restart 失败并给出明确错误；恢复后可建立新会话 |
| TURN 节点故障 | 已用该节点的会话失败可识别，新会话通过备用节点建立；控制面不受影响 |
| 账号/设备撤销、重装、pin 变化 | 立即失效/按策略拒绝；不能通过重试绕过身份校验 |

P0 产出基线前，不在文档或发布说明中写“高连通率”“低延迟”等未验证结论；通过率、回落比例和延迟以实测数据为准。

## 11. 暂不采用的路线

| 路线 | 不采用原因 |
| --- | --- |
| 旧版 WSS Relay 协议 | 控制与数据共用一条 WSS，JSON/base64 承载密文和业务，存在队头阻塞与额外开销；本方案明确不复用 |
| Iroh（QUIC + Iroh Relay） | 数据面 QUIC 直连有价值，但在中国运营商网络中可能大量回落 Relay；其 Relay 以 WSS/TCP 443 为主，且 JS 预编译平台支持不包括 macOS Intel。保留为未来优化候选，不与首版同时实现 |
| js-libp2p | QUIC transport 尚未进入主路径，纯 JS 主要依赖 TCP/WebSocket/WebRTC；要达到目标性能需要 Go/Rust sidecar，整体网络栈复杂度高于当前收益 |
| Tailscale/Headscale、ZeroTier 等 overlay | 需要系统级守护进程/管理员权限，账号和控制面独立于本产品的 WSS 控制面；不适合作为插件内置连接方式 |
| 控制 WSS 直接承载业务数据 | 违反控制/数据分离目标，重复旧方案的问题 |

## 12. 待确认决策

1. **数据面绑定**：接受以 `node-datachannel`（libdatachannel）为基线并在 P0 以 TURN/TLS 结果决定是否切换为通过同门槛的独立 sidecar/其他绑定，还是从一开始就选定某个实现？
2. **联合登录提供方与准入策略**：首版只实现 GitHub OAuth，还是同时实现 Microsoft/Apple 等 OIDC 提供方？公共实例是否需要额外的最低提供方账号年龄、邀请码或预批准名单，还是默认允许所有提供方已验证账号？
3. **Host 连接接受策略默认值**：默认 `same-account`（控制面为可信授权中心）还是默认 `approve-new`（首次连接需 Host 本地确认）？这影响便利性和对控制面的信任假设。
4. **服务器与 TURN 布局**：首期是否有境内可用、具备多线/多地域覆盖的 TURN/控制节点？若没有，是否接受先以香港/新加坡节点验证功能，不把境外节点作为正式服务承诺？
5. **仅中继模式与自动回落**：首版是否必须对用户开放 `relay-only` 选项，还是只给测试/排障用？是否继续坚持 LAN 不自动回落账号中继？
6. **文件传输上限与 TURN 配额**：取消旧路径 20 MiB 硬限制后，采用什么 Host 策略、单会话带宽/流量配额和公共实例滥用控制？

## 13. 参考资料

- 仓库当前约束与业务边界：[共享基础](<shared-foundation.md>)、[网络连接](<../network.md>)、[协议](<../protocol.md>)。
- WebRTC ICE/TURN：RFC 8445、RFC 8489、RFC 8656；TURN over TLS 与严格网络回落实践：<https://webrtc.wiki/articles/turn-over-tls/>。
- coturn TURN REST 凭据与过期 allocation 行为讨论：<https://github.com/coturn/coturn/issues/1204>、<https://github.com/coturn/coturn/issues/774>。
- 联合登录：GitHub OAuth Web 应用流程：<https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps>；GitHub 用户邮箱（verified）：<https://docs.github.com/en/rest/users/emails>；OIDC Core：<https://openid.net/specs/openid-connect-core-1_0.html>。
- libdatachannel 与 node-datachannel：<https://github.com/paullouisageneau/libdatachannel>、<https://github.com/murat-dogan/node-datachannel>；TURN over TLS 的 libdatachannel 示例：<https://github.com/metered-ca/libdatachannel-turn-tls>。
- Pion 的 TURN/TLS 客户端能力仍需单独验证：<https://github.com/pion/turn/issues/396>。
- Iroh NAT/Relay 与中国场景备选分析：<https://docs.iroh.computer/concepts/nat-traversal>、<https://docs.iroh.computer/concepts/relays>、<https://docs.iroh.computer/configuring-networks>。
- js-libp2p QUIC transport 状态：<https://github.com/libp2p/js-libp2p/pull/3475>。
