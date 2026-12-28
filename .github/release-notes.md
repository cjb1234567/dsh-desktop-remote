## 0.3.8 · 远程断线恢复与 DSH 版本兼容 / Reconnect recovery and DSH compatibility

修复 LAN 心跳超时和 Host 探测超时后自动重连停止的问题。Remote 状态现显示等待重试、当前连接尝试或停止原因，并允许立即唤醒等待中的重试。重连会恢复原先选择的 Harness、CodeX 或 ACP 工作区，不重放断线前的用户操作。

Fix reconnects stopping after LAN heartbeat or Host-discovery timeouts. Remote status now shows whether it is waiting, connecting or stopped, and waiting retries can be woken immediately. Reconnect restores the selected Harness, CodeX or ACP workspace without replaying user actions interrupted by the disconnect.

放宽 DSH 版本兼容声明：`engines.dsh` 与 `@deepseek-ai/dsh-*` peer range 改为 `>=0.3.0-rc.4`，不再限制在 `0.3.x`；运行时版本判断改为按下界向前兼容，后续兼容的 DSH 版本继续使用 Session V3 及现代命令、工作区和终端协议。

Widen the DSH compatibility declarations: `engines.dsh` and the `@deepseek-ai/dsh-*` peer ranges are now `>=0.3.0-rc.4` instead of being capped at `0.3.x`. Runtime version checks are forward-compatible lower bounds so later compatible DSH releases keep Session V3 and the modern command, workspace and terminal protocols.

## 安装 / Install

`dsh-desktop-remote@0.3.8` · DSH `>=0.3.0-rc.4`

请客户端与 Host 安装同一正式版并重启两端。正式版发布到 npm `latest` 标签；此版本支持 DSH `0.3.0-rc.4` 及后续版本，兼容范围不表示未来版本均已通过运行验证。

Install the same stable release on the Client and Host, then restart both. This stable release uses npm's `latest` tag. It supports DSH `0.3.0-rc.4` and newer; a compatible range does not mean every future runtime has been verified.
