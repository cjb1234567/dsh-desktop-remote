**正式版 / Stable release**：npm `latest` dist-tag 现指向 `0.3.2`。需要 DSH `0.3.0-rc.4` 或更高的 0.3 版本。与 0.2.x 插件不互通，两端需同时升级。

## 中文

- 修复远程 Host owner Peer 的交互权限设置，避免 DSH 0.3 Gateway 拒绝原生事件流，导致远程工作区持续显示“重新连接中”。

## English

- Fix the remote Host owner Peer interaction setting so the DSH 0.3 Gateway accepts its native event stream instead of leaving remote workspaces stuck on “Reconnecting”.

## 安装 / Install

正式版可通过 DSH 官方插件管理安装 `dsh-desktop-remote@latest` 或 `dsh-desktop-remote@0.3.2`，也可使用本仓库 tag `v0.3.2`。两端保持同一版本。

Install the stable release through DSH plugin management with `dsh-desktop-remote@latest` or `dsh-desktop-remote@0.3.2`, or use this repository tag `v0.3.2`. Keep the same version on both computers.
