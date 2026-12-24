# DSH Desktop Remote 诊断日志收集端（Cloudflare Worker + D1）

这是一个可直接部署到 Cloudflare 免费套餐的日志收集端，用于接收 DSH Desktop Remote 插件手动上传的诊断日志。

```text
客户端插件 ──HTTPS POST /upload（Bearer UPLOAD_TOKEN）──▶ Worker ──▶ D1（batches）
                                                        └─ 每日 Cron：按保留天数 + 总大小清理
```

## 目录

- `src/worker.js`：Worker 入口。接收、校验并写入 D1 批次与用户反馈；提供 `/health` 与只读管理接口。
- `migrations/0001_init.sql`、`migrations/0002_feedback.sql`：D1 批次表、反馈表及索引。
- `wrangler.toml`：Worker 名称、D1 绑定、保留策略和定时任务配置。
- `test/worker.test.mjs`：Node 内置测试运行器的纯逻辑测试（无需 Cloudflare 账号）。

## 功能与限制

- `POST /upload`：要求 `Authorization: Bearer <UPLOAD_TOKEN>` 和 `content-type: application/json`；校验协议版本 `schemaVersion: 1`、批次 `entries` 1–200 条、单条消息 ≤4000 字符、批次正文总字符 ≤64 KiB、请求体 ≤512 KiB。只保存规范化后的字段，丢弃未知字段。
- `POST /feedback`：同一 `UPLOAD_TOKEN` 鉴权；校验 `message`（1–4000 字符）与 `includeDiagnostics`。勾选时最多同时保存 200 条诊断日志（正文总计 ≤64 KiB），未勾选时只保存反馈文本；两者作为一行写入 `feedback` 表，可供管理接口查看。
- `GET /admin/batches?limit=20&before=<id>`：要求 `Authorization: Bearer <ADMIN_TOKEN>`，返回最近的原始批次和分页游标。
- `GET /admin/feedback?limit=20&before=<id>`：要求同一 `ADMIN_TOKEN`，返回最近反馈、反馈文本、可选诊断条数及条目。
- `GET /admin`：静态管理控制台，页面不内置令牌；开发者输入 `DIAGNOSTICS_ADMIN_TOKEN` 后，可在同一页面查看反馈、随附诊断和日志批次，令牌仅保存在当前标签页的 sessionStorage。
- `GET /health`：无数据探活接口。
- **D1 不会自动过期数据**。Worker 每日 UTC 03:17 执行一次清理：删除早于 `RETENTION_DAYS`（默认 14 天）的批次和反馈；批次按 `MAX_STORAGE_BYTES`（默认 3,500,000,000 字节，即 3.5 GB）删除最旧行，反馈额外保留最近 1000 条。D1 免费套餐总存储 5 GB；保留约 1.5 GB 余量给索引和 D1 自身开销。
- 凭据：`UPLOAD_TOKEN` 供客户端上传，`ADMIN_TOKEN` 供管理员读取，二者是 Worker secret，分开配置；Cloudflare API Token 只用于 Wrangler 部署，不能写入插件或 Worker。

## 部署步骤（Windows PowerShell 示例）

以下命令都在本目录（`services/diagnostics-collector`）中执行。需要 Node ≥ 22。Wrangler 通过 `npx` 临时使用，无需全局安装。

### 凭据边界（先读）

- `cloudflare-full-access` **只用于一次性环境准备**：首次部署前生成长期凭据、首次创建 Worker；不要把它写进项目 `.env.development`、`.local/*`、临时文件、配置、脚本、日志、插件配置、Worker secret 或 `wrangler.toml`。
- 长期使用的部署 token 由 `scripts/create-scoped-token.mjs` 通过 Cloudflare API 创建，权限只包含：`Workers Editor`（或旧名称 `Workers Scripts Edit`）、`D1 Edit` / API 名称 `D1 Write`、`Account Settings Read`，资源限定在单个 Cloudflare Account。它写入仓库根目录的 `.env.development`（已 `.gitignore`），不是 `.local` 临时文件。
- 首次创建 Worker 需要产品级 Admin；full-access Token 只能由 KeePassXC CLI 在受信任父进程的**内存**中读取并直接注入本次子进程，不得写入任何文件。Worker 已创建后，后续部署、迁移与查询都使用 `.env.development` 中的受限 token。
- 若更换 Worker 名称或新建其它 Worker，才需要再次使用一次性准备令牌或提高权限。
- 仓库根的 `.env.development` 是开发/运维环境专用文件，已被 Git 忽略且**不会进入 npm 包或插件构建产物**；其中的 Cloudflare 部署 token 与 `DIAGNOSTICS_ADMIN_TOKEN` 绝不可复制到插件源码或发布物。插件包只内置共享客户端收集地址与上传令牌（`packages/plugin/src/diagnostics-defaults.ts`），它们只能提交数据，不能读取日志或管理 Cloudflare。

