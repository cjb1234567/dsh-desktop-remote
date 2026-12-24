# DSH Desktop Remote 隐私说明 / Privacy

更新日期 / Updated: 2026-12-23

## 适用范围

本说明适用于 `dsh-desktop-remote` 在已有 DeepSeek Harness 中提供的局域网远程 UI 与工作环境连接功能。

## 处理的数据

为建立连接、显示远程界面和执行用户操作，插件会处理：

- 本机名称、网卡地址、监听端口、保存的 Host 地址及共享令牌。
- 本机身份密钥、连接标识与固定的远端身份信息。
- Host 的版本、能力、工作区与会话元数据。
- 用户主动请求或提交的远程会话内容、Prompt、模型选择、工具结果、审批与问答响应。
- 用户打开的工作区目录、文件预览、上传/下载内容，以及启用后的终端输入输出和明确授权的开发服务流量。
- 用户在插件设置页点击「上传日志」时，插件产生的有界 `[dsh-desktop-remote]` 诊断行、DSH 原生 `[connection]` 告警和连接状态变化会直接通过 HTTPS 发送到配置的开发者收集服务（不发送到远程 Host）；可选的上传令牌以明文保存在本机 profile 中。浏览器侧不会采集任意控制台输出或会话正文。详见[诊断日志](<diagnostics.md>)。
- 发布包默认配置了开发者收集服务地址，并内置一个共享客户端上传令牌，使用户无需额外设置即可手动上传日志或提交反馈。该共享上传令牌随公开插件包发布，只能提交数据，不能读取已存日志或管理收集端；`ADMIN_TOKEN`、Cloudflare 部署令牌及本机开发环境文件（`.env.development`）不随插件发布。
- 用户主动提交问题反馈时，反馈正文会发送到开发者收集服务；「同时上传诊断日志」默认勾选，提交时会一并发送最近最多 200 条诊断条目（最多 64 KiB），取消勾选则只发送反馈正文。反馈和随附诊断保存于收集端的 D1 数据库，按收集端保留策略清理。详见[问题反馈](<diagnostics.md>)。

远程工作不意味着只传输设备状态：为在本机展示原生 UI，相关会话、源码、文件与工具内容可能由 Host 传输到客户端。仅连接可信电脑，并注意客户端的屏幕、剪贴板、下载文件和浏览器环境。

## 存储与用途

连接设置与令牌保存在当前 Harness 的本机配置中；身份和信任信息由插件本机身份存储管理。**不要将配置文件或连接 URL 当作无敏感信息的普通文本分享。** 本说明不承诺这些凭据已经使用系统钥匙串加密。

项目与会话的权威数据、模型配置和任务执行保留在 Host。插件传输用于连接、界面展示、状态恢复和用户授权操作，不会把本机展示状态变为额外的 Host 权限。用户主动下载、上传或复制的内容会在相应设备留下副本；不应将关闭界面理解为删除这些副本。

## 网络传输

当前插件直接连接指定 Host，不需要账号发现或协调中继服务。**Host discovery 与 WebSocket upgrade 不携带凭据，只暴露公开设备元数据；共享 token 在 Noise IK 握手内提交。** 连接 URL 可携带 Host 身份公钥的 SHA-256 指纹，客户端在出示 token 证明前核对，从可信渠道导入时首次连接已有锚点；手动输入或不带指纹的旧链接仍属 TOFU。请仅在可信网络使用、带外核对指纹并用防火墙限制访问。

令牌放在连接 URL 的 fragment 中，能减少误用浏览器时被普通 HTTP 请求发送的机会，但完整链接仍然是访问凭据。不要公开链接或将其写入 Issue、日志、截图和对话。泄露后在 Host 更换令牌。

插件连接不替代 DeepSeek Harness 或模型服务自身的数据处理规则：Host Agent 调用模型、工具或其他插件时，数据仍可能发送到其配置的服务。安装与更新还会访问所选 GitHub 安装源及依赖来源。

## 控制与删除

