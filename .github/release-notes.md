## 0.3.7-beta.1 · LAN 工作区上传优化 / LAN workspace uploads

拖放和工具上传的分块从 64 KiB 增至 2 MiB。以 60 MiB 文件为例，分块确认由 960 次降至 30 次。实际速度取决于网络、设备和磁盘。加密、逐块确认、工作目录检查及同名文件保护不变。

Drag-and-drop and tool uploads now use 2 MiB chunks instead of 64 KiB. A 60 MiB upload needs 30 chunk acknowledgements rather than 960. Actual throughput depends on the network and devices. Encryption, per-chunk checks, directory validation and no-overwrite behavior remain in place.

## 安装 / Install

`dsh-desktop-remote@0.3.7-beta.1` · DSH `^0.3.0-rc.4`

请两端同时更新并重启。旧客户端会拒绝新主机返回的 2 MiB 分块。此版本仅发布至 npm `beta`。

Update and restart both ends together. Older clients reject the new Host's 2 MiB chunks. This prerelease uses npm's `beta` tag only.