### 0. 通过 KeePassXC CLI 在内存中取用 full-access token 并创建受限 token

**不要把 full-access Token 粘贴到文件、终端命令、全局环境变量或聊天中。** 本脚本通过受信任的 `child_process.execFile` 调用 `keepassxc-cli.exe`，只把数据库路径、密钥文件路径和条目标题作为参数，把标准输出直接读入内存，再通过 Cloudflare API 创建受限 token；不打印也不落盘 full-access Token。仅在数据库由密钥文件解锁且无主密码时使用 `--no-password`；若启用主密码，由用户在 KeePassXC GUI/Auto-Type 或交互提示中处理，不要把主密码写入脚本或参数。

```powershell
node services/diagnostics-collector/scripts/create-scoped-token.mjs `
  --database "<vault.kdbx>" `
  --key-file "<keyfile.keyx>" `
  --no-password `
  --entry "<full-access-entry-title>"
```

脚本会：

1. 从 KeePassXC CLI 标准输出在内存中获取 full-access token，查询账号和 permission groups；
2. 创建名为 `dsh-diag-collector-deploy` 的 user API token，只含 `Workers Editor/Workers Scripts Edit`、`D1 Edit`（API 名称 `D1 Write`）、`Account Settings Read`，资源只允许该 Cloudflare Account；
3. 验证新 token，并把受限 token 写入仓库根目录 `.env.development` 的 `CLOUDFLARE_API_TOKEN`（同时写入 `CLOUDFLARE_ACCOUNT_ID`）；
4. 不打印 full-access token；`.env.development` 已被 `.gitignore` 忽略，仅保存项目专用受限 token。

把根 `.env.development` 中的受限 token 读入当前终端环境：

```powershell
Get-Content ../../.env.development | ForEach-Object {
  if ($_ -match '^(CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID)=(.+)$') {
    Set-Item -Path "Env:$($Matches[1])" -Value $Matches[2].Trim()
  }
}
```

### 1. 确认账号与创建 D1/Worker

使用 `.env.development` 中的受限 token：

```powershell
npx --yes wrangler@4 whoami
npx --yes wrangler@4 d1 create dsh_diagnostics
```

将输出中的 `database_id` 填入 `wrangler.toml` 的 `[[d1_databases]]` 段，替换：

```toml
database_id = "REPLACE_WITH_D1_DATABASE_ID"
```

继续用受限 token 建表：

```powershell
npx --yes wrangler@4 d1 migrations apply dsh_diagnostics --remote
```

确认迁移 `0001_init.sql` 已应用。

首次创建新 Worker 时，若受限 token 的 `Workers Editor` 被 Cloudflare 拒绝（官方当前要求新建 Worker 需要产品级 Admin），仅对此一次性步骤由受信任的父进程通过 KeePassXC CLI 在内存中读取 full-access token，并直接作为子进程环境变量传给 `wrangler deploy`；不得把该值写入文件或日志。随后切回 `.env.development` 的受限 token 重新执行一次部署以确认可用。已有 Worker 的后续部署不需要 full-access token。

### 2. 配置 Worker secrets

分别生成两个不同的随机值（例如 32 字节 base64url），放入 KeePassXC：

```powershell
function New-RandomToken {
  [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).Replace('+','-').Replace('/','_').TrimEnd('=')
}
$uploadToken = New-RandomToken
$adminToken = New-RandomToken
```

通过 Wrangler 交互输入（不要把值直接写在命令参数里）：

```powershell
npx --yes wrangler@4 secret put UPLOAD_TOKEN
npx --yes wrangler@4 secret put ADMIN_TOKEN
```

- `UPLOAD_TOKEN`：填到插件「诊断日志 → 上传令牌」；也会被客户端以 Bearer 形式发送到 Worker。
- `ADMIN_TOKEN`：只用于 `GET /admin/batches` 与 `GET /admin/feedback` 读取，不要配置到客户端。
- 把这两个值保存到 KeePassXC 的收集端记录中；不要把 Cloudflare API Token 当作 `UPLOAD_TOKEN`。

### 3. 部署 Worker

```powershell
npx --yes wrangler@4 deploy
```

记下输出的 `https://dsh-diag-collector.<你的子域>.workers.dev` 地址。随后：

