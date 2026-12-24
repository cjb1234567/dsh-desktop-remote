# 客户端诊断日志

DSH Desktop Remote 提供两种客户端诊断日志获取方式：在插件设置页**手动上传**到**开发者运营的日志收集服务**，以及手动导出 JSON 文件。诊断日志用于排查「重新连接中」、传输中断和握手失败，不改变现有连接行为。当前版本不进行后台自动上传。

## 使用方式

打开 DSH 的插件设置页（**设置 → 插件 → DSH Desktop Remote**），底部「诊断日志」卡片提供：

- **日志收集地址**（`diagnostics.uploadUrl`）：打包后的插件内置开发者收集服务的 HTTPS 地址，开箱即可用于手动上传和问题反馈；也允许改成自建收集端。
- **上传令牌**（`diagnostics.uploadToken`）：内置的是共享客户端上传令牌（`UPLOAD_TOKEN`），随公开插件包发布，只能提交批次/反馈，不能读取已有数据或管理 Cloudflare；也允许改成自建收集端的令牌。上传令牌不会写入导出的报告或诊断日志。
- **保存** 按钮：保存收集地址和上传令牌。
- **上传日志** 按钮：把当前尚未上传的本机缓冲条目发送到收集地址，并显示上传结果（成功条数或错误码）；没有新日志时提示无需上传。点击前若地址/令牌有改动会先保存。
- **导出诊断日志** 按钮：下载 `dsh-desktop-remote-diagnostics-<timestamp>.json`。导出不依赖网络或远端连接，在离线或卡在重连时仍可使用。

点击「上传日志」后，由本机 DSH 进程直接发起 HTTPS `POST` 到 `diagnostics.uploadUrl`，**不会发送到已连接的远程 Host，也不经过 Remote/Relay 通道**。它不要求当前正连着一台远端 Host；只要本机能访问该收集地址即可上传。

## 采集范围与上限

客户端只采集以下内容：

- 本机 DSH 进程内由插件 `SafeLogger` 产生的 `[dsh-desktop-remote]` 日志行，受 `logLevel` 阈值控制（默认 `info`；设为 `debug` 可获得更多 WebRTC 诊断字段）。字段中的 token、私钥、Prompt、源码、工具输出、工作区路径等敏感键在进入缓冲前已经脱敏。
- 浏览器侧的 DSH 原生连接告警（以 `[connection]` 开头的 `console.warn` / `console.error`，例如 `connection lost, retry #N`、`generation is still not ready after …ms`），以及原生连接状态变化（`connected` / `connecting` / `disconnected`）。
- 插件浏览器侧自身的少量告警（状态事件流降级、远程工作区选择失败）。

不会把任意 `console` 输出、Prompt、文件内容、工具输出或凭据主动写入日志或上传。

有界保留：

- 本机内存环形缓冲：最多 2000 条，总文本不超过 512 KiB，超出时丢弃最旧条目。
- 浏览器侧最多缓存 500 条。
- 一次上传请求最多 200 条、文本总计不超过 64 KiB；单次点击会按顺序上传所有待传批次。

## 上传协议

请求为 `POST <diagnostics.uploadUrl>`，`content-type: application/json`；配置了令牌时带 `Authorization: Bearer <token>`。请求体：

```json
{
  "schemaVersion": 1,
  "pluginVersion": "0.3.3",
  "clientVersion": "0.3.3",
  "platform": "win32",
  "entries": [
    {
      "t": "2026-12-23T09:00:00.000Z",
      "level": "warn",
      "source": "browser.connection",
      "message": "DSH connection state: connected -> connecting"
    }
  ]
}
```

收集端返回任意 2xx 即视为成功。客户端不跟随重定向（避免把 Bearer token 转发到其他源），单次请求超时 15 秒。发送成功后推进游标，只传新条目；网络错误、超时或非 2xx 响应会保留游标，等待用户再次点击「上传日志」重试（不自动重试）。修改收集地址或令牌会重置游标，把当前有界缓冲区重新发送到新收集端。失败状态只记录 `HTTP_<status>`、`TIMEOUT` 或 `NETWORK_ERROR` 一类的错误码，不记录 URL 或令牌。

### 收集端由谁提供

发布包默认指向本仓库部署的 Cloudflare Worker + D1 收集端，并内置一个共享客户端上传令牌，因此手动上传日志和问题反馈无需用户额外配置。共享令牌随公开插件包发布，仅用于限制随机扫描/误传，不能视为保密凭据或读取凭据；`ADMIN_TOKEN`、Cloudflare 部署令牌和开发环境文件（`.env.development`）均不会进入插件包。如果使用自建收集端，只需在插件设置中覆盖地址和令牌；也可以通过 Cloudflare Worker、Vercel/Netlify Function、自建轻量 HTTP 服务或对象存储网关按上面的 JSON 协议接收并保存请求体。

