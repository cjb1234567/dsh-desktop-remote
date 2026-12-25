# DSH Desktop Remote

[English](<#english>) · [简体中文](<#简体中文>)

## English

Open another computer's native DeepSeek Harness interface and working environment from your existing Harness installation. Select a Host and workspace, then use native sessions, models, tools and approvals. Execution and project data remain on the Host; the interface uses the official Typert Remote carrier.

### Direct IP-and-port connections

Connect to a Host's IP address and listening port without a relay service, account login or P2P/WebRTC negotiation. The plugin keeps the connection path simple; you choose and configure the trusted network that makes the address reachable, such as an existing LAN or a separately managed private network/VPN. It does not set up routes, traverse NAT or select a network channel for you. Fewer intermediaries reduce external dependencies; actual stability still depends on the computers and network. Never expose the listener directly to the public Internet.

Account-free does not mean authentication-free: shared-token checks, Noise IK and native Host permissions still apply. Initial HTTP contact is not encrypted by Noise.

### Install and connect

1. On both computers, open **Plugin management → Install**, choose npm/package if prompted, and enter **`dsh-desktop-remote`** without a version or channel suffix. npm is the default source and follows `latest`. Install and restart Harness.
2. Open **Remote DSH** in the sidebar. The connection panel separates **remote connections** from **this computer's listener**.
3. On the Host, keep listening off while choosing a trusted IPv4 interface, an available port and a private token. Opening the panel generates and saves a random token if none exists; it does not start listening.
4. Switch listening on to validate, save and start. Active listener parameters are read-only. The default port is `59290`; the listener is off by default.
5. Copy a connection URL from the running Host's local card. On the other computer, paste it into **Connection URL** and connect. In the plugin settings page, save the URL first, then select the saved connection. Manual IP, port and token entry is also available.
6. Choose a native Harness workspace. Use the remote header to identify the active Host and exit remote mode when finished.

For an existing CLI `web` profile, install the [npm package](<https://www.npmjs.com/package/dsh-desktop-remote>):

```sh
dsh plugin --profile web add -w dsh-desktop-remote
```

Keep the plugin versions aligned on both computers and restart Harness after installation or updates. Manage Desktop's reserved `desktop` profile with Desktop's own plugin manager or official launcher.

**GitHub alternative:** enter `github:cjb1234567/dsh-desktop-remote` in the GitHub install source without pinning a tag, or run:

```sh
dsh plugin --profile web add -w github:cjb1234567/dsh-desktop-remote
```

The connection URL has the form `http://192.168.1.10:59290/#token=ENCODED_SECRET`. It imports plugin connection settings; **it is not a remote website** and does not install a system URL handler. URLs use saved settings, not a network reachability test. When listening on all IPv4 interfaces, choose the displayed URL reachable from the other computer, not `0.0.0.0`. If clipboard access fails, select the URL and copy manually.

### Access settings

These are Host-local settings. Configure only the access you need:

```yaml
enabled: true
role: host
lan:
  enabled: true
  bindAddress: 192.168.1.10 # Replace with the Host's trusted interface.
  port: 59290
  accessToken: REPLACE_WITH_A_LONG_RANDOM_SECRET
terminal:
  enabled: true
remoteTools:
  enabled: true
loopback:
  ports: []
```

This is an **enabled example**, not the default configuration. Tokens must contain at least 16 non-padding characters; use the generated random value rather than a guessable password. The default bind address is `0.0.0.0`; prefer a specific trusted interface. The UI offers detected non-loopback IPv4 addresses or all IPv4 interfaces. A saved unavailable address stays visible but is not silently replaced.

- **Files:** native workspace browsing and read-only previews use Host-validated paths. Supported upload operations target the verified workspace root and never overwrite an existing file.
- **Terminals:** enabled by default, run as the **Host OS user**, and are independent of Agent tool approvals. Disable remote terminal access locally when unnecessary.
- **Remote tools:** the Host-local `remoteTools.enabled` switch controls the plugin's Agent-facing remote tools. It does not replace native Harness permissions.
- **Development previews:** require an explicit `loopback.ports` allowlist, empty by default. Only authorized Host loopback services are forwarded; local preview URLs are not universal remote website addresses.

### Security

**Discovery and the WebSocket upgrade carry no credential.** `/lan/v1/host` and the upgrade expose only public Host metadata; the shared token is proved inside the Noise handshake. Generated connection URLs also carry `&fingerprint=` (SHA-256 of the Host identity key); the client checks it before revealing the token proof, so a URL from a trusted channel anchors first contact and an on-path attacker can only cause DoS. Manual entry or older URLs without the fingerprint remain TOFU. Use a trusted network and narrowly scoped firewall rules; do not expose the listener through public port forwarding or a public tunnel.

The complete connection URL is a credential even though the token is in its fragment. Saved connections retain tokens locally. Keep settings, URLs and tokens out of logs, screenshots, conversations and version control. Hiding the URL does not revoke access: rotate the Host token if exposed.

Native Harness workspace/session authority, endpoint allowlists and permissions remain in force. This plugin is not remote desktop or unrestricted filesystem/tool RPC. Available UI features depend on the Host's capabilities. Run only one remote gateway plugin in a profile to avoid gateway ownership conflicts.

[Installation](<https://github.com/cjb1234567/dsh-desktop-remote/blob/main/docs/installation.md>) · [Compatibility](<https://github.com/cjb1234567/dsh-desktop-remote/blob/main/docs/compatibility.md>) · [Protocol](<https://github.com/cjb1234567/dsh-desktop-remote/blob/main/docs/protocol.md>) · [Privacy](<https://github.com/cjb1234567/dsh-desktop-remote/blob/main/docs/PRIVACY.md>)

## 简体中文

在已有 Harness 中进入另一台电脑的原生 DeepSeek Harness 界面与工作环境。选定 Host 和工作区后，继续使用原生会话、模型、工具和审批；任务执行与项目数据仍在 Host，通过官方 Typert Remote carrier 连接。

### IP + 端口直连

直接连接 Host 的 IP 地址与监听端口，不经过中继服务，不需要账号登录，也不进行 P2P/WebRTC 协商。插件保持连接路径简单；你可以按电脑和网络环境选择并配置可信通道，例如已有局域网或自行管理的专网/VPN，让 Host 地址可达。插件不代为设置路由、穿透 NAT 或选择网络通道。减少中间环节意味着更少外部依赖，实际稳定性仍取决于两端电脑和网络；不要将监听端口直接暴露到公网。

无需账号登录不等于无需认证：共享 token 校验、Noise IK 与 Host 原生权限仍然生效，初始 HTTP 交换不受 Noise 加密保护。

### 安装与连接

1. 在两台电脑的 **插件管理 → 安装** 中输入 **`dsh-desktop-remote`**，如果需要选择来源则选择 npm／包名安装，不附加版本号或渠道后缀。默认跟随 npm 的 `latest` 版本，安装后重启 Harness。
2. 点击侧栏 **Remote DSH**，连接面板分别展示远程连接与本机监听设置。
3. Host 在监听关闭时选择可信 IPv4 网卡、可用端口和私有令牌。首次打开面板且没有令牌时自动生成并保存随机令牌，不会自动启动监听。
4. 打开监听开关，统一校验、保存并启动；运行中的参数只读。默认端口 `59290`，监听默认关闭。
5. 从运行中的本机卡片复制连接 URL，在另一台电脑的 **连接 URL** 中粘贴并连接。插件设置页先保存链接，再选择保存的连接；也可手动填写 IP、端口和令牌。
6. 选择原生 Harness 工作区进入远程界面；通过远程标题栏确认当前 Host，完成后退出远程模式。

已有 CLI 的 `web` profile 可从 npm 安装：

```sh
dsh plugin --profile web add -w dsh-desktop-remote
```

建议两端保持相同插件版本，安装或更新后重启 Harness；Desktop 的保留 `desktop` profile 使用自带插件管理或官方 launcher。

**GitHub 备用安装：**在 GitHub 安装来源中输入 `github:cjb1234567/dsh-desktop-remote`，无需固定 tag；CLI 可使用：

```sh
dsh plugin --profile web add -w github:cjb1234567/dsh-desktop-remote
```

连接格式为 `http://192.168.1.10:59290/#token=编码后的令牌`，用于导入插件设置，**不是可直接浏览的网站**，也不安装系统 URL 协议处理程序。链接来自已保存配置，不代表网络连通性检查。监听所有 IPv4 网卡时，选择另一台电脑实际可达网卡的链接，不使用 `0.0.0.0`。无法自动复制时，可选中链接手动复制。

### 访问设置

上方 YAML 是开启监听的示例，并非默认配置。令牌至少包含 16 个非填充字符，建议保留自动生成的随机值。未指定监听地址时为 `0.0.0.0`，建议绑定具体可信网卡；界面提供检测到的非回环 IPv4 地址或所有 IPv4 网卡。不可用的已保存地址仍显示，不会自动替换。

- **文件：**原生目录浏览和只读预览使用 Host 验证的路径；支持的上传操作仅写入验证后的工作区根目录，不覆盖已有文件。
- **终端：**默认开启，以 **Host 实际系统用户权限**运行，独立于 Agent 工具审批；不需要时在 Host 本地关闭。
- **远程工具：**`remoteTools.enabled` 是 Host 本地的 Agent 远程工具开关，不替代原生 Harness 权限。
- **开发预览：**仅转发 `loopback.ports` 明确授权的 Host 回环服务，默认空列表；本机预览 URL 不是通用远程网站地址。

### 安全边界

**discovery 与 WebSocket upgrade 不携带凭据**，只暴露公开 Host 元数据；共享 token 在 Noise 握手内提交。生成的连接 URL 还带 `&fingerprint=`（Host 身份公钥的 SHA-256），客户端在出示 token 证明前核对，从可信渠道导入时首次连接已有锚点，中间人只能造成 DoS。手动输入或不带指纹的旧链接仍属 TOFU。请仅在可信网络使用，限制防火墙规则，不做公网端口映射或公共隧道暴露。

完整连接 URL 仍是凭据，即使令牌位于 fragment 中；保存的连接会在本机保留令牌。不要将设置、链接和令牌写入日志、截图、对话或版本控制。隐藏链接不撤销权限，泄露后应更换 Host 令牌。

原生 Harness 工作区、会话归属、固定端点白名单和权限仍然生效；本插件不提供远程桌面或无限制文件系统、工具 RPC。可用界面能力取决于 Host。每个 profile 仅运行一个远程网关插件，避免网关归属冲突。

[安装指南](<https://github.com/cjb1234567/dsh-desktop-remote/blob/main/docs/installation.zh.md>) · [兼容性](<https://github.com/cjb1234567/dsh-desktop-remote/blob/main/docs/compatibility.zh.md>) · [协议](<https://github.com/cjb1234567/dsh-desktop-remote/blob/main/docs/protocol.md>) · [隐私说明](<https://github.com/cjb1234567/dsh-desktop-remote/blob/main/docs/PRIVACY.md>)

## License and acknowledgements / 许可与致谢

Starting with 0.3.4, this fork's own contributions are source-available under [MIT + No Capture (MITNC-1.1)](https://github.com/cjb1234567/dsh-desktop-remote/blob/main/LICENSE). Commercial use and resale are permitted subject to the license, including its Excluded Party rules. Earlier releases retain their original licenses.

从 0.3.4 起，本分支原创部分采用 MITNC-1.1。未被条款排除的用户可按许可商用和转售。旧版授权不变。

Thanks to **liguobao** and **DSH Remote contributors** for [ds-harness-remote](https://github.com/liguobao/ds-harness-remote). Upstream code remains under [MIT](https://github.com/cjb1234567/dsh-desktop-remote/blob/main/UPSTREAM-MIT.txt). Third-party components retain their own licenses. DSH Desktop Remote is not an official DeepSeek product.