- 在 Host 关闭监听可停止接受该 LAN 入口的连接；不需要时保持关闭。
- 删除客户端保存连接不会撤销另一份已分享令牌，撤销凭据应在 Host 轮换令牌。
- 在 Host 本地关闭远程终端或远程工具；开发预览仅明确放行所需端口。
- 不点击「上传日志」不会发送诊断日志；清空日志收集地址可移除配置。手动导出的报告可自行删除。
- 提交问题反馈前可取消「同时上传诊断日志」；反馈正文由用户主动提供，请仅填写愿意分享给开发者的信息。
- 卸载使用官方插件管理。卸载不保证删除所有设置、身份文件、下载副本、Host 工作区和 Harness 会话。
- 需要清理数据时，先断开连接并备份必要项目，再针对实际 profile 的配置、身份存储和用户文件分别处理，避免误删工作区。

隐私或安全问题请通过[本项目 Issues](<https://github.com/cjb1234567/dsh-desktop-remote/issues>)联系维护者，报告中不要包含秘密凭据或私有项目内容。

---

## English

This notice covers the LAN remote UI and working-environment connection provided by `dsh-desktop-remote` inside DeepSeek Harness.

### Data handled

The plugin handles local device/network settings, saved Host addresses and tokens, local identity and pinned peer information, Host capabilities and workspace/session metadata. To display and operate the native interface, it also transports the session content, prompts, tool results, model selections, approvals, file previews/transfers, terminal input/output and explicitly authorized development-service traffic involved in your requests.

When the user clicks **Upload logs** in plugin settings, bounded `[dsh-desktop-remote]` diagnostic lines, DSH native `[connection]` warnings and connection-state transitions are sent directly over HTTPS to the configured developer-operated collector, never to the Remote Host. The optional upload token is stored in plaintext in the local profile. Browser capture never includes arbitrary console output or conversation bodies. See [diagnostics](<diagnostics.md>) for details.

The packaged plugin includes a default developer collector URL and a shared client upload token so manual log upload and feedback work without extra setup. That upload token is shipped in the public bundle and can only submit data; it cannot read stored data or administer the collector. The admin token, Cloudflare deployment token and local `.env.development` file are never included in the plugin package.

When the user submits the optional feedback form, the feedback text is sent to the developer's collector. **Upload diagnostics with this feedback** is checked by default and attaches at most 200 recent diagnostic entries (up to 64 KiB); unchecking it sends feedback text only. Feedback and attached diagnostics are stored in the collector's D1 database under its retention policy. See [feedback](<diagnostics.md>).

Remote UI access is not metadata-only: source code, files and conversations may reach the client. Connect only trusted computers and consider their screen, clipboard, downloads and browser environment.

### Storage and transmission

Connection settings and tokens are stored in the local Harness configuration; identities and trust information use the plugin's local identity storage. This notice does not claim OS-keychain encryption for those credentials. Authoritative project/session data and execution remain on the Host. Files you download, upload or copy may leave persistent copies on the corresponding device.

The current plugin connects directly to the selected Host without an account-discovery or relay service. **Host discovery and the WebSocket upgrade carry no credential and expose only public device metadata; the shared token is proved inside the Noise IK handshake.** A connection URL can carry the SHA-256 fingerprint of the Host identity key; the client verifies it before revealing the token proof, so a URL imported from a trusted channel anchors first contact. Manual entry or older URLs without the fingerprint remain TOFU, so verify the fingerprint out of band and restrict access with a firewall.

The token fragment reduces accidental HTTP-request leakage when a URL is opened in a browser; it does not make the full URL safe to publish. Keep credentials out of issues, logs, screenshots and conversations, and rotate an exposed token on the Host.

Host Agent calls to models, tools or other plugins remain subject to their own configured services and data policies. Installing or updating the plugin also accesses the selected GitHub source and dependency sources.

### Your controls

Stop the Host listener when it is not needed. Rotate the Host token to revoke a shared credential; deleting a saved client connection is not revocation. Control remote terminals and tools locally, and authorize only required preview ports.

No diagnostics are sent unless **Upload logs** is clicked; clear the collector URL to remove the configuration. Delete manually exported reports as needed.

Uncheck **Upload diagnostics with this feedback** before submitting if you only want to send feedback text; include only information you are willing to share with the developer.

Remove the plugin through official plugin management. Removal does not guarantee erasure of configuration, identities, downloaded copies, Host projects or Harness sessions. Back up necessary data before separately cleaning the relevant profile and user files.

Contact maintainers through [project Issues](<https://github.com/cjb1234567/dsh-desktop-remote/issues>) without posting credentials or private project content.