**GitHub 本身不是匿名的日志收集端**：创建 GitHub Issue、Gist 或仓库文件的 API 都需要凭据，不能把具有仓库写权限的 GitHub token 直接嵌入公开插件（会被提取并滥用）。若希望日志进入 GitHub，推荐让开发者自己的 HTTPS 接收端持有 GitHub token，由接收端把日志写入私有仓库 Issue、Gist 或对象存储；客户端只配置接收端 URL 和可选的接收端令牌。

本仓库提供了可直接部署的 Cloudflare Worker + D1 收集端实现，位于 `services/diagnostics-collector/`，包含建表迁移、鉴权上传、用户反馈、只读管理接口、每日按天数/总大小清理和部署说明。打包的插件已默认配置本仓库当前部署的 `/upload` 地址和共享 `UPLOAD_TOKEN`；自行重新部署收集端时，把新的 `/upload` 地址与 `UPLOAD_TOKEN` 填入插件设置即可。完整步骤见 [诊断日志收集端说明](<../services/diagnostics-collector/README.md>)。

## 问题反馈

「Remote DSH」面板标题的“欢迎 Star”链接右侧提供**问题反馈**按钮。打包的插件默认已带收集地址与共享上传令牌，无需用户先配置；点击后弹出表单：

- 填写遇到的问题或意见（最多 4000 字）；
- **同时上传诊断日志**默认勾选；可取消，取消后只提交反馈文本；
- 提交后，反馈文本与（勾选时的）最近最多 200 条诊断条目、最多 64 KiB 正文一起作为一个包，通过本机 Host 直接 HTTPS POST 到收集端的 `/feedback`（由 `diagnostics.uploadUrl` 推导：将末尾 `/upload` 替换为 `/feedback`），不会发送到远程 Host；
- 成功会关闭表单并显示提交成功；失败显示错误码，已填写的文字保留以便重试。

`/feedback` 使用与 `/upload` 相同的 `UPLOAD_TOKEN` Bearer 鉴权。收集端将反馈与诊断存到 D1 `feedback` 表并返回 `{ ok: true, diagnosticCount }`；管理员可打开 `https://dsh-diag-collector.chenjinbo123.workers.dev/admin`（输入 `.env.development` 中的 `DIAGNOSTICS_ADMIN_TOKEN`）浏览，或通过 `GET /admin/feedback`（`ADMIN_TOKEN`）查看。收集端默认按 14 天清理反馈并保留最近最多 1000 条。反馈文本是用户主动提交的内容，可能包含用户写入的个人或项目信息，提交前请留意。

## 手动导出内容

导出的 JSON 包含：

- `schemaVersion`、`generatedAt`、`pluginVersion`
- `runtime`：`platform`、`arch`、`node`
- `client`：当前模式、是否已连接、传输方式、目标设备短标识、`recoveryGeneration`
- `upload`：是否已配置收集地址、最近尝试/成功时间、最近错误码、待传数量和缓冲统计
- `retention`：本机缓冲条数、丢弃条数、下一条序号
- `entries`：按时间顺序排列的条目，每条含 `seq`、`t`、`level`、`source`、`message`

点击导出时，页面会先尝试把浏览器侧尚未确认送达的条目补入本地缓冲，再生成报告；即使本机控制通道暂时不可用，也会把这些条目随导出请求一并提交。

## 排查「重新连接中」

在客户端触发问题后：

1. 在插件设置页点击「上传日志」把待传日志发送到开发者收集端并在管理接口查看批次，或点击「导出诊断日志」获取本机报告。
2. 关注 `browser.connection` 来源的条目：`DSH connection state: … -> connecting` 表明 DSH 原生 `ConnectionController` 在重试；`[connection] connection lost, retry #N` 会给出重试轮次。
3. 关注 `host` 来源的 `[dsh-desktop-remote]` 条目：`remote Harness transport closed` 表示插件传输层关闭；`remote Harness transport ready` 记录传输方式和协商能力；WebRTC 失败与 Relay 回退记录 `reason`。
4. 结合两端版本（需均为支持诊断上传的版本并在更新后重启过）判断问题发生在插件传输层还是 DSH 原生事件流层。

手动导出的文件可能包含设备短标识、连接方式和本机路径相关的告警摘要。发送前请自行检查，不要把包含 token 或会话内容的原始浏览器控制台截图、文件直接公开。
