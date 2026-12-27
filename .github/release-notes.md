## 0.3.8-beta.1 · 远程断线恢复 / Remote reconnect recovery

修复 LAN 心跳超时和 Host 探测超时后自动重连停止的问题。Remote 状态现显示等待重试、当前连接尝试或停止原因，并允许立即唤醒等待中的重试。重连会恢复原先选择的 Harness、CodeX 或 ACP 工作区，不重放断线前的用户操作。

Fix reconnects stopping after LAN heartbeat or Host-discovery timeouts. Remote status now shows whether it is waiting, connecting or stopped, and waiting retries can be woken immediately. Reconnect restores the selected Harness, CodeX or ACP workspace without replaying user actions interrupted by the disconnect.

此测试版需在客户端与 Host 两端安装同一版本。测试版发布到 npm `beta` 标签，不会改动稳定版 `latest` 标签。

Install the same prerelease on both the Client and Host. This prerelease uses npm's `beta` tag and does not change the stable `latest` tag.

## 安装 / Install

`dsh-desktop-remote@0.3.8-beta.1` · DSH `^0.3.0-rc.4`

请客户端与 Host 安装同一测试版，并重启两端。此版本仅用于测试，不会覆盖稳定版 `latest`。

Install the same prerelease on the Client and Host, then restart both. This prerelease is for testing and does not replace stable `latest`.