1. 在 DSH Desktop Remote 的插件设置 → 诊断日志：
   - 日志收集地址：`https://dsh-diag-collector.<你的子域>.workers.dev/upload`
   - 上传令牌：`UPLOAD_TOKEN` 的值
- 点击「上传日志」发送待传条目
2. 用另一台机器或本机导出/触发一次日志，观察 D1 中是否出现记录。
3. 退出终端或清除会话环境变量；不要把 `$env:CLOUDFLARE_API_TOKEN` 持久化保存。

## 查看和管理日志

浏览器管理页：<https://dsh-diag-collector.chenjinbo123.workers.dev/admin>。在页面输入 `.env.development` 中的 `DIAGNOSTICS_ADMIN_TOKEN` 后即可查看问题反馈（含随附诊断条目）和手动上传的日志批次，支持刷新与分页加载；关闭标签页后令牌自动清除。页面静态文件不含任何令牌，日志内容按纯文本渲染。

通过 Worker 管理接口读取（推荐用于临时查看）：

```powershell
$admin = Read-Host -AsSecureString "ADMIN_TOKEN"
$adminToken = [System.Net.NetworkCredential]::new('', $admin).Password
Invoke-RestMethod -Uri "https://dsh-diag-collector.<你的子域>.workers.dev/admin/batches?limit=20" -Headers @{ Authorization = "Bearer $adminToken" }
```

或直接查询 D1（需要当前会话有 `CLOUDFLARE_API_TOKEN`）：

```powershell
npx --yes wrangler@4 d1 execute dsh_diagnostics --remote --command "SELECT id, received_at, plugin_version, platform, entry_count FROM batches ORDER BY id DESC LIMIT 20"
npx --yes wrangler@4 d1 execute dsh_diagnostics --remote --command "SELECT payload FROM batches WHERE id = 1"
npx --yes wrangler@4 d1 execute dsh_diagnostics --remote --command "SELECT id, received_at, message, diagnostic_count FROM feedback ORDER BY id DESC LIMIT 20"
```

查看用户反馈及随附诊断（需要 `ADMIN_TOKEN`）：

```powershell
Invoke-RestMethod -Uri "https://dsh-diag-collector.<你的子域>.workers.dev/admin/feedback?limit=20" -Headers @{ Authorization = "Bearer $adminToken" }
```

删除/导出：

```powershell
npx --yes wrangler@4 d1 execute dsh_diagnostics --remote --command "DELETE FROM batches WHERE received_at < '2026-12-01T00:00:00.000Z'"
npx --yes wrangler@4 d1 export dsh_diagnostics --remote --output backup.sql
npx --yes wrangler@4 d1 execute dsh_diagnostics --remote --command "VACUUM"
```

`wrangler d1 export` 的输出含日志内容，按敏感数据保管。

## 调整保留策略

编辑 `wrangler.toml` 中 `[vars]`：

```toml
RETENTION_DAYS = "14"          # 按天保留
MAX_STORAGE_BYTES = "3500000000" # 总 payload 字节上限
```

改完重新执行 `npx --yes wrangler@4 deploy`。每日清理只会在 Cron 触发时执行；修改配置后可在 Cloudflare 控制台的 Worker 定时触发器页面手动触发一次，或临时用 `wrangler d1 execute` 删除旧数据。查看清理输出需要临时打开日志（`wrangler tail`），或者在 D1 控制台核对剩余行数。

## 本地验证

```powershell
node --test test/*.test.mjs
```

测试覆盖鉴权、输入校验、只存储规范化字段、secret 缺失 fail-closed、按时间和总大小清理，以及 scheduled 入口。它们是纯 Node 逻辑测试；真实 Worker/D1 行为仍需部署后验证。

## 注意

- `UPLOAD_TOKEN` 出现在客户端配置中，能提取到它的人只能向你的 Worker 提交日志，不能读取已有日志或其他资源；仍建议使用随机高熵值并定期轮换。
- 管理接口返回完整日志内容。不要把 `ADMIN_TOKEN` 放进客户端或公开页面。
- Cloudflare Workers Free 的额度（截至 2026-12）：100,000 请求/天；D1 Free：100,000 行写入/天、5 GB 总存储。当前客户端仅在用户点击「上传日志」时发送待传批次；免费额度适合个人/小规模支持用途。配额和细节以 Cloudflare 官方页面为准。
- Worker 不保存 Cloudflare API Token，也不主动把日志转发给 GitHub；如后续需要 GitHub 归档，可把 GitHub token 只放在 Worker secret 中追加转发逻辑。
