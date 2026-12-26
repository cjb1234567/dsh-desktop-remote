## 0.3.7-beta.2 · 局域网二进制上传 / Binary LAN uploads

两端都升级后，拖放和工具上传直接在加密连接中传输二进制分块，减少 Base64 带来的额外流量。拖放上传在等待确认时预读下一块，仍按顺序写入，不覆盖同名文件。

With both ends updated, drag-and-drop and tool uploads send encrypted binary chunks over LAN instead of Base64. Drag-and-drop prepares the next chunk while waiting for confirmation. Writes remain ordered and never overwrite existing files.

## 安装 / Install

`dsh-desktop-remote@0.3.7-beta.2` · DSH `^0.3.0-rc.4`

请两端更新并重启。新版客户端连接不支持二进制上传的旧主机时，仍使用原来的传输方式。此版本仅发布至 npm `beta`。

Update and restart both ends. The new client uses the existing transfer format with older Hosts. This prerelease uses npm's `beta` tag only.
